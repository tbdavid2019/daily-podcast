import type { CurateStoriesOptions, RecentCoveredEpisode } from './decision'
import type { TopicArchiveIndex } from './efficiency'
import type { LlmConfig, StreamedCompletionResult } from './llm'
import type { Story } from './types'
import { extractRecentCoveredEpisodes, selectStoriesWithDualTrackQuotas } from './decision'
import { extractKeywords } from './efficiency'

export type SemanticRepeatType = 'fresh' | 'followup_breakthrough' | 'saturated_rehash'

export interface SemanticStoryAnnotation {
  idx: number
  cluster: string
  repeatType: SemanticRepeatType
  novelty: number
  appeal: number
  reason?: string
}

export type SemanticLlmRunner = (
  operation: string,
  kind: 'standard' | 'thinking',
  run: (config: LlmConfig, modelName: string) => Promise<StreamedCompletionResult>,
) => Promise<StreamedCompletionResult>

export interface SemanticCurationOptions extends CurateStoriesOptions {
  topicArchive?: TopicArchiveIndex
  displayDate?: string
  maxFreshPerCluster?: number
  maxRepeatedPerCluster?: number
  maxCandidatesForLlm?: number
  llmTimeoutMs?: number
  runLlm?: SemanticLlmRunner
  streamCompletion?: (options: {
    config: LlmConfig
    model: string
    system: string
    prompt: string
    maxOutputTokens?: number
    timeoutMs?: number
  }) => Promise<StreamedCompletionResult>
}

export interface SemanticCurationResult {
  stories: Story[]
  curatedBy: 'llm' | 'fallback'
  llmAnnotatedCount: number
  totalCandidatesSent: number
}

export const SEMANTIC_CURATION_SYSTEM_PROMPT = `
You are the Managing Editor of "DAVID888 Daily", a premier Traditional Chinese tech & hacker podcast.
Your job is to select a FRESH, HIGH-ENGAGEMENT, FUN, and TECHNICALLY DEEP daily lineup while ruthlessly preventing listener fatigue from multi-day drama/PR loops.

Evaluate EVERY candidate idx (0..N-1) across four editorial dimensions:
1. Freshness vs. RECENT_EPISODES (last 1-4 days):
   - "cluster": concise lowercase kebab-case event/topic slug. Group stories about the SAME underlying event, company controversy, or product release into the EXACT SAME "cluster" slug even when headlines share zero exact words (e.g. "I can't give you that tokenizer", "Opus 5.6 safeguards blocked genealogy", "Ask HN: Where to move after Claude Code", and "Anthropic pretraining ban" are ALL the same cluster).
   - "repeatType":
     * "saturated_rehash": Opinions, rants, migration threads, or follow-ups to a controversy/storyline already covered in RECENT_EPISODES without a major new technical release.
     * "followup_breakthrough": Same company/project as recent days, BUT brings a genuinely distinct major technical milestone or unrelated engineering launch.
     * "fresh": Distinct topic not covered in RECENT_EPISODES.
   - "novelty": 0.0-1.0 (0.05-0.25 for saturated_rehash, 0.55-0.80 for followup_breakthrough, 0.70-1.00 for fresh).
2. Community Heat & Discussion Depth & Listener Fun ("appeal": 0.0-1.0):
   - High "appeal" (0.75-1.0): high points/comments signaling rich technical debate, surprising hacks, reverse engineering, systems/database/kernel/hardware breakthroughs, critical security CVEs, clever Show HNs, or genuinely fun/fascinating science & tech stories that make great audio storytelling.
   - Low "appeal" (0.10-0.45): repetitive corporate drama rants, shallow promotional posts, meta-complaints ("can we have a non-AI page"), or dry routine announcements.

Output ONLY valid JSON (no prose, no markdown outside JSON):
{"items":[{"idx":0,"cluster":"slug","repeatType":"fresh","novelty":0.9,"appeal":0.85}]}
`.trim()

