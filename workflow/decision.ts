import type { TopicArchiveIndex } from './efficiency'
import type { Story } from './types'

export interface SystemOneNoulQuestion {
  type: 'noul'
  instructions: string
  criteria?: { true?: string, false?: string }
}

export interface SystemOneNoulAnswer {
  type: 'noul'
  noul: number
}

export interface SystemOneRequest {
  model: string
  state: unknown
  questions: Record<string, SystemOneNoulQuestion>
}

export interface SystemOneResponse {
  model: string
  answers: Record<string, SystemOneNoulAnswer>
  usage?: {
    input_tokens: number
    output_tokens: number
  }
}

export interface DecisionEnv {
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

export const DEFAULT_GEMINI_DECISION_URL = 'https://generativelanguage.googleapis.com/v1beta/decisions'
export const DEFAULT_GEMINI_DECISION_MODEL = 'gemini-decision-1'
export const DEFAULT_CLEF_PRIMARY_URL = 'https://clef.create360.ai/v1/systemone'
export const DEFAULT_CLEF_BACKUP_URL = 'https://clef.aiurl.tw/v1/systemone'
export const DEFAULT_JEV_URL = 'https://api.typesafe.ai/v1/systemone'
export const DEFAULT_DECISION_TIMEOUT_MS = 50_000 // 50 seconds timeout for CPU backup node
export const DEFAULT_DECISION_BATCH_SIZE = 12 // Conservative batch size to prevent token overflow (< 2500 tokens)
export const DEFAULT_SCORE_THRESHOLD = 0.50 // Minimum suitability probability (quality threshold)

export function normalizeSystemOneEndpoint(rawUrl: string): string {
  let url = rawUrl.trim().replace(/\/$/, '')
  if (url.endsWith('/systemone')) {
    return url
  }
  if (!url.endsWith('/v1')) {
    url = `${url}/v1`
  }
  return `${url}/systemone`
}

export function parseDecisionTimeoutMs(value?: string, defaultMs = DEFAULT_DECISION_TIMEOUT_MS): number {
  if (!value) {
    return defaultMs
  }
  const parsed = Number.parseInt(value.trim(), 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : defaultMs
}

export interface DecisionTier {
  name: string
  url: string
  model: string
  apiKey?: string
  authHeaderType?: 'bearer' | 'goog-api-key'
  payloadFormat?: 'systemone' | 'decisions-api'
  timeoutMs: number
}

export function resolveDecisionTiers(env: DecisionEnv, customTimeoutMs?: number): DecisionTier[] {
  const tiers: DecisionTier[] = []
  const clefTimeout = customTimeoutMs || parseDecisionTimeoutMs(env.CLEF_TIMEOUT_MS, DEFAULT_DECISION_TIMEOUT_MS)

  // Tier 0: Google Gemini Decisions API (Priority 0, requires Gemini key)
  const geminiDecisionEnabled = env.GEMINI_DECISION_ENABLED !== 'false'
  const geminiKey = env.GEMINI_DECISION_API_KEY?.trim() || env.GEMINI_TTS_API_SECRET?.trim() || env.GEMINI_API_KEY?.trim()
  if (geminiDecisionEnabled && geminiKey) {
    tiers.push({
      name: 'gemini-decisions',
      url: env.GEMINI_DECISION_BASE_URL?.trim() || DEFAULT_GEMINI_DECISION_URL,
      model: env.GEMINI_DECISION_MODEL?.trim() || DEFAULT_GEMINI_DECISION_MODEL,
      apiKey: geminiKey,
      authHeaderType: 'goog-api-key',
      payloadFormat: 'decisions-api',
      timeoutMs: customTimeoutMs ? Math.min(25_000, customTimeoutMs) : 25_000,
    })
  }

  // Tier 1: TypeSafe Jev Cloud (Priority 1, requires JEV_API_KEY)
  const jevEnabled = env.JEV_ENABLED !== 'false'
  const jevKey = env.JEV_API_KEY?.trim()
  if (jevEnabled && jevKey) {
    const jevUrl = normalizeSystemOneEndpoint(env.JEV_BASE_URL || DEFAULT_JEV_URL)
    tiers.push({
      name: 'jev-cloud',
      url: jevUrl,
      model: env.JEV_MODEL?.trim() || 'jev-latest',
      apiKey: jevKey,
      authHeaderType: 'bearer',
      payloadFormat: 'systemone',
      timeoutMs: customTimeoutMs ? Math.min(30_000, customTimeoutMs) : 30_000,
    })
  }

  // Tier 2: Clef Primary
  const primaryUrl = normalizeSystemOneEndpoint(env.CLEF_BASE_URL || DEFAULT_CLEF_PRIMARY_URL)
  tiers.push({
    name: 'clef-primary',
    url: primaryUrl,
    model: 'clef-flash',
    payloadFormat: 'systemone',
    timeoutMs: clefTimeout,
  })

  // Tier 3: Clef Backup (CPU node, supports up to 50s timeout)
  const backupUrl = normalizeSystemOneEndpoint(env.CLEF_FALLBACK_BASE_URL || DEFAULT_CLEF_BACKUP_URL)
  if (backupUrl !== primaryUrl) {
    tiers.push({
      name: 'clef-backup',
      url: backupUrl,
      model: 'clef-flash',
      payloadFormat: 'systemone',
      timeoutMs: clefTimeout,
    })
  }

  return tiers
}

export async function callSingleTier(
  tier: DecisionTier,
  request: SystemOneRequest,
): Promise<SystemOneResponse> {
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), tier.timeoutMs)

