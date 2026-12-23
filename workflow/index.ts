import type { WorkflowEvent, WorkflowStep } from 'cloudflare:workers'
import type { TopicArchiveEntry, TopicArchiveTopic } from './efficiency'
import type { LlmConfig } from './llm'
import type { GeneratedScriptData, PodcastScriptResponse, Story, WorkflowParams } from './types'
import { WorkflowEntrypoint } from 'cloudflare:workers'
import { podcastTitle, podcastTitleEn } from '@/config'
import { formatSpeakerDisplayName } from '@/lib/cast-registry'
import { articleToCatalogEntry } from '@/lib/content'
import { getArticleTimestamp } from '@/lib/utils'
import {
  buildChildWorkflowInstanceId,
  buildWorkflowInstanceId,
  createIdempotentWorkflowInstance,
  getCalendarDate,
  parseTimezoneOffset,
} from '@/worker/workflow-security'
import { scoreStoriesWithDecision } from './decision'
import {
  AI_STEP_CONFIG,
  buildEpisodeCatalogKey,
  buildEpisodeIndexKey,
  buildRssCacheKey,
  buildStoryArticleCheckpointKey,
  buildStoryContentCacheKey,
  buildStoryContentCheckpointKey,
  buildStoryContentCheckpointPrefix,
  buildStoryDedupeKey,
  buildStoryDossierCheckpointKey,
  buildTopicArchiveKey,
  CONTENT_FETCH_STEP_CONFIG,
  DECISION_STEP_CONFIG,
  DEFAULT_ALL_SOURCE_CANDIDATE_LIMITS,
  DEFAULT_HN_FLOOR_STORIES,
  DEFAULT_HN_TARGET_STORIES,
  DEFAULT_MAX_SECONDARY_STORIES,
  DEFAULT_PLAN_B_MAX_STORY_BUDGET,
  DEFAULT_PLAN_B_MIN_STORY_BUDGET,
  extractKeywords,
  findRelevantHistoricalTopics,
  formatHistoricalCallbacksContext,
  getDateDaysBefore,
  getDialoguePlan,
  getExcludedRedditIds,
  getExcludedStoryIdentifiers,
  getPlanBCurationCaps,
  IO_STEP_CONFIG,
  MAX_DIALOGUE_LINE_CHARS,
  parseEpisodeCatalogIndex,
  parseRedditDedupeIndex,
  parseStoryContentCheckpoint,
  parseStoryDedupeIndex,
  parseTopicArchiveIndex,
  STORY_CONTENT_CHECKPOINT_ROOT,
  toCatalogStories,
  updateEpisodeIndexDates,
  updateRedditDedupeIndex,
  updateStoryDedupeIndex,
  updateTopicArchiveIndex,
  upsertEpisodeCatalogEntry,
} from './efficiency'
import {
  createLlmConfigs,
  resolveLlmModel,
  resolveLlmTimeoutMs,
  runWithLlmFallback,
  streamOpenAiChatCompletion,
} from './llm'
import {
  extractStoryDossierPrompt,
  introPrompt,
  introPromptEn,
  podcastScriptPrompt,
  podcastScriptPromptEn,
  summarizeBlogPrompt,
  summarizeBlogPromptEn,
} from './prompt'
import { REDDIT_RSS_RATE_LIMIT_DELAY } from './reddit'
import { parsePodcastScriptResponse, parseStoryDossiersById } from './script-parser'
import { curateStoriesWithSemanticLlmDetailed } from './semantic-curation'
import { getAllStories, getContentFromReaderBatch, getHackerNewsStory } from './utils'

interface Env extends CloudflareEnv {
  OPENAI_BASE_URL?: string
  OPENAI_API_KEY?: string
  OPENAI_API_SECRET?: string
  OPENAI_MODEL?: string
  OPENAI_THINKING_MODEL?: string
  OPENAI_MAX_TOKENS?: string
  OPENAI_MAX_COMPLETION_TOKENS?: string
  WORKER_ENV?: string
  HACKER_NEWS_KV: KVNamespace
  HACKER_NEWS_R2: R2Bucket
  HACKER_NEWS_WORKFLOW: Workflow<WorkflowParams>
  HACKER_NEWS_AUDIO_WORKFLOW: Workflow<WorkflowParams>
  // 新增時區設定
  TIMEZONE_OFFSET?: string
  TIMEZONE_NAME?: string
  MIN_STORY_BUDGET?: string
  MAX_STORY_BUDGET?: string
  HN_MIN_POINTS?: string
  // 決策模型設定 (Google Decisions API / Clef / Jev)
  GEMINI_DECISION_ENABLED?: string
  GEMINI_DECISION_BASE_URL?: string
  GEMINI_DECISION_API_KEY?: string
  GEMINI_DECISION_MODEL?: string
  GEMINI_TTS_API_SECRET?: string
  GEMINI_API_KEY?: string
  CLEF_ENABLED?: string
  CLEF_BASE_URL?: string
  CLEF_FALLBACK_BASE_URL?: string
  CLEF_TIMEOUT_MS?: string
  JEV_ENABLED?: string
  JEV_BASE_URL?: string
  JEV_API_KEY?: string
  JEV_MODEL?: string
}

function createKvRequestLogger() {
  let count = 0
  const checkpoint = (label: string) => {
    console.info('KV request checkpoint', { label, count })
  }
  const logKv = (action: 'get' | 'put' | 'delete' | 'list' | 'getWithMetadata', key?: string) => {
    count += 1
    const detail: Record<string, unknown> = {}
    if (key)
      detail.key = key
    console.info('KV request', { count, action, ...detail })
  }
  return { checkpoint, logKv }
}