function normalizeClusterSlug(raw: unknown, fallbackIdx: number): string {
  if (typeof raw !== 'string') {
    return `story-${fallbackIdx}`
  }
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4E00-\u9FA5-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
  return slug || `story-${fallbackIdx}`
}

function clampScore(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback
  }
  return Math.max(0, Math.min(1, value))
}

function normalizeRepeatType(value: unknown): SemanticRepeatType {
  if (value === 'saturated_rehash' || value === 'followup_breakthrough' || value === 'fresh') {
    return value
  }
  return 'fresh'
}

function stripJsonCodeFences(rawText: string): string {
  const trimmed = rawText.trim()
  const fenceStart = trimmed.indexOf('```')
  if (fenceStart !== -1) {
    const afterStart = trimmed.indexOf('\n', fenceStart)
    const fenceEnd = afterStart !== -1 ? trimmed.indexOf('```', afterStart + 1) : -1
    if (afterStart !== -1 && fenceEnd !== -1) {
      return trimmed.slice(afterStart + 1, fenceEnd).trim()
    }
    if (afterStart !== -1) {
      return trimmed.slice(afterStart + 1).trim()
    }
  }
  const firstBrace = trimmed.indexOf('{')
  const lastBrace = trimmed.lastIndexOf('}')
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1)
  }
  return trimmed
}

function recoverTruncatedJsonObjects(raw: string): unknown[] {
  const objects: unknown[] = []
  let depth = 0
  let inString = false
  let escapeNext = false
  let startIdx = -1

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (escapeNext) {
      escapeNext = false
      continue
    }
    if (ch === '\\' && inString) {
      escapeNext = true
      continue
    }
    if (ch === '"') {
      inString = !inString
      continue
    }
    if (inString) {
      continue
    }
    if (ch === '{') {
      if (depth === 0 || (depth === 1 && raw.slice(0, i).includes('"items"'))) {
        startIdx = i
      }
      depth += 1
    }
    else if (ch === '}') {
      depth -= 1
      if (startIdx !== -1 && (depth === 0 || (depth === 1 && raw.slice(0, startIdx).includes('"items"')))) {
        const candidate = raw.slice(startIdx, i + 1)
        try {
          const parsed = JSON.parse(candidate) as Record<string, unknown>
          if (parsed && typeof parsed === 'object' && typeof parsed.idx === 'number') {
            objects.push(parsed)
          }
        }
        catch {
          // ignore malformed fragment
        }
        startIdx = -1
      }
    }
  }

  return objects
}

export function parseSemanticCurationResponse(
  rawText: string,
  candidateCount: number,
): Map<number, SemanticStoryAnnotation> {
  const annotations = new Map<number, SemanticStoryAnnotation>()
  if (!rawText || typeof rawText !== 'string') {
    return annotations
  }

  const cleaned = stripJsonCodeFences(rawText)
  let rawItems: unknown[] = []

  try {
    const parsed: unknown = JSON.parse(cleaned)
    rawItems = Array.isArray(parsed)
      ? parsed
      : (parsed && typeof parsed === 'object' && Array.isArray((parsed as { items?: unknown }).items))
          ? (parsed as { items: unknown[] }).items
          : []
  }
  catch {
    rawItems = recoverTruncatedJsonObjects(cleaned)
  }

  for (const item of rawItems) {
    if (!item || typeof item !== 'object') {
      continue
    }
    const record = item as Record<string, unknown>
    const idx = typeof record.idx === 'number' ? Math.trunc(record.idx) : Number.NaN
    if (!Number.isInteger(idx) || idx < 0 || idx >= candidateCount || annotations.has(idx)) {
      continue
    }
    const repeatType = normalizeRepeatType(record.repeatType)
    const defaultNovelty = repeatType === 'saturated_rehash' ? 0.20 : 0.75
    const defaultAppeal = repeatType === 'saturated_rehash' ? 0.35 : 0.70
    annotations.set(idx, {
      idx,
      cluster: normalizeClusterSlug(record.cluster, idx),
      repeatType,
      novelty: clampScore(record.novelty, defaultNovelty),
      appeal: clampScore(record.appeal, defaultAppeal),
      ...(typeof record.reason === 'string' && record.reason.trim() ? { reason: record.reason.trim().slice(0, 160) } : {}),
    })
  }

  return annotations
}