  const headers: Record<string, string> = {
    'Accept': 'application/json',
    'Content-Type': 'application/json',
  }
  if (tier.apiKey) {
    if (tier.authHeaderType === 'goog-api-key') {
      headers['x-goog-api-key'] = tier.apiKey
    }
    else {
      headers.Authorization = `Bearer ${tier.apiKey}`
    }
  }

  const payload = tier.payloadFormat === 'decisions-api'
    ? {
        model: tier.model,
        input: typeof request.state === 'string' ? request.state : JSON.stringify(request.state),
        questions: request.questions,
      }
    : {
        ...request,
        model: tier.model,
      }

  try {
    const response = await fetch(tier.url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    })

    if (!response.ok) {
      const errText = await response.text().catch(() => '')
      throw new Error(`HTTP ${response.status} ${response.statusText}: ${errText.slice(0, 300)}`)
    }

    const data = await response.json() as Record<string, any>
    if (!data || typeof data !== 'object' || !data.answers) {
      throw new Error('Invalid System One / Decisions API response format')
    }

    const normalizedUsage = data.usage
      ? {
          input_tokens: data.usage.total_input_tokens ?? data.usage.input_tokens ?? 0,
          output_tokens: data.usage.total_output_tokens ?? data.usage.output_tokens ?? 0,
        }
      : undefined

    return {
      model: data.model || tier.model,
      answers: data.answers,
      usage: normalizedUsage,
    }
  }
  finally {
    clearTimeout(timeoutId)
  }
}

export async function callDecisionSystemOne(
  request: SystemOneRequest,
  env: DecisionEnv,
  options: { timeoutMs?: number, deadline?: number, trippedTiers?: Set<string> } = {},
): Promise<{ response: SystemOneResponse, tierUsed: string }> {
  const tiers = resolveDecisionTiers(env, options.timeoutMs)
  let lastError: Error | null = null

  for (const tier of tiers) {
    if (options.trippedTiers?.has(tier.name)) {
      continue
    }

    const remainingMs = options.deadline ? options.deadline - Date.now() : tier.timeoutMs
    if (remainingMs <= 2000) {
      console.warn(`[Decision System One] Skipping tier ${tier.name} due to low time budget (${remainingMs}ms remaining)`)
      break
    }

    const effectiveTier: DecisionTier = {
      ...tier,
      timeoutMs: Math.min(tier.timeoutMs, Math.max(1000, remainingMs)),
    }

    try {
      console.info(`[Decision System One] Attempting tier: ${effectiveTier.name} (${effectiveTier.url}), timeout: ${effectiveTier.timeoutMs}ms`)
      const start = Date.now()
      const response = await callSingleTier(effectiveTier, request)
      const durationMs = Date.now() - start
      console.info(`[Decision System One] Success via ${effectiveTier.name} in ${durationMs}ms, tokens: in=${response.usage?.input_tokens ?? 0}`)
      return { response, tierUsed: effectiveTier.name }
    }
    catch (err: unknown) {
      const error = err instanceof Error ? err : new Error(String(err))
      console.warn(`[Decision System One] Tier ${effectiveTier.name} failed:`, error.message)
      options.trippedTiers?.add(tier.name)
      lastError = error
    }
  }

  throw new Error(`All decision tiers failed. Last error: ${lastError?.message || 'unknown'}`)
}