export class PodcastScriptWorkflow extends WorkflowEntrypoint<Env, WorkflowParams> {
  async run(event: WorkflowEvent<WorkflowParams>, step: WorkflowStep) {
    console.info('trigged event: PodcastScriptWorkflow', event)

    const kvRequestLogger = createKvRequestLogger()
    kvRequestLogger.checkpoint('workflow start')

    const kvGet = async <T = string | null>(key: string, type?: 'text' | 'json' | 'arrayBuffer' | 'stream') => {
      kvRequestLogger.logKv('get', key)
      return this.env.HACKER_NEWS_KV.get(key, type as any) as Promise<T | null>
    }
    const kvPut = async (key: string, value: string | ArrayBuffer | ArrayBufferView | ReadableStream, options?: KVNamespacePutOptions) => {
      kvRequestLogger.logKv('put', key)
      return this.env.HACKER_NEWS_KV.put(key, value, options)
    }
    const kvDelete = async (key: string) => {
      kvRequestLogger.logKv('delete', key)
      return this.env.HACKER_NEWS_KV.delete(key)
    }
    const kvList = async (prefix: string, cursor?: string) => {
      kvRequestLogger.logKv('list', prefix)
      return this.env.HACKER_NEWS_KV.list({ prefix, cursor })
    }

    const runEnv = this.env.WORKER_ENV || 'production'
    const params = event.payload || {}
    const force = Boolean(params.force)

    // Handle variant/type mapping
    // type is an alias for variant (e.g. type='main' -> variant='hacker-news')
    let variant = params.variant || params.type || 'hacker-news'
    if (variant === 'main')
      variant = 'hacker-news'

    const isEnglish = variant === 'en'

    // 目前只支援 hacker-news 與 en，未來可擴充其他頻道邏輯
    if (variant !== 'hacker-news' && variant !== 'en') {
      console.warn(`Variant ${variant} is not fully implemented yet, defaulting to logic for hacker-news but saving with variant key.`)
    }

    const isDev = runEnv !== 'production'
    const breakTime = isDev ? '2 seconds' : '5 seconds'

    // 時區處理邏輯 - 支援自訂時區
    const now = new Date(event.timestamp.getTime())
    // 從環境變數讀取時區設定，預設為台北時間（UTC+8）
    const timezoneOffset = parseTimezoneOffset(this.env.TIMEZONE_OFFSET)

    // 計算指定時區的時間
    const localToday = getCalendarDate(now, timezoneOffset)

    // 使用者可以手動指定日期，否則使用自動計算
    const userSpecifiedDate = params.today

    // 顯示日期：使用者指定 > 本地時區今天
    const displayDate = userSpecifiedDate || localToday

    // 抓取日期：若未指定日期或指定日期為今天，使用 UTC 昨天（確保抓取前一天完整內容）；若指定過去特定日期，則使用該指定日期
    const utcYesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString().split('T')[0]
    const fetchDate = (!userSpecifiedDate || userSpecifiedDate === localToday)
      ? utcYesterday
      : userSpecifiedDate

    console.info('Date calculation with configurable timezone:', {
      utcNow: now.toISOString(),
      displayDate: `${displayDate} (用於內容標題和儲存)`,
      fetchDate: `${fetchDate} (用於抓取 HN 內容)`,
      variant,
    })

    const rawContentKey = isEnglish
      ? `content:${runEnv}:en:${displayDate}`
      : `content:${runEnv}:hacker-news:${displayDate}`
    // New Script Key: script:{env}:{variant}:{date}
    const scriptKey = `script:${runEnv}:${variant}:${displayDate}`
    const episodeIndexKey = buildEpisodeIndexKey(runEnv, variant)
    const episodeCatalogKey = buildEpisodeCatalogKey(runEnv, variant)
    const rssCacheKey = buildRssCacheKey(runEnv, variant)

    const oldestRetainedCheckpointDate = getDateDaysBefore(localToday, 3)
    const oldestRetainedCheckpointPrefix = buildStoryContentCheckpointPrefix(oldestRetainedCheckpointDate)
    try {
      await step.do(`cleanup story checkpoints before ${oldestRetainedCheckpointDate}`, IO_STEP_CONFIG, async () => {
        let cursor: string | undefined
        do {
          const result = await this.env.HACKER_NEWS_R2.list({ prefix: STORY_CONTENT_CHECKPOINT_ROOT, cursor })
          const expiredKeys = result.objects
            .map(object => object.key)
            .filter(key => key < oldestRetainedCheckpointPrefix)
          if (expiredKeys.length > 0) {
            await this.env.HACKER_NEWS_R2.delete(expiredKeys)
          }
          cursor = result.truncated ? result.cursor : undefined
        } while (cursor)
      })
    }
    catch (error) {
      console.warn('Failed to cleanup expired story checkpoints', { oldestRetainedCheckpointDate, error })
    }

    if (force) {
      await step.do('force clear script cache', IO_STEP_CONFIG, async () => {
        // Keep the existing live scriptKey intact until `save script to kv` atomically overwrites it,
        // so listeners never hit a 404 window while the forced rerun is still generating.
        await kvDelete(rawContentKey)
        await kvDelete(rssCacheKey)

        const prefix = `${rawContentKey}:story-contents:`
        let cursor: string | undefined
        do {
          const listResult = await kvList(prefix, cursor)
          if (listResult.keys.length) {
            await Promise.all(listResult.keys.map(entry => kvDelete(entry.name)))
          }
          cursor = listResult.list_complete ? undefined : listResult.cursor
        } while (cursor)
      })
      kvRequestLogger.checkpoint('after force clear script cache')
    }

    // Check if script already exists to prevent duplicate processing
    const scriptExists = await step.do('check existing script', IO_STEP_CONFIG, async () => {
      const existing = await kvGet(scriptKey)
      if (existing) {
        console.info('Script already exists for date:', displayDate, 'Key:', scriptKey)
        return true
      }
      return false
    })

    kvRequestLogger.checkpoint('after check existing script')

    if (scriptExists && !force) {
      console.info('Skipping workflow - script already exists for date:', displayDate)
      kvRequestLogger.checkpoint('skip existing script')
      return { scriptKey, skipped: true }
    }

    const llmConfigs = createLlmConfigs(this.env)
    const llmTimeoutMs = resolveLlmTimeoutMs(this.env)
    const runLlm = <T>(
      operation: string,
      kind: 'standard' | 'thinking',
      run: (config: LlmConfig, modelName: string) => Promise<T>,
    ) => runWithLlmFallback(llmConfigs, operation, config => run(config, resolveLlmModel(config, kind)))

    const modelName = (llmConfigs[0]?.model || '').toLowerCase()
    const isGeminiModel = modelName.includes('gemini')

    const defaultMaxTokens = isGeminiModel ? 8192 : 4096
    const defaultCompletionTokens = isGeminiModel ? 32768 : 16384

    const parsedMaxTokens = Number.parseInt(this.env.OPENAI_MAX_TOKENS || '', 10)
    const parsedCompletionTokens = Number.parseInt(this.env.OPENAI_MAX_COMPLETION_TOKENS || '', 10)

    // Decouple huge OPENAI_MAX_TOKENS overrides (e.g. 1_000_000) from runaway output-token/prompt caps.
    const maxTokens = Number.isFinite(parsedMaxTokens) && parsedMaxTokens > 0
      ? Math.min(parsedMaxTokens, 8192)
      : defaultMaxTokens
    const completionTokenLimit = Number.isFinite(parsedCompletionTokens) && parsedCompletionTokens > 0
      ? Math.min(parsedCompletionTokens, 32768)
      : defaultCompletionTokens

    const isDecisionEnabled = this.env.CLEF_ENABLED !== 'false'

    // Plan B: 雙軌制全來源精選策展（預設品質區間：11 ~ 14 篇，HN 保底 8 篇、目標 10 篇，副來源至多 4 篇）
    const parsedMinBudget = Number.parseInt(this.env.MIN_STORY_BUDGET || '', 10)
    const parsedMaxBudget = Number.parseInt(this.env.MAX_STORY_BUDGET || '', 10)

    if (Number.isFinite(parsedMinBudget) && parsedMinBudget < DEFAULT_PLAN_B_MIN_STORY_BUDGET) {
      console.warn(`MIN_STORY_BUDGET (${parsedMinBudget}) is below Plan B minimum (${DEFAULT_PLAN_B_MIN_STORY_BUDGET}), using ${DEFAULT_PLAN_B_MIN_STORY_BUDGET}`)
    }
    if (Number.isFinite(parsedMaxBudget) && parsedMaxBudget < DEFAULT_PLAN_B_MAX_STORY_BUDGET) {
      console.warn(`MAX_STORY_BUDGET (${parsedMaxBudget}) is below Plan B maximum (${DEFAULT_PLAN_B_MAX_STORY_BUDGET}), using ${DEFAULT_PLAN_B_MAX_STORY_BUDGET}`)
    }

    const minStoryBudget = Number.isFinite(parsedMinBudget) && parsedMinBudget >= DEFAULT_PLAN_B_MIN_STORY_BUDGET
      ? parsedMinBudget
      : DEFAULT_PLAN_B_MIN_STORY_BUDGET

    const maxStoryBudget = Number.isFinite(parsedMaxBudget) && parsedMaxBudget >= DEFAULT_PLAN_B_MAX_STORY_BUDGET
      ? parsedMaxBudget
      : DEFAULT_PLAN_B_MAX_STORY_BUDGET

    const storyBudget = maxStoryBudget
    const storyLimits = getPlanBCurationCaps(maxStoryBudget)

    const getRecentDates = (baseDate: string, days: number) => {
      const base = new Date(`${baseDate}T00:00:00Z`)
      return Array.from({ length: days }, (_, index) => {
        const date = new Date(base)
        date.setUTCDate(date.getUTCDate() - (index + 1))
        return date.toISOString().split('T')[0]
      })
    }

    const redditDedupeKey = `dedupe:${runEnv}:${variant}:reddit`
    const storyDedupeKey = buildStoryDedupeKey(runEnv, variant)
    const topicArchiveKey = buildTopicArchiveKey(runEnv, variant)

    const redditDedupeIndex = await step.do('load reddit dedupe index', IO_STEP_CONFIG, async () => {
      const storedIndex = await kvGet<unknown>(redditDedupeKey, 'json')
      if (storedIndex) {
        return parseRedditDedupeIndex(storedIndex)
      }

      // One-time compatibility path for deployments that predate the compact index.
      // Future daily runs use one KV read instead of reading seven complete scripts.
      let rebuiltIndex = parseRedditDedupeIndex(null)
      const recentDates = getRecentDates(displayDate, 7).reverse()
      for (const recentDate of recentDates) {
        const scriptData = await kvGet<GeneratedScriptData>(`script:${runEnv}:${variant}:${recentDate}`, 'json')
        const redditIds = (scriptData?.stories || [])
          .filter(story => story.source === 'reddit' && story.id)
          .map(story => story.id as string)
        rebuiltIndex = updateRedditDedupeIndex(rebuiltIndex, recentDate, redditIds)
      }

      await kvPut(redditDedupeKey, JSON.stringify(rebuiltIndex), { expirationTtl: 60 * 60 * 24 * 14 })
      return rebuiltIndex
    })

    const storyDedupeIndex = await step.do('load story dedupe index', IO_STEP_CONFIG, async () => {
      const stored = await kvGet<unknown>(storyDedupeKey, 'json')
      if (stored) {
        return parseStoryDedupeIndex(stored)
      }
      return parseStoryDedupeIndex(null)
    })

    const topicArchiveIndex = await step.do('load topic archive index', IO_STEP_CONFIG, async () => {
      const stored = await kvGet<unknown>(topicArchiveKey, 'json')
      if (stored) {
        return parseTopicArchiveIndex(stored)
      }
      return parseTopicArchiveIndex(null)
    })

    const { ids: excludeStoryIds, urls: excludeStoryUrls } = getExcludedStoryIdentifiers(storyDedupeIndex, displayDate)
    const excludeRedditIds = getExcludedRedditIds(redditDedupeIndex, displayDate)
    for (const id of excludeRedditIds) {
      excludeStoryIds.add(id)
      excludeStoryIds.add(`reddit:${id}`)
    }

    console.info('Deduplication window', {
      days: 7,
      excludedRedditCount: excludeRedditIds.size,
      excludedStoryIdsCount: excludeStoryIds.size,
      excludedStoryUrlsCount: excludeStoryUrls.size,
      topicArchiveDays: topicArchiveIndex.entries.length,
    })

    console.info('Plan B all-source curation limits:', {
      ...storyLimits,
      minBudget: minStoryBudget,
      maxBudget: maxStoryBudget,
      decisionEngine: isDecisionEnabled ? 'active' : 'disabled',
    })

    const rawStories = await step.do(`get all stories ${fetchDate}`, CONTENT_FETCH_STEP_CONFIG, async () => {
      if (isEnglish && !force) {
        const hnScriptRaw = await kvGet<GeneratedScriptData>(`script:${runEnv}:hacker-news:${displayDate}`, 'json')
        if (hnScriptRaw?.stories && hnScriptRaw.stories.length > 0) {
          console.info(`English workflow reusing ${hnScriptRaw.stories.length} curated stories from hacker-news:`, displayDate)
          return hnScriptRaw.stories
        }
      }

      // Fetch open candidates across all 5 sources daily under Plan B
      const candidateLimits = DEFAULT_ALL_SOURCE_CANDIDATE_LIMITS

      const allStories = await getAllStories(fetchDate, this.env, {
        limits: candidateLimits,
        excludeRedditIds,
        excludeStoryIds,
        excludeStoryUrls,
      })

      if (!allStories.length) {
        throw new Error('no stories found')
      }

      if (variant === 'hacker-news') {
        const hnStoriesCount = allStories.filter(s => s.source === 'hacker-news').length
        if (hnStoriesCount === 0) {
          throw new Error(`[Mainline Failure] No Hacker News stories found for fetchDate=${fetchDate} (displayDate=${displayDate}). Mainline source must not be empty.`)
        }
      }

      return allStories as Story[]
    })

    if (rawStories.length > 0) {
      // Yield so upstream source fetching does not share the 50-subrequest budget with decision batches.
      await step.sleep('pause before curate stories', breakTime)
    }

    const scoredCandidates = await step.do('curate stories with decision model', DECISION_STEP_CONFIG, async () => {
      if (isEnglish && !force) {
        return rawStories
      }
      return scoreStoriesWithDecision(rawStories, this.env, {
        targetBudget: storyBudget,
        minBudget: minStoryBudget,
        maxBudget: maxStoryBudget,
        targetLimits: storyLimits,
        hnFloor: DEFAULT_HN_FLOOR_STORIES,
        hnTarget: DEFAULT_HN_TARGET_STORIES,
        maxSecondaryStories: DEFAULT_MAX_SECONDARY_STORIES,
        topicArchive: topicArchiveIndex,
        displayDate,
      })
    })

    if (scoredCandidates.length > 0 && (!isEnglish || force)) {
      // Yield so semantic LLM curation starts with a clean subrequest budget after Decision API calls.
      await step.sleep('pause before semantic curation', breakTime)
    }

    const curationStep = await step.do('semantic topic curation', DECISION_STEP_CONFIG, async () => {
      if (isEnglish && !force) {
        return {
          stories: scoredCandidates,
          curatedBy: 'reused-zh' as const,
          llmAnnotatedCount: 0,
          totalCandidatesSent: scoredCandidates.length,
        }
      }
      return curateStoriesWithSemanticLlmDetailed(scoredCandidates, {
        targetBudget: storyBudget,
        minBudget: minStoryBudget,
        maxBudget: maxStoryBudget,
        targetLimits: storyLimits,
        hnFloor: DEFAULT_HN_FLOOR_STORIES,
        hnTarget: DEFAULT_HN_TARGET_STORIES,
        maxSecondaryStories: DEFAULT_MAX_SECONDARY_STORIES,
        topicArchive: topicArchiveIndex,
        displayDate,
        llmTimeoutMs: Math.min(llmTimeoutMs, 60_000),
        runLlm,
        streamCompletion: streamOpenAiChatCompletion,
      })
    })
    const stories = curationStep.stories

    kvRequestLogger.checkpoint('after get all stories and curate')

    const storiesPerSource = stories.reduce<Record<string, number>>((acc, story) => {
      const source = story.source || 'unknown'
      acc[source] = (acc[source] || 0) + 1
      return acc
    }, {})
    console.info('stories per source', storiesPerSource)

    // Fetch one story per durable step so a failure cannot replay every source item.
    // Large content is checkpointed in strongly-consistent R2; step state stores only keys.
    const hnRawContentKey = `content:${runEnv}:hacker-news:${displayDate}`
    const storyContentPlan = await Promise.all(stories.map(async (story) => {
      const cacheKey = await buildStoryContentCacheKey(rawContentKey, story)
      const fallbackCacheKey = isEnglish
        ? await buildStoryContentCacheKey(hnRawContentKey, story)
        : undefined
      return {
        cacheKey,
        fallbackCacheKey,
        contentCheckpointKey: buildStoryContentCheckpointKey(cacheKey, event.instanceId),
        articleCheckpointKey: buildStoryArticleCheckpointKey(cacheKey, event.instanceId),
        dossierKey: buildStoryDossierCheckpointKey(cacheKey, runEnv),
        story,
      }
    }))
    const primaryArticleCandidateIndexes = await step.do('plan primary article batches', IO_STEP_CONFIG, async () => {
      const indexes: number[] = []
      for (const [index, plan] of storyContentPlan.entries()) {
        if (plan.story.source === 'reddit' || !plan.story.url) {
          continue
        }
        if (await this.env.HACKER_NEWS_R2.head(plan.contentCheckpointKey)) {
          continue
        }
        if (await this.env.HACKER_NEWS_R2.head(plan.articleCheckpointKey)) {
          continue
        }
        let cached = await kvGet(plan.cacheKey)
        if (!cached && plan.fallbackCacheKey) {
          cached = await kvGet(plan.fallbackCacheKey)
        }
        if (cached) {
          try {
            if (parseStoryContentCheckpoint(JSON.parse(cached))) {
              continue
            }
          }
          catch (error) {
            console.warn('failed to parse cached story content while planning batch', { cacheKey: plan.cacheKey, error })
          }
        }
        indexes.push(index)
      }
      return indexes
    })

    const PRIMARY_READER_BATCH_SIZE = 5
    for (let offset = 0; offset < primaryArticleCandidateIndexes.length; offset += PRIMARY_READER_BATCH_SIZE) {
      const batchIndexes = primaryArticleCandidateIndexes.slice(offset, offset + PRIMARY_READER_BATCH_SIZE)
      const batchPlans = batchIndexes.map(index => storyContentPlan[index])
      if (batchPlans.length < 2) {
        continue
      }
      await step.do(`fetch primary article batch ${offset / PRIMARY_READER_BATCH_SIZE + 1}`, CONTENT_FETCH_STEP_CONFIG, async () => {
        const articles = await getContentFromReaderBatch(batchPlans.map(plan => plan.story.url!))
        await Promise.all(batchPlans.map(async (plan) => {
          const article = articles.get(plan.story.url!)
          if (article) {
            await this.env.HACKER_NEWS_R2.put(plan.articleCheckpointKey, article)
          }
        }))
        return { requested: batchPlans.length, stored: batchPlans.filter(plan => articles.has(plan.story.url!)).length }
      })
    }

    interface PreparedStoryRef {
      id: string
      title: string
      source?: Story['source']
      contentCheckpointKey: string
      dossierKey: string
    }

    const preparedStories: PreparedStoryRef[] = []
    let redditStoryIndex = 0

    for (const [storyIndex, story] of stories.entries()) {
      if (storyIndex > 0 && storyIndex % 6 === 0) {
        await step.sleep(`pause during story fetch ${storyIndex}`, breakTime)
      }
      if (story.source === 'reddit') {
        redditStoryIndex += 1
        await step.sleep(`wait for reddit rss ${redditStoryIndex}`, REDDIT_RSS_RATE_LIMIT_DELAY)
      }
      const stepName = `get story content ${storyIndex + 1}`
      const { cacheKey, fallbackCacheKey, contentCheckpointKey, articleCheckpointKey, dossierKey } = storyContentPlan[storyIndex]

      kvRequestLogger.checkpoint(`before ${stepName}`)
      const storyRef = await step.do(stepName, CONTENT_FETCH_STEP_CONFIG, async () => {
        const existingCheckpoint = await this.env.HACKER_NEWS_R2.get(contentCheckpointKey)
        if (existingCheckpoint) {
          const parsedExisting = parseStoryContentCheckpoint(await existingCheckpoint.json<unknown>())
          if (parsedExisting) {
            console.info('use R2 story checkpoint', { contentCheckpointKey })
            return {
              id: parsedExisting.id,
              title: parsedExisting.title,
              source: parsedExisting.source,
              contentCheckpointKey,
              dossierKey,
            } satisfies PreparedStoryRef
          }
        }

        let storyRecord: { id: string, title: string, content: string, source?: Story['source'] } | null = null
        let hitKey = cacheKey
        let cached = await kvGet(cacheKey)
        if (!cached && fallbackCacheKey) {
          cached = await kvGet(fallbackCacheKey)
          if (cached) {
            hitKey = fallbackCacheKey
          }
        }
        if (cached) {
          try {
            storyRecord = parseStoryContentCheckpoint(JSON.parse(cached))
            if (storyRecord) {
              console.info('use cached story content', { cacheKey: hitKey })
            }
          }
          catch (error) {
            console.warn('failed to parse cached story content', { cacheKey, error })
          }
        }

        if (!storyRecord) {
          const prefetchedArticle = await this.env.HACKER_NEWS_R2.get(articleCheckpointKey)
          const storyContent = await getHackerNewsStory(
            story,
            maxTokens,
            this.env,
            prefetchedArticle ? await prefetchedArticle.text() : '',
          )
          if (!storyContent || storyContent.trim().length < 50) {
            console.warn(`⚠️ FILTERED OUT: Story "${story.title}" has no content - excluding from podcast`)
            return null
          }

          storyRecord = {
            id: story.id || '',
            title: story.title || '',
            content: storyContent,
            source: story.source,
          }
        }

        const serialized = JSON.stringify(storyRecord)
        await Promise.all([
          kvPut(cacheKey, serialized, { expirationTtl: 60 * 60 * 24 }),
          this.env.HACKER_NEWS_R2.put(contentCheckpointKey, serialized),
        ])
        return {
          id: storyRecord.id,
          title: storyRecord.title,
          source: storyRecord.source,
          contentCheckpointKey,
          dossierKey,
        } satisfies PreparedStoryRef
      })

      kvRequestLogger.checkpoint(`after ${stepName}`)
      if (!storyRef) {
        continue
      }

      preparedStories.push(storyRef)
    }

    const loadDossiersFromR2 = async (refs: readonly PreparedStoryRef[]): Promise<string[]> => {
      return Promise.all(refs.map(async (ref) => {
        const obj = await this.env.HACKER_NEWS_R2.get(ref.dossierKey)
        return obj ? (await obj.text()).trim() : `### ${ref.title}`
      }))
    }

    // TRIZ #2: Batched single-extraction Evidence Dossiers cached in R2 and shared across zh/en,
    // avoiding giant full-corpus TPM bursts and eliminating the 65s cooldown.
    if (preparedStories.length > 0) {
      // Yield to a fresh Worker invocation so upstream article/comment fetches do not share the
      // Free Plan 50-subrequest budget with LLM extraction and fallback attempts.
      await step.sleep('pause before extract evidence dossiers', breakTime)
    }

    const DOSSIER_BATCH_SIZE = 4
    const dossierMaxTokens = Math.min(maxTokens * 2, completionTokenLimit)

    for (let offset = 0; offset < preparedStories.length; offset += DOSSIER_BATCH_SIZE) {
      const batchNumber = Math.floor(offset / DOSSIER_BATCH_SIZE) + 1
      const batchRefs = preparedStories.slice(offset, offset + DOSSIER_BATCH_SIZE)

      await step.do(`extract evidence dossier batch ${batchNumber}`, AI_STEP_CONFIG, async () => {
        const missingItems: Array<{ ref: PreparedStoryRef, rawContent: string }> = []

        for (const ref of batchRefs) {
          if (!force && await this.env.HACKER_NEWS_R2.head(ref.dossierKey)) {
            continue
          }
          const checkpoint = await this.env.HACKER_NEWS_R2.get(ref.contentCheckpointKey)
          if (!checkpoint) {
            throw new Error(`Missing story content checkpoint: ${ref.contentCheckpointKey}`)
          }
          const storyRecord = parseStoryContentCheckpoint(await checkpoint.json<unknown>())
          if (!storyRecord) {
            throw new Error(`Invalid story content checkpoint: ${ref.contentCheckpointKey}`)
          }
          missingItems.push({ ref, rawContent: storyRecord.content })
        }

        if (missingItems.length === 0) {
          console.info(`Evidence dossier batch ${batchNumber} already cached in R2`, { count: batchRefs.length })
          return { count: batchRefs.length, extracted: 0 }
        }

        const batchPrompt = missingItems.map(({ ref, rawContent }, index) =>
          `<story id="${ref.id}" title="${ref.title}" number="${index + 1}">\n${rawContent}\n</story>`,
        ).join('\n\n---\n\n')

        const { text, usage, finishReason } = await runLlm(`extract evidence dossier batch ${batchNumber}`, 'standard', (config, model) => streamOpenAiChatCompletion({
          config,
          model,
          system: `${extractStoryDossierPrompt}\n\nImportant: Output <story-dossier id="STORY_ID">...</story-dossier> for all ${missingItems.length} stories in order.`,
          prompt: batchPrompt,
          maxOutputTokens: dossierMaxTokens,
          timeoutMs: llmTimeoutMs,
        }))

        const parsedDossiers = parseStoryDossiersById(
          text,
          missingItems.map(item => ({ id: item.ref.id, title: item.ref.title })),
        )
        await Promise.all(missingItems.map(async ({ ref, rawContent }) => {
          const dossier = parsedDossiers.get(ref.id)?.trim() || `### ${ref.title}\n${rawContent.slice(0, 1200).trim()}`
          await this.env.HACKER_NEWS_R2.put(ref.dossierKey, dossier)
        }))

        console.info(`extract evidence dossier batch ${batchNumber} success`, {
          extracted: missingItems.length,
          usage,
          finishReason,
          responseLength: text.length,
        })
        return { count: batchRefs.length, extracted: missingItems.length }
      })
    }

    kvRequestLogger.checkpoint('after extract evidence dossiers')

    const podcastScript = await step.do('generate podcast script', AI_STEP_CONFIG, async () => {
      const scriptMaxTokens = Math.min(Math.min(maxTokens * 2, completionTokenLimit), 24576)
      const dialoguePlan = getDialoguePlan(preparedStories.length)
      const targetMinChars = Math.min(6500, Math.max(4800, preparedStories.length * 450))
      const targetMaxChars = Math.min(7800, Math.max(5800, preparedStories.length * 520))

      console.info('Dynamic dialogue lines calculation:', {
        storyCount: preparedStories.length,
        ...dialoguePlan,
        targetMinChars,
        targetMaxChars,
      })

      const storyList = preparedStories.map((story, index) =>
        `${index + 1}. [${story.source}] ${story.title}`,
      ).join('\n')

      const storyMetadata = preparedStories.map((storyRef) => {
        const story = stories.find(candidate =>
          candidate.id === storyRef.id && candidate.source === storyRef.source,
        )
        return story || {
          id: storyRef.id,
          title: storyRef.title,
          source: storyRef.source,
        }
      })

      const dossiers = await loadDossiersFromR2(preparedStories)
      const dossiersString = preparedStories.map((story, index) =>
        `<story id="${story.id}" title="${story.title}" source="${story.source}" number="${index + 1}">\n${dossiers[index] || ''}\n</story>`,
      ).join('\n\n---\n\n')

      const historicalCallbacks = findRelevantHistoricalTopics(topicArchiveIndex, stories, displayDate)
      const historicalCallbacksContext = formatHistoricalCallbacksContext(historicalCallbacks)

      const enhancedPrompt = isEnglish
        ? `Date: ${displayDate}
[MANDATORY STORY LIST] (Total ${preparedStories.length} stories, each must be discussed)
${storyList}
${historicalCallbacksContext ? `\n${historicalCallbacksContext}\n` : ''}
[DYNAMIC DIALOGUE REQUIREMENTS]
- Target ${dialoguePlan.targetLines} dialogue turns, allowable range ${dialoguePlan.minLines}-${dialoguePlan.maxLines} turns. Each <turn speaker="...">...</turn> block is one turn.
- Each story must have at least one complete exchange between Cordelia and David.
- David must explain the core technical mechanisms and principles for each story.
- 2-3 most important or controversial stories should have extended exchanges.
- Keep total word count around 2000-2800 words (matching 18-24 min TTS pace).
- Substantive turns should be 60-120 words; quick transitions 25-50 words. No turn should exceed ${MAX_DIALOGUE_LINE_CHARS} words/chars.
- Avoid low-information filler; prioritize technical depth, concrete facts, and grounded opinions.

<story-metadata>${JSON.stringify(storyMetadata)}</story-metadata>

<evidence-dossiers>
${dossiersString}
</evidence-dossiers>
`
        : `日期: ${displayDate}
【必須討論的故事清單】（共 ${preparedStories.length} 個故事，每一個都必須完整討論）
${storyList}
${historicalCallbacksContext ? `\n${historicalCallbacksContext}\n` : ''}
【動態對話展開要求】
- 目標 ${dialoguePlan.targetLines} 段發言，允許範圍 ${dialoguePlan.minLines}-${dialoguePlan.maxLines} 段；一組 <turn speaker="...">...</turn> 就是一段發言
- 每個故事至少要有一個完整來回：Cordelia 與 David 都必須針對該故事各發言至少一次
- David 在每個故事都要補充技術背景或核心原理；最重要的故事至少安排一段完整機制解說，不能只做質疑與評論
- 最重要或最有爭議的 2-3 個故事可以增加來回；資訊較少的故事仍須解釋其價值或不足，不得略過
- 每段只深入一個故事；相關故事可以自然銜接，但順帶提及不算完成討論
- 以目前 TTS 語速製作約 18-24 分鐘節目，參考總字數 ${targetMinChars}-${targetMaxChars} 字；請靠具體內容達成，不要重複資訊或加入空話湊字數
- 實質討論通常控制在 220-360 字；必要的開場、追問或轉場可使用 100-180 字，但整集最多四段這類短發言；任何發言不得超過 ${MAX_DIALOGUE_LINE_CHARS} 字
- 不要為了湊互動增加無資訊短句；每個 dialogue 項目都會產生一次 TTS 請求，應在有限段數內優先保留具體事實、技術細節與有根據的觀點

<story-metadata>${JSON.stringify(storyMetadata)}</story-metadata>

<evidence-dossiers>
${dossiersString}
</evidence-dossiers>
`

      const { script, usage, finishReason, llmProvider, llmModel } = await runLlm('generate podcast script', 'thinking', async (config, model) => {
        const { text, usage: usageData, finishReason: reason } = await streamOpenAiChatCompletion({
          config,
          model,
          system: isEnglish ? podcastScriptPromptEn : podcastScriptPrompt,
          prompt: enhancedPrompt,
          maxOutputTokens: scriptMaxTokens,
          timeoutMs: llmTimeoutMs,
        })
        const parsedScript = await parsePodcastScriptResponse(text, {
          isEnglish,
          minTurns: Math.min(6, dialoguePlan.minLines),
          requireMultipleSpeakers: true,
        })
        return {
          script: parsedScript,
          usage: usageData,
          finishReason: reason,
          llmProvider: config.id,
          llmModel: model,
        }
      })

      console.info('generate podcast script success', {
        llmProvider,
        llmModel,
        parseFormat: script.format,
        speakers: script.speakers,
        hasInlineIntro: Boolean(script.intro),
        usage,
        finishReason,
        title: script.title,
        dialogueLength: script.dialogue.length,
      })

      return {
        title: script.title,
        intro: script.intro,
        dialogue: script.dialogue,
        llmProvider,
        llmModel,
      } as PodcastScriptResponse
    })

    kvRequestLogger.checkpoint('after generate podcast script')

    if (!podcastScript.title || podcastScript.title.length < 5) {
      console.info('Title missing or too short, triggering dedicated beautification step')
      podcastScript.title = await step.do('beautify missing title', AI_STEP_CONFIG, async () => {
        const dossiers = await loadDossiersFromR2(preparedStories)
        const { text } = await runLlm('beautify missing title', 'standard', (config, model) => streamOpenAiChatCompletion({
          config,
          model,
          system: isEnglish
            ? `You are the Executive Editor of ${podcastTitleEn}. Based on the provided story dossiers, produce an engaging, accurate English title. Format: "[YYYY-MM-DD] [Highlight 1], [Highlight 2]". Output ONLY the title.`
            : `你是 ${podcastTitle} 的總編輯。請根據提供的故事重點，產出具體、有吸引力並忠於素材的台灣繁體中文標題。不得補造摘要未提供的數字、因果或結論。\n格式："[日期] [具體亮點1]、[具體亮點2]"。只輸出標題。`,
          prompt: isEnglish
            ? `Date: ${displayDate}\nToday's story dossiers:\n${dossiers.join('\n')}`
            : `日期: ${displayDate}\n今日故事重點：\n${dossiers.join('\n')}`,
          timeoutMs: llmTimeoutMs,
        }))
        return text.trim().replace(/^"|"$/g, '')
      })
    }

    console.info('podcast script line count', podcastScript.dialogue.length, 'title:', podcastScript.title)

    await step.sleep('pause before blog content', breakTime)

    const blogContent = await step.do('create blog content', AI_STEP_CONFIG, async () => {
      const blogMaxTokens = Math.min(maxTokens * 2, completionTokenLimit)
      const dossiers = await loadDossiersFromR2(preparedStories)
      // Blog markdown is synthesized directly from pre-analyzed TRIZ #2 dossiers, so 'standard' tier
      // keeps latency & chunk volume compact without slow chain-of-thought reasoning.
      const { text, usage, finishReason } = await runLlm('create blog content', 'standard', (config, model) => streamOpenAiChatCompletion({
        config,
        model,
        system: isEnglish ? summarizeBlogPromptEn : summarizeBlogPrompt,
        prompt: `<stories>${JSON.stringify(stories)}</stories>\n\n---\n\n${dossiers.map(d => `<story>${d}</story>`).join('\n\n---\n\n')}`,
        maxOutputTokens: blogMaxTokens,
        timeoutMs: llmTimeoutMs,
      }))
      console.info(`create blog content success`, { usage, finishReason })
      return text
    })

    kvRequestLogger.checkpoint('after create blog content')

    let introContent = (podcastScript.intro || '').trim()
    if (introContent.length < 20) {
      await step.sleep('pause before intro content', breakTime)

      introContent = await step.do('create intro content', AI_STEP_CONFIG, async () => {
        const podcastDialogueLines = podcastScript.dialogue.map((line) => {
          const speakerName = formatSpeakerDisplayName(line.speaker, isEnglish)
          const separator = isEnglish ? ': ' : '：'
          return `${speakerName}${separator}${line.text}`
        })
        const podcastContent = podcastDialogueLines.join('\n')

        const { text, usage, finishReason } = await runLlm('create intro content', 'standard', (config, model) => streamOpenAiChatCompletion({
          config,
          model,
          system: isEnglish ? introPromptEn : introPrompt,
          prompt: podcastContent,
          timeoutMs: llmTimeoutMs,
        }))
        console.info(`create intro content fallback success`, { usage, finishReason })
        return text
      })

      kvRequestLogger.checkpoint('after create intro content')
    }

    const isForced = Boolean(force)
    const basePodcastKey = `${displayDate.replaceAll('-', '/')}/${runEnv}/${variant}-${displayDate}.mp3`
    const podcastAudioKey = isForced
      ? `${displayDate.replaceAll('-', '/')}/${runEnv}/${variant}-${displayDate}-${event.timestamp.getTime()}.mp3`
      : basePodcastKey

    const nextRedditDedupeIndex = updateRedditDedupeIndex(
      redditDedupeIndex,
      displayDate,
      stories.filter(story => story.source === 'reddit' && story.id).map(story => story.id as string),
    )
    const nextStoryDedupeIndex = updateStoryDedupeIndex(
      storyDedupeIndex,
      displayDate,
      stories as Story[],
    )

    // Build blog link title map once outside step
    const blogTitleMap = new Map<string, string>()
    if (blogContent) {
      for (const line of blogContent.split('\n')) {
        const match = line.match(/^##\s+\[(.*?)\]\((.*?)\)/)
        if (match) {
          blogTitleMap.set(match[2].trim(), match[1].trim())
        }
      }
    }

    // Yield to a fresh Worker invocation before KV save & catalog backfill so prior R2/LLM calls
    // do not share the Free Plan 50-subrequest budget with save + downstream Workflow triggers.
    await step.sleep('pause before save script to kv', breakTime)

    // Save the final script, the dedupe indexes, topic archive, and update the episode index.
    await step.do('save script to kv', IO_STEP_CONFIG, async () => {
      const dossiers = await loadDossiersFromR2(preparedStories)
      const storySummaries = dossiers.map(d => `<story>${d}</story>`)

      // Notice: Do NOT immediately publish unuploaded `podcastAudioKey` to KV; doing so breaks the public
      // player with a 404 during TTS synthesis (3-5 minutes) and causes RSS head() to fail and drop the episode.
      // The child audio workflow updates KV with `podcastAudioKey` atomically after the R2 multipart upload succeeds.
      const scriptData: GeneratedScriptData = {
        title: podcastScript.title,
        dialogue: podcastScript.dialogue,
        blogContent,
        introContent,
        stories: stories as Story[],
        storySummaries,
        displayDate,
        generatedAt: event.timestamp.getTime(),
        audio: basePodcastKey,
      }

      const todayTopics: TopicArchiveTopic[] = preparedStories.map((storyRef, index) => {
        const summaryBlock = storySummaries[index] || ''
        const coreFocusMatch = summaryBlock.match(/\*\*Core Mechanism\*\*:\s*([^\n]+)/i)
          || summaryBlock.match(/\*\*Core Focus\*\*:\s*([^\n]+)/i)
          || summaryBlock.match(/\*\*核心焦點\*\*：([^\n]+)/)
        const coreFocus = coreFocusMatch ? coreFocusMatch[1].trim() : ''
        const storyObj = stories.find(candidate => candidate.id === storyRef.id && candidate.source === storyRef.source)
        const storyTitle = (storyObj?.sourceUrl && blogTitleMap.get(storyObj.sourceUrl))
          || (storyObj?.url && blogTitleMap.get(storyObj.url))
          || storyRef.title

        const keywords = extractKeywords(`${storyTitle} ${coreFocus}`)
        return {
          title: storyTitle,
          keywords,
          summary: coreFocus || storyTitle,
          source: storyRef.source,
          sourceUrl: storyObj?.url || storyObj?.sourceUrl,
        }
      })

      const todayTopicEntry: TopicArchiveEntry = {
        date: displayDate,
        episodeTitle: podcastScript.title || (isEnglish ? `[${displayDate}] Tech News Summary` : `[${displayDate}] 科技新聞彙整`),
        topics: todayTopics,
      }
      const nextTopicArchiveIndex = updateTopicArchiveIndex(topicArchiveIndex, todayTopicEntry)
      const [existingDates, existingCatalogRaw] = await Promise.all([
        kvGet<string[]>(episodeIndexKey, 'json'),
        kvGet<unknown>(episodeCatalogKey, 'json'),
      ])
      const nextDates = updateEpisodeIndexDates(existingDates, displayDate)

      const fallbackStoryTitles = (stories as Story[])
        .slice(0, 3)
        .map(s => s.title)
        .filter(Boolean)
        .join(' | ')
      const resolvedCatalogTitle = podcastScript.title
        || (fallbackStoryTitles ? `[備用標題] ${displayDate} | ${fallbackStoryTitles}` : `[備用標題] ${displayDate}`)
      const firstDialogueLine = podcastScript.dialogue[0]
        ? `${formatSpeakerDisplayName(podcastScript.dialogue[0].speaker, isEnglish)}: ${podcastScript.dialogue[0].text}`
        : ''
      let workingCatalog = parseEpisodeCatalogIndex(existingCatalogRaw)

      // Bounded progressive backfill in Workflow: reconcile up to 10 missing historical episodes per run
      // until all indexed dates are present, then mark `seeded: true` for 1-KV-read homepage rendering.
      if (!workingCatalog.seeded) {
        const presentDates = new Set(workingCatalog.entries.map(e => e.date))
        presentDates.add(displayDate)
        const missingDates = nextDates.filter(d => !presentDates.has(d))
        const batchMissing = missingDates.slice(0, 10)
        if (batchMissing.length > 0) {
          const pastRecords = await Promise.all(batchMissing.map(async (pastDate) => {
            const rawScript = await kvGet<GeneratedScriptData>(`script:${runEnv}:${variant}:${pastDate}`, 'json')
            if (rawScript) {
              const title = rawScript.title || `[備用標題] ${pastDate}`
              const firstPastLine = Array.isArray(rawScript.dialogue) && rawScript.dialogue[0]
                ? `${formatSpeakerDisplayName(rawScript.dialogue[0].speaker, isEnglish)}: ${rawScript.dialogue[0].text}`
                : ''
              return articleToCatalogEntry({
                date: pastDate,
                title,
                stories: Array.isArray(rawScript.stories) ? rawScript.stories : [],
                podcastContent: firstPastLine,
                blogContent: '',
                introContent: rawScript.introContent || '',
                audio: rawScript.audio || `${pastDate.replaceAll('-', '/')}/${runEnv}/${variant}-${pastDate}.mp3`,
                updatedAt: getArticleTimestamp(pastDate, rawScript.generatedAt),
                variant,
                ...(typeof rawScript.audioDurationSec === 'number' ? { audioDurationSec: rawScript.audioDurationSec } : {}),
              }, variant)
            }
            if (variant === 'hacker-news') {
              const legacy = await kvGet<Article>(`content:${runEnv}:hacker-news:${pastDate}`, 'json')
              if (legacy) {
                return articleToCatalogEntry(legacy, variant)
              }
            }
            return null
          }))
          for (const pastEntry of pastRecords) {
            if (pastEntry) {
              workingCatalog = upsertEpisodeCatalogEntry(workingCatalog, pastEntry)
            }
          }
        }
        if (missingDates.length <= batchMissing.length) {
          workingCatalog = { ...workingCatalog, seeded: true }
        }
      }

      const compactStories = toCatalogStories(stories as Story[])
      const nextCatalogIndex = upsertEpisodeCatalogEntry(workingCatalog, {
        date: displayDate,
        title: resolvedCatalogTitle,
        introContent: introContent.trim() || firstDialogueLine,
        audio: basePodcastKey,
        updatedAt: getArticleTimestamp(displayDate, event.timestamp.getTime()),
        variant,
        ...(compactStories ? { stories: compactStories } : {}),
      })

      await Promise.all([
        kvPut(scriptKey, JSON.stringify(scriptData)), // Permanent storage, never expires
        kvPut(redditDedupeKey, JSON.stringify(nextRedditDedupeIndex), {
          expirationTtl: 60 * 60 * 24 * 14,
        }),
        kvPut(storyDedupeKey, JSON.stringify(nextStoryDedupeIndex), {
          expirationTtl: 60 * 60 * 24 * 14,
        }),
        kvPut(topicArchiveKey, JSON.stringify(nextTopicArchiveIndex), {
          expirationTtl: 60 * 60 * 24 * 60,
        }),
        kvPut(episodeIndexKey, JSON.stringify(nextDates)),
        kvPut(episodeCatalogKey, JSON.stringify(nextCatalogIndex)),
      ])
      console.info(`✅ Script saved to KV: ${scriptKey}`)
    })

    kvRequestLogger.checkpoint('after save script to kv')

    // Ensure downstream workflow triggers start in a clean subrequest budget after KV/R2 writes.
    await step.sleep('pause before trigger downstream workflows', breakTime)

    // Trigger Audio Workflow
    const audioInstanceId = await step.do('trigger audio workflow', IO_STEP_CONFIG, async () => {
      const audioParams: WorkflowParams = {
        today: displayDate,
        variant,
        phase: 'audio',
        force,
        audioKey: podcastAudioKey,
      }
      const childInstanceId = await buildChildWorkflowInstanceId(event.instanceId)
      const { instance, duplicateDetected } = await createIdempotentWorkflowInstance(
        this.env.HACKER_NEWS_AUDIO_WORKFLOW,
        {
          id: childInstanceId,
          params: audioParams,
        },
      )

      console.info(
        duplicateDetected ? 'Audio Workflow already exists' : 'Triggered Audio Workflow from Script Workflow',
        { id: instance.id, params: audioParams },
      )
      return instance.id
    })

    kvRequestLogger.checkpoint('after trigger audio workflow')

    // When completing canonical hacker-news, automatically cascade to English script workflow
    let enScriptInstanceId: string | undefined
    if (variant === 'hacker-news' && !isEnglish) {
      enScriptInstanceId = await step.do('trigger english script workflow', IO_STEP_CONFIG, async () => {
        const enParams: WorkflowParams = {
          today: displayDate,
          variant: 'en',
          phase: 'script',
          force,
        }
        const enInstanceId = await buildWorkflowInstanceId({
          runEnv,
          operationDate: displayDate,
          params: { variant: 'en', phase: 'script', force },
          idempotencyKey: force ? event.instanceId : undefined,
        })
        const { instance, duplicateDetected } = await createIdempotentWorkflowInstance(
          this.env.HACKER_NEWS_WORKFLOW,
          {
            id: enInstanceId,
            params: enParams,
          },
        )
        console.info(
          duplicateDetected ? 'English Script Workflow already exists' : 'Triggered English Script Workflow from Chinese Workflow',
          { id: instance.id, params: enParams },
        )
        return instance.id
      })
      kvRequestLogger.checkpoint('after trigger english script workflow')
    }

    return {
      scriptKey,
      audioInstanceId,
      enScriptInstanceId,
      storyCount: stories.length,
      dialogueLines: podcastScript.dialogue.length,
      llmProvider: podcastScript.llmProvider,
      llmModel: podcastScript.llmModel,
    }
  }
}