function computeCommunitySignalBonus(story: Story): number {
  const points = story.score ?? story.upvotes ?? story.votes ?? story.stars ?? 0
  const comments = story.comments ?? 0
  // Log-scaled normalized community heat + discussion depth in [0, 1]
  const heat = points > 0 ? Math.min(1, Math.log10(points + 1) / 3.4) : 0.35
  const depth = comments > 0 ? Math.min(1, Math.log10(comments + 1) / 2.8) : 0.30
  return Number((heat * 0.5 + depth * 0.5).toFixed(4))
}

function buildRecentKeywordSet(recentEpisodes: readonly RecentCoveredEpisode[]): Map<string, number> {
  const keywordDays = new Map<string, Set<string>>()
  for (const episode of recentEpisodes) {
    const topicText = episode.topics
      .map(t => `${t.title} ${t.summary || ''}`)
      .join(' ')
    const text = `${episode.episodeTitle} ${topicText}`
    for (const kw of extractKeywords(text)) {
      const lower = kw.toLowerCase()
      if (lower.length < 4) {
        continue
      }
      if (!keywordDays.has(lower)) {
        keywordDays.set(lower, new Set())
      }
      keywordDays.get(lower)!.add(episode.date)
    }
  }
  const counts = new Map<string, number>()
  for (const [kw, dates] of keywordDays.entries()) {
    counts.set(kw, dates.size)
  }
  return counts
}

/**
 * 決定性備援語意分群：在 LLM 未覆蓋或端點失敗時，透過關鍵字與最近數日主題重疊度進行聚類與冷卻保護
 */
export function buildFallbackSemanticAnnotations(
  stories: readonly Story[],
  recentEpisodes: readonly RecentCoveredEpisode[],
): Map<number, SemanticStoryAnnotation> {
  const recentKeywordDayCounts = buildRecentKeywordSet(recentEpisodes)
  const storyKeywords = stories.map(story =>
    extractKeywords(story.title || '')
      .map(k => k.toLowerCase())
      .filter(k => k.length >= 4),
  )

  const annotations = new Map<number, SemanticStoryAnnotation>()
  const clusterRepresentatives: Array<{ cluster: string, keywords: Set<string> }> = []

  for (let idx = 0; idx < stories.length; idx++) {
    const kws = storyKeywords[idx]
    const kwSet = new Set(kws)

    let matchedCluster: string | undefined
    for (const rep of clusterRepresentatives) {
      let overlap = 0
      let hasLongDistinctive = false
      for (const kw of kwSet) {
        if (rep.keywords.has(kw)) {
          overlap += 1
          if (kw.length >= 6) {
            hasLongDistinctive = true
          }
        }
      }
      if (overlap >= 2 || (overlap >= 1 && hasLongDistinctive)) {
        matchedCluster = rep.cluster
        break
      }
    }

    if (!matchedCluster) {
      const anchor = [...kwSet].sort((a, b) => b.length - a.length)[0]
      matchedCluster = normalizeClusterSlug(anchor ? `kw-${anchor}` : `story-${idx}`, idx)
      clusterRepresentatives.push({ cluster: matchedCluster, keywords: kwSet })
    }

    let maxRecentDays = 0
    let matchedMultiDayKeywords = 0
    for (const kw of kwSet) {
      const days = recentKeywordDayCounts.get(kw) || 0
      if (days > maxRecentDays) {
        maxRecentDays = days
      }
      if (days >= 2) {
        matchedMultiDayKeywords += 1
      }
    }

    const isSaturated = maxRecentDays >= 2 || (matchedMultiDayKeywords >= 1 && maxRecentDays >= 1)
    const communityBonus = computeCommunitySignalBonus(stories[idx])
    annotations.set(idx, {
      idx,
      cluster: matchedCluster,
      repeatType: isSaturated ? 'saturated_rehash' : 'fresh',
      novelty: isSaturated ? 0.25 : 0.75,
      appeal: isSaturated ? Math.min(0.45, communityBonus) : communityBonus,
    })
  }

  return annotations
}