export function chunkArray<T>(items: readonly T[], chunkSize: number): T[][] {
  const chunks: T[][] = []
  for (let i = 0; i < items.length; i += chunkSize) {
    chunks.push(items.slice(i, i + chunkSize))
  }
  return chunks
}

export interface CurateStoriesOptions {
  batchSize?: number
  minScoreThreshold?: number
  targetBudget?: number
  minBudget?: number
  maxBudget?: number
  targetLimits?: Record<string, number>
  hnFloor?: number
  hnTarget?: number
  maxSecondaryStories?: number
  timeoutMs?: number
  overallTimeoutMs?: number
  delayBetweenBatchesMs?: number
  topicArchive?: TopicArchiveIndex
  displayDate?: string
}

export interface RecentCoveredEpisode {
  date: string
  episodeTitle: string
  topics: string[]
}

export function extractRecentCoveredEpisodes(
  topicArchive?: TopicArchiveIndex,
  displayDate?: string,
  maxDays = 4,
): RecentCoveredEpisode[] {
  if (!topicArchive?.entries?.length) {
    return []
  }

  return topicArchive.entries
    .filter(entry => !displayDate || entry.date < displayDate)
    .slice(0, maxDays)
    .map(entry => ({
      date: entry.date,
      episodeTitle: entry.episodeTitle,
      topics: entry.topics.slice(0, 12).map(t => t.title),
    }))
}

function formatRecentEpisodesInstruction(recentEpisodes: readonly RecentCoveredEpisode[]): string {
  if (recentEpisodes.length === 0) {
    return ''
  }
  const lines = recentEpisodes.map((ep) => {
    const topicsSummary = ep.topics.slice(0, 6).join(' | ')
    return `${ep.date} (${ep.episodeTitle}): ${topicsSummary}`
  })
  return ` Recent episodes already covered: [${lines.join(' ; ')}]. If this story merely repeats, reacts to, or rehashes an ongoing controversy/topic already heavily covered in those recent episodes without a major new technical release or primary breakthrough, penalize its score (0.15-0.35) for topic diversity.`
}

export function isObituaryOrMemorial(title?: string): boolean {
  if (!title) {
    return false
  }
  return /\b(?:has died|passed away|dies at \d+|dead at \d+|in memoriam|obituary|r\.?i\.?p\.?)\b/i.test(title)
    || /辭世|逝世|去世|享年|訃告|訃聞|逝去/.test(title)
}

/**
 * 依據決策模型對候選故事進行批次評分（回傳全體候選與分數，供後續語意聚類與雙軌挑選使用）
 * 採保守分批策略（預設每批 12 篇），避免擠爆模型上下文視窗（4096 tokens）與保護自架 CPU 節點
 */