function selectCandidatesForLlm(stories: readonly Story[], maxCandidates: number): Story[] {
  if (stories.length <= maxCandidates) {
    return [...stories]
  }
  const scored = stories.map(story => ({
    story,
    preRank: clampScore(story.decisionScore, 0.5) * 0.7 + computeCommunitySignalBonus(story) * 0.3,
  }))
  const hn = scored
    .filter(item => item.story.source === 'hacker-news')
    .sort((a, b) => b.preRank - a.preRank)
  const secondary = scored
    .filter(item => item.story.source !== 'hacker-news')
    .sort((a, b) => b.preRank - a.preRank)

  const secondaryQuota = Math.min(secondary.length, Math.max(8, Math.floor(maxCandidates * 0.28)))
  const hnQuota = Math.min(hn.length, maxCandidates - secondaryQuota)
  const chosen = [
    ...hn.slice(0, hnQuota).map(i => i.story),
    ...secondary.slice(0, secondaryQuota).map(i => i.story),
  ]
  if (chosen.length < maxCandidates) {
    const remainingHn = hn.slice(hnQuota, hnQuota + (maxCandidates - chosen.length)).map(i => i.story)
    chosen.push(...remainingHn)
  }
  return chosen
}

function buildSemanticCurationPrompt(
  stories: readonly Story[],
  recentEpisodes: readonly RecentCoveredEpisode[],
  displayDate?: string,
): string {
  const recentSection = recentEpisodes.length > 0
    ? recentEpisodes.map((ep) => {
        const topicsList = ep.topics.slice(0, 8).map(t =>
          t.summary ? `  - ${t.title} (${t.summary})` : `  - ${t.title}`,
        ).join('\n')
        return `- ${ep.date}: ${ep.episodeTitle}\n${topicsList}`
      }).join('\n')
    : '(No recent episodes recorded)'

  const candidatesPayload = stories.map((story, idx) => {
    const points = story.score ?? story.upvotes ?? story.votes ?? story.stars
    return {
      idx,
      source: story.source || 'unknown',
      title: (story.title || '').slice(0, 200),
      ...(typeof points === 'number' && Number.isFinite(points) ? { points } : {}),
      ...(typeof story.comments === 'number' && Number.isFinite(story.comments) ? { comments: story.comments } : {}),
      decisionScore: typeof story.decisionScore === 'number' ? Number(story.decisionScore.toFixed(3)) : 0.5,
    }
  })

  return [
    displayDate ? `TODAY_DATE: ${displayDate}` : '',
    `RECENT_EPISODES (last ${recentEpisodes.length} days):\n${recentSection}`,
    `TODAY_CANDIDATES (${candidatesPayload.length} stories):\n${JSON.stringify(candidatesPayload)}`,
    'Return ONLY valid JSON {"items":[...]} covering every idx.',
  ].filter(Boolean).join('\n\n')
}

export function applySemanticTopicDiversity(
  scoredStories: readonly Story[],
  annotations: ReadonlyMap<number, SemanticStoryAnnotation>,
  options: SemanticCurationOptions = {},
): Story[] {
  if (!scoredStories.length) {
    return []
  }

  const maxFreshPerCluster = Math.max(1, options.maxFreshPerCluster ?? 2)
  const maxRepeatedPerCluster = Math.max(0, options.maxRepeatedPerCluster ?? 1)
  const minBudget = options.minBudget ?? (options.targetBudget ? Math.min(options.targetBudget, 5) : 5)

  interface AnnotatedCandidate {
    story: Story
    annotation: SemanticStoryAnnotation
    adjustedScore: number
  }

  const candidates: AnnotatedCandidate[] = scoredStories.map((story, idx) => {
    const baseScore = clampScore(story.decisionScore, 0.5)
    const communitySignal = computeCommunitySignalBonus(story)
    const annotation = annotations.get(idx) || {
      idx,
      cluster: `story-${idx}`,
      repeatType: 'fresh',
      novelty: baseScore,
      appeal: communitySignal,
    }

    let adjustedScore: number
    if (annotation.repeatType === 'saturated_rehash') {
      // Strongly demote multi-day saturated rehashes so fresh stories lead the episode
      adjustedScore = Number((baseScore * 0.35 * (0.30 + 0.70 * annotation.novelty) + annotation.appeal * 0.10).toFixed(4))
    }
    else if (annotation.repeatType === 'followup_breakthrough') {
      adjustedScore = Number((baseScore * 0.40 + annotation.novelty * 0.25 + annotation.appeal * 0.25 + communitySignal * 0.10).toFixed(4))
    }
    else {
      adjustedScore = Number((baseScore * 0.35 + annotation.novelty * 0.30 + annotation.appeal * 0.25 + communitySignal * 0.10).toFixed(4))
    }

    return {
      story: {
        ...story,
        decisionScore: adjustedScore,
      },
      annotation,
      adjustedScore,
    }
  })

  candidates.sort((a, b) => b.adjustedScore - a.adjustedScore)

  const clusterCounts = new Map<string, number>()
  const primaryPool: Story[] = []
  const overflowPool: AnnotatedCandidate[] = []

  for (const item of candidates) {
    const { cluster, repeatType, novelty } = item.annotation
    const currentCount = clusterCounts.get(cluster) || 0

    let clusterCap = maxFreshPerCluster
    if (repeatType === 'saturated_rehash') {
      // Suppress low-novelty saturated rehashes completely in primary pool; allow at most 1 if notable
      clusterCap = novelty < 0.35 ? 0 : maxRepeatedPerCluster
    }

    if (currentCount < clusterCap) {
      clusterCounts.set(cluster, currentCount + 1)
      primaryPool.push(item.story)
    }
    else {
      overflowPool.push(item)
    }
  }

  const selected = selectStoriesWithDualTrackQuotas(primaryPool, options)

  // Safety rail: if strict cluster suppression left fewer than target floor, backfill ONLY the deficit
  // from overflow without discarding the diversity caps already applied to `selected`.
  const hnLimit = options.targetLimits?.['hacker-news'] ?? 10
  const targetHnFloor = Math.min(
    options.hnFloor ?? 8,
    hnLimit,
    scoredStories.filter(s => s.source === 'hacker-news').length,
  )
  const targetFloor = Math.min(scoredStories.length, minBudget)
  const effectiveMaxBudget = options.maxBudget ?? options.targetBudget ?? 14
  const maxSecondary = Math.max(0, Math.floor(options.maxSecondaryStories ?? 4))

  const selectedIds = new Set(selected.map(s => `${s.source || 'unknown'}:${s.id || s.title || ''}`))
  let currentHn = selected.filter(s => s.source === 'hacker-news').length
  const currentCounts: Record<string, number> = {}
  for (const s of selected) {
    const src = s.source || 'unknown'
    currentCounts[src] = (currentCounts[src] || 0) + 1
  }
  let currentSecondary = selected.length - currentHn

  if (overflowPool.length > 0 && (selected.length < targetFloor || currentHn < targetHnFloor)) {
    overflowPool.sort((a, b) => {
      const aRepeatPenalty = a.annotation.repeatType === 'saturated_rehash' ? 1 : 0
      const bRepeatPenalty = b.annotation.repeatType === 'saturated_rehash' ? 1 : 0
      if (aRepeatPenalty !== bRepeatPenalty) {
        return aRepeatPenalty - bRepeatPenalty
      }
      const aClusterCount = clusterCounts.get(a.annotation.cluster) || 0
      const bClusterCount = clusterCounts.get(b.annotation.cluster) || 0
      if (aClusterCount !== bClusterCount) {
        return aClusterCount - bClusterCount
      }
      return b.adjustedScore - a.adjustedScore
    })

    const canAdd = (story: Story) => {
      if (selected.length >= effectiveMaxBudget) {
        return false
      }
      const key = `${story.source || 'unknown'}:${story.id || story.title || ''}`
      if (selectedIds.has(key)) {
        return false
      }
      const src = story.source || 'unknown'
      const isSecondary = src !== 'hacker-news'
      if (isSecondary) {
        if (currentSecondary >= maxSecondary) {
          return false
        }
        const limit = options.targetLimits?.[src]
        if (typeof limit === 'number' && (currentCounts[src] || 0) >= limit) {
          return false
        }
      }
      else if (currentHn >= hnLimit) {
        return false
      }
      return true
    }

    const pushItem = (item: AnnotatedCandidate) => {
      const { story, annotation } = item
      const key = `${story.source || 'unknown'}:${story.id || story.title || ''}`
      selectedIds.add(key)
      selected.push(story)
      clusterCounts.set(annotation.cluster, (clusterCounts.get(annotation.cluster) || 0) + 1)
      const src = story.source || 'unknown'
      currentCounts[src] = (currentCounts[src] || 0) + 1
      if (src === 'hacker-news') {
        currentHn += 1
      }
      else {
        currentSecondary += 1
      }
    }

    if (currentHn < targetHnFloor) {
      for (const item of overflowPool) {
        if (currentHn >= targetHnFloor) {
          break
        }
        if (item.story.source === 'hacker-news' && canAdd(item.story)) {
          pushItem(item)
        }
      }
    }

    if (selected.length < targetFloor) {
      for (const item of overflowPool) {
        if (selected.length >= targetFloor) {
          break
        }
        if (canAdd(item.story)) {
          pushItem(item)
        }
      }
    }

    selected.sort((a, b) => (b.decisionScore ?? 0) - (a.decisionScore ?? 0))
  }

  return orderStoriesForShowRhythm(selected)
}