export async function scoreStoriesWithDecision(
  stories: readonly Story[],
  env: DecisionEnv,
  options: CurateStoriesOptions = {},
): Promise<Story[]> {
  const candidateStories = stories.filter((story) => {
    if (isObituaryOrMemorial(story.title)) {
      console.info(`[Decision] Excluding obituary/memorial topic: "${story.title}"`)
      return false
    }
    return true
  })

  if (!candidateStories.length) {
    return []
  }

  const scoredStories: Story[] = []
  const minThreshold = options.minScoreThreshold ?? DEFAULT_SCORE_THRESHOLD
  const recentEpisodes = extractRecentCoveredEpisodes(options.topicArchive, options.displayDate)
  const recentHistoryHint = formatRecentEpisodesInstruction(recentEpisodes)

  const otherTiersEnabled = (
    (env.GEMINI_DECISION_ENABLED !== 'false' && Boolean(env.GEMINI_DECISION_API_KEY?.trim() || env.GEMINI_TTS_API_SECRET?.trim() || env.GEMINI_API_KEY?.trim()))
    || (env.JEV_ENABLED !== 'false' && Boolean(env.JEV_API_KEY?.trim()))
  )

  if (env.CLEF_ENABLED === 'false' && !otherTiersEnabled) {
    // When decision scoring is disabled, still enforce dual-track source quotas and budget caps
    // instead of passing all ~57 raw candidates downstream.
    console.info('[Decision] Decision scoring is disabled (CLEF_ENABLED=false and no other tier configured), applying quota caps only')
    for (const story of candidateStories) {
      scoredStories.push({
        ...story,
        decisionScore: Math.max(0.5, minThreshold),
      })
    }
  }
  else {
    const batchSize = Math.max(1, options.batchSize || DEFAULT_DECISION_BATCH_SIZE)
    const overallTimeoutMs = options.overallTimeoutMs ?? 90_000
    const deadline = Date.now() + overallTimeoutMs
    const batches = chunkArray(candidateStories, batchSize)
    const trippedTiers = new Set<string>()

    console.info(`[Decision] Scoring ${candidateStories.length} stories across ${batches.length} batch(es) of max ${batchSize}, budget: ${overallTimeoutMs}ms`)

    for (let bIndex = 0; bIndex < batches.length; bIndex++) {
      const batch = batches[bIndex]

      if (Date.now() >= deadline - 3000) {
        console.warn(`[Decision] Curation deadline reached before batch ${bIndex + 1}/${batches.length}, assigning conservative fallback score`)
        for (const story of batch) {
          scoredStories.push({
            ...story,
            decisionScore: 0.45,
          })
        }
        continue
      }

      if (bIndex > 0 && options.delayBetweenBatchesMs) {
        await new Promise(resolve => setTimeout(resolve, options.delayBetweenBatchesMs))
      }

      const state = batch.map((story, idx) => {
        const points = story.score ?? story.upvotes ?? story.votes ?? story.stars
        return {
          id: story.id || `idx-${idx}`,
          title: story.title || '',
          source: story.source || 'unknown',
          ...(typeof points === 'number' && Number.isFinite(points) && points > 0 ? { points } : {}),
          ...(typeof story.comments === 'number' && Number.isFinite(story.comments) && story.comments >= 0 ? { comments: story.comments } : {}),
          ...(typeof story.description === 'string' && story.description ? { description: story.description.slice(0, 200) } : {}),
        }
      })

      const questionKeys: string[] = []
      const questions: Record<string, SystemOneNoulQuestion> = {}
      for (const [idx, story] of batch.entries()) {
        const rawId = story.id || `idx-${idx}`
        const safeId = rawId.replace(/[^\w-]/g, '_').slice(0, 30)
        const qKey = `fit_${bIndex}_${idx}_${safeId}`
        questionKeys.push(qKey)
        const cleanTitle = (story.title || '').replace(/[\r\n]+/g, ' ').replace(/"/g, '\'').trim().slice(0, 300)
        const srcTag = story.source ? `[${story.source}] ` : ''
        const points = story.score ?? story.upvotes ?? story.votes ?? story.stars
        const comments = story.comments
        const communitySignals = [
          typeof points === 'number' && Number.isFinite(points) && points > 0 ? `${points} points` : '',
          typeof comments === 'number' && Number.isFinite(comments) && comments > 0 ? `${comments} comments` : '',
        ].filter(Boolean).join(', ')
        const metaTag = communitySignals ? ` (${communitySignals})` : ''

        questions[qKey] = {
          type: 'noul',
          instructions: `Rate the suitability of story ${safeId}: ${srcTag}"${cleanTitle}"${metaTag} for a premier daily hacker & tech news podcast (like Hacker News Daily in Traditional Chinese). High suitability (0.7-1.0): cutting-edge AI/LLM models, developer tooling, databases, open-source projects, system engineering, semiconductors & hardware architecture breakthroughs, critical cybersecurity incidents/CVEs, and hacker tech culture (strong community discussion/points reinforce relevance). Low suitability (0.0-0.4): obituaries/memorials, hiring/job ads, absolute beginner tutorials, pure marketing/commercial accessory promotions, or general non-tech news regardless of points.${recentHistoryHint}`,
        }
      }

      try {
        const { response, tierUsed } = await callDecisionSystemOne(
          { model: 'clef-flash', state, questions },
          env,
          { timeoutMs: options.timeoutMs, deadline, trippedTiers },
        )

        for (const [idx, story] of batch.entries()) {
          const qKey = questionKeys[idx]
          const answer = response.answers[qKey]
          const score = (typeof answer?.noul === 'number' && Number.isFinite(answer.noul))
            ? Math.max(0, Math.min(1, answer.noul))
            : 0.5
          scoredStories.push({
            ...story,
            decisionScore: score,
          })
        }
        console.info(`[Decision] Batch ${bIndex + 1}/${batches.length} evaluated via ${tierUsed}`)
      }
      catch (err: unknown) {
        console.warn(`[Decision] Batch ${bIndex + 1}/${batches.length} decision call failed, using conservative fallback score:`, err instanceof Error ? err.message : err)
        for (const story of batch) {
          scoredStories.push({
            ...story,
            decisionScore: 0.45,
          })
        }
      }
    }
  }

  return [...scoredStories].sort((a, b) => (b.decisionScore ?? 0) - (a.decisionScore ?? 0))
}

/**
 * 依據雙軌來源配額與分數門檻挑選最終入選故事
 */
export function selectStoriesWithDualTrackQuotas(
  scoredStories: readonly Story[],
  options: CurateStoriesOptions = {},
): Story[] {
  if (!scoredStories.length) {
    return []
  }

  const minThreshold = options.minScoreThreshold ?? DEFAULT_SCORE_THRESHOLD
  const sorted = [...scoredStories].sort((a, b) => (b.decisionScore ?? 0) - (a.decisionScore ?? 0))
  const targetFloor = options.minBudget ?? (options.targetBudget ? Math.min(options.targetBudget, 5) : 5)
  const minKeepCount = Math.min(sorted.length, targetFloor)
  const effectiveMaxBudget = options.maxBudget ?? options.targetBudget

  // 依來源限制與分數挑選故事（雙軌制：確保 Hacker News 核心主力地位，副來源點綴多樣性）
  let finalSelection: Story[] = []
  if (options.targetLimits && Object.keys(options.targetLimits).length > 0) {
    const limits = options.targetLimits
    const hnLimit = limits['hacker-news'] ?? 10
    const hnFloor = Math.min(options.hnFloor ?? 8, hnLimit)
    const hnTarget = Math.min(options.hnTarget ?? 10, hnLimit)
    const maxSecondary = Math.max(0, Math.floor(options.maxSecondaryStories ?? 4))

    // 分流：Hacker News 與副來源獨立評估
    const hnStories = sorted.filter(s => s.source === 'hacker-news')
    const secondaryStories = sorted.filter(s => s.source !== 'hacker-news')

    // 1. Hacker News 主軌挑選
    const hnQualified = hnStories.filter(s => (s.decisionScore ?? 0) >= minThreshold)
    let selectedHn: Story[] = []

    if (hnQualified.length >= hnTarget) {
      // 超過或達到目標篇數：取至上限 (最多 hnLimit 篇，例如 10 篇)
      selectedHn = hnQualified.slice(0, hnLimit)
    }
    else if (hnQualified.length >= hnFloor) {
      // 介於保底與目標篇數之間：保留全部合格文章
      selectedHn = hnQualified
    }
    else {
      // 合格數量不足保底篇數：取全部合格文章，並由未達門檻文章中依最高分依序補足至保底篇數 (hnFloor 篇)
      const needed = Math.min(hnStories.length, hnFloor) - hnQualified.length
      const unqualified = hnStories.filter(s => (s.decisionScore ?? 0) < minThreshold)
      selectedHn = [...hnQualified, ...unqualified.slice(0, needed)]
    }

    // 2. 副來源客座軌挑選 (嚴格限制每源上限，且總量不超過 maxSecondary)
    const secondaryCounts: Record<string, number> = {}
    const selectedSecondary: Story[] = []

    for (const story of secondaryStories) {
      if (selectedSecondary.length >= maxSecondary) {
        break
      }
      const src = story.source || 'unknown'
      const limit = limits[src]
      const count = secondaryCounts[src] || 0
      const passesThreshold = (story.decisionScore ?? 0) >= minThreshold

      if (passesThreshold && (typeof limit !== 'number' || count < limit)) {
        selectedSecondary.push(story)
        secondaryCounts[src] = count + 1
      }
    }

    finalSelection = [...selectedHn, ...selectedSecondary]

    // 若通過門檻或合格數量未達 minKeepCount：
    // 第一階段：優先從未入選的故事中挑選「仍符合來源配額上限」的故事（按分數由高到低，確保社群多樣性與遵守上限）
    if (finalSelection.length < minKeepCount) {
      const selectedKeys = new Set(finalSelection.map(s => `${s.source || 'unknown'}:${s.id || ''}`))
      const currentCounts: Record<string, number> = {
        'hacker-news': selectedHn.length,
        ...secondaryCounts,
      }
      const unselected = sorted.filter(s => s.id && !selectedKeys.has(`${s.source || 'unknown'}:${s.id}`))
      const remainingUnselected: Story[] = []

      for (const story of unselected) {
        if (finalSelection.length >= minKeepCount) {
          remainingUnselected.push(story)
          continue
        }
        const src = story.source || 'unknown'
        const isSecondary = src !== 'hacker-news'
        const limit = typeof limits[src] === 'number'
          ? Math.max(0, Math.floor(limits[src]!))
          : (isSecondary ? 1 : hnLimit)
        const count = currentCounts[src] || 0
        const totalSecondary = Object.entries(currentCounts)
          .filter(([s]) => s !== 'hacker-news')
          .reduce((sum, [, c]) => sum + c, 0)

        // 副來源嚴格受限於單源 limit 與 maxSecondary 總額限制，絕不可超標！
        if (isSecondary && totalSecondary >= maxSecondary) {
          remainingUnselected.push(story)
          continue
        }

        if (typeof limit !== 'number' || count < limit) {
          finalSelection.push(story)
          currentCounts[src] = count + 1
        }
        else {
          remainingUnselected.push(story)
        }
      }

      // 第二階段：若 HN 仍有未達門檻的故事且仍未達 minKeepCount，依分數補齊 HN 缺額（副來源絕不喧賓奪主）
      if (finalSelection.length < minKeepCount) {
        const remainingHn = remainingUnselected.filter(s => s.source === 'hacker-news')
        const needed = Math.min(minKeepCount - finalSelection.length, remainingHn.length)
        finalSelection.push(...remainingHn.slice(0, needed))
      }
    }

    // 最終按分數由高到低排序呈現
    finalSelection.sort((a, b) => (b.decisionScore ?? 0) - (a.decisionScore ?? 0))
  }
  else {
    const filtered = sorted.filter(s => (s.decisionScore ?? 0) >= minThreshold)
    finalSelection = filtered.length >= minKeepCount ? filtered : sorted.slice(0, minKeepCount)
  }

  // 若有指定最大篇數限制 (maxBudget)，截取前 N 篇；在雙軌制下優先裁減副來源，絕不犧牲 HN 主線保底篇數 (hnFloor)
  if (typeof effectiveMaxBudget === 'number' && effectiveMaxBudget > 0 && finalSelection.length > effectiveMaxBudget) {
    if (options.targetLimits && Object.keys(options.targetLimits).length > 0) {
      const hnFloor = Math.min(options.hnFloor ?? 8, options.targetLimits['hacker-news'] ?? 10)
      const hnSelected = finalSelection.filter(s => s.source === 'hacker-news')
      const secondarySelected = finalSelection.filter(s => s.source !== 'hacker-news')

      // 優先保留 HN 篇數 (若預算足夠保留全部已選 HN，若預算吃緊也優先保障 hnFloor)
      const targetHnCount = Math.min(hnSelected.length, Math.max(hnFloor, effectiveMaxBudget - secondarySelected.length))
      const remainingForSecondary = Math.max(0, effectiveMaxBudget - targetHnCount)
      const trimmedSecondary = secondarySelected.slice(0, remainingForSecondary)
      const trimmedHn = hnSelected.slice(0, effectiveMaxBudget - trimmedSecondary.length)

      finalSelection = [...trimmedHn, ...trimmedSecondary].sort((a, b) => (b.decisionScore ?? 0) - (a.decisionScore ?? 0))
    }
    else {
      finalSelection = finalSelection.slice(0, effectiveMaxBudget)
    }
  }

  console.info(`[Decision] Curated ${finalSelection.length} stories (target range ${minKeepCount}-${effectiveMaxBudget ?? 'unlimited'}) from ${scoredStories.length} candidates. Top score: ${finalSelection[0]?.decisionScore?.toFixed(3)}, Lowest: ${finalSelection[finalSelection.length - 1]?.decisionScore?.toFixed(3)}`)
  return finalSelection
}

/**
 * 依據決策模型對候選故事進行批次評分與篩選
 */
export async function curateStoriesWithDecision(
  stories: readonly Story[],
  env: DecisionEnv,
  options: CurateStoriesOptions = {},
): Promise<Story[]> {
  const scored = await scoreStoriesWithDecision(stories, env, options)
  return selectStoriesWithDualTrackQuotas(scored, options)
}