export function isAiCentricStory(story: Story): boolean {
  const title = (story.title || '').toLowerCase()
  return /\b(?:ai|llm|llms|gpt|claude|anthropic|openai|gemini|mistral|kimi|deepseek|openrouter|copilot|agent|agents|agentic|transformer|rag|mcp|tokenizer|inference|fine-tuning|moe)\b/i.test(title)
}

/**
 * 調整節目編排節奏：保留第 1 名最高分故事領銜開場，中間交錯安排 AI 與非 AI 題材避免連續疲勞，
 * 並優先保留一則非 AI／人文或趣味題材作為節目收尾。
 */
export function orderStoriesForShowRhythm(stories: readonly Story[]): Story[] {
  if (stories.length < 4) {
    return [...stories]
  }

  const opener = stories[0]
  const rest = stories.slice(1)
  const nonAiRest = rest.filter(story => !isAiCentricStory(story))
  const aiRest = rest.filter(story => isAiCentricStory(story))

  if (nonAiRest.length === 0 || aiRest.length === 0) {
    return [...stories]
  }

  // Reserve the last non-AI story (preferring community/book/culture or lighter ending note) as closer
  const closer = nonAiRest.pop()!
  const remaining = rest.filter(story => story !== closer)

  const ordered: Story[] = [opener]
  let consecutiveAi = isAiCentricStory(opener) ? 1 : 0

  while (remaining.length > 0) {
    let pickIndex = 0
    if (consecutiveAi >= 2) {
      const nonAiIndex = remaining.findIndex(story => !isAiCentricStory(story))
      if (nonAiIndex !== -1) {
        pickIndex = nonAiIndex
      }
    }
    else if (consecutiveAi === 0 && remaining.length >= 2) {
      // Gently interleave when non-AI stories dominate early so AI topics don't bunch at the end
      const aiCount = remaining.filter(isAiCentricStory).length
      const nonAiCount = remaining.length - aiCount
      if (aiCount > nonAiCount && isAiCentricStory(remaining[0]) === false) {
        const aiIndex = remaining.findIndex(isAiCentricStory)
        if (aiIndex !== -1) {
          pickIndex = aiIndex
        }
      }
    }

    const [picked] = remaining.splice(pickIndex, 1)
    ordered.push(picked)
    consecutiveAi = isAiCentricStory(picked) ? consecutiveAi + 1 : 0
  }

  ordered.push(closer)
  return ordered
}

/**
 * 使用語意 LLM 進行單集事件聚類、跨天疲勞冷卻，以及新鮮度／熱度／討論深度／樂趣綜合評選，
 * 並結合決定性配額防線防止單一事件洗版；回傳挑選結果與執行診斷資訊。
 */
export async function curateStoriesWithSemanticLlmDetailed(
  stories: readonly Story[],
  options: SemanticCurationOptions = {},
): Promise<SemanticCurationResult> {
  if (!stories.length) {
    return {
      stories: [],
      curatedBy: 'fallback',
      llmAnnotatedCount: 0,
      totalCandidatesSent: 0,
    }
  }

  const candidatePool = selectCandidatesForLlm(stories, options.maxCandidatesForLlm ?? 32)
  const recentEpisodes = extractRecentCoveredEpisodes(options.topicArchive, options.displayDate, 4)
  const fallbackAnnotations = buildFallbackSemanticAnnotations(candidatePool, recentEpisodes)
  let llmAnnotations = new Map<number, SemanticStoryAnnotation>()

  if (options.runLlm && options.streamCompletion) {
    try {
      const prompt = buildSemanticCurationPrompt(candidatePool, recentEpisodes, options.displayDate)
      const { text } = await options.runLlm('semantic topic curation', 'standard', (config, model) =>
        options.streamCompletion!({
          config,
          model,
          system: SEMANTIC_CURATION_SYSTEM_PROMPT,
          prompt,
          maxOutputTokens: 8192,
          timeoutMs: options.llmTimeoutMs ?? 45_000,
        }))

      llmAnnotations = parseSemanticCurationResponse(text, candidatePool.length)
      console.info('[Semantic Curation] LLM classified candidates', {
        totalCandidates: candidatePool.length,
        annotatedCount: llmAnnotations.size,
        recentEpisodesCount: recentEpisodes.length,
      })
    }
    catch (error) {
      console.warn('[Semantic Curation] LLM call failed, falling back to deterministic topic diversity:', error instanceof Error ? error.message : error)
    }
  }

  const curatedBy: 'llm' | 'fallback' = llmAnnotations.size > 0 ? 'llm' : 'fallback'
  const merged = new Map<number, SemanticStoryAnnotation>()
  for (let idx = 0; idx < candidatePool.length; idx++) {
    const llmItem = llmAnnotations.get(idx)
    const fallbackItem = fallbackAnnotations.get(idx)!
    if (!llmItem) {
      merged.set(idx, fallbackItem)
      continue
    }
    const repeatType = (llmItem.repeatType === 'fresh' && fallbackItem.repeatType === 'saturated_rehash' && llmItem.novelty < 0.7)
      ? 'saturated_rehash'
      : llmItem.repeatType
    merged.set(idx, {
      ...llmItem,
      repeatType,
    })
  }

  const curated = applySemanticTopicDiversity(candidatePool, merged, options)
  console.info('[Semantic Curation] Final selection summary', {
    curatedBy,
    llmAnnotatedCount: llmAnnotations.size,
    inputCandidates: candidatePool.length,
    outputStories: curated.length,
    topTitle: curated[0]?.title,
    topScore: curated[0]?.decisionScore,
  })
  return {
    stories: curated,
    curatedBy,
    llmAnnotatedCount: llmAnnotations.size,
    totalCandidatesSent: candidatePool.length,
  }
}

export async function curateStoriesWithSemanticLlm(
  stories: readonly Story[],
  options: SemanticCurationOptions = {},
): Promise<Story[]> {
  const result = await curateStoriesWithSemanticLlmDetailed(stories, options)
  return result.stories
}
