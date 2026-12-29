export interface EpisodeVideoShort {
  num: number
  rank: number
  title: string
  subtitle: string
  kw: string
  kw2: string
  socialHook?: string
  videoKey: string
  coverKey?: string
  durationSec?: number
  sizeBytes?: number
  width?: number
  height?: number
  speed?: number
  startSec?: number
  endSec?: number
}

export interface EpisodeVideoFull {
  title: string
  videoKey: string
  coverKey?: string
  durationSec?: number
  sizeBytes?: number
  width?: number
  height?: number
  speed?: number
}

export interface EpisodeVideoManifest {
  version: number
  date: string
  variant: string
  episodeTitle?: string
  generatedAt?: string
  planner?: string
  topN?: number
  shorts: EpisodeVideoShort[]
  full?: EpisodeVideoFull
}

interface VideosEnv {
  HACKER_NEWS_R2?: R2Bucket
}

const CALENDAR_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const VARIANT_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/
const VIDEO_OBJECT_KEY_PATTERN = /^videos\/\d{4}\/\d{2}\/\d{2}\/[a-z0-9][a-z0-9-]{0,63}\/(?:manifest\.json|[a-z0-9][\w-]*\.(?:mp4|jpg))$/i

export function normalizeVideoVariant(variant = 'hacker-news'): string {
  const trimmed = variant.trim()
  if (!trimmed || trimmed === 'main') {
    return 'hacker-news'
  }
  return trimmed
}

export function isAllowedVideoObjectKey(key: unknown): key is string {
  if (typeof key !== 'string') {
    return false
  }
  if (key.includes('..') || key.includes('\\')) {
    return false
  }
  return VIDEO_OBJECT_KEY_PATTERN.test(key)
}

export function getEpisodeVideosManifestKey(date: string, variant = 'hacker-news'): string | null {
  if (!CALENDAR_DATE_PATTERN.test(date)) {
    return null
  }
  const normalizedVariant = normalizeVideoVariant(variant)
  if (!VARIANT_PATTERN.test(normalizedVariant)) {
    return null
  }
  const [yyyy, mm, dd] = date.split('-')
  return `videos/${yyyy}/${mm}/${dd}/${normalizedVariant}/manifest.json`
}

export function resolveVideoAssetUrl(staticHost: string | undefined, objectKey: string): string | null {
  if (!isAllowedVideoObjectKey(objectKey)) {
    return null
  }
  const cleanHost = (staticHost || '').trim().replace(/\/+$/, '')
  return cleanHost ? `${cleanHost}/${objectKey}` : `/static/${objectKey}`
}

export function formatVideoDuration(seconds?: number): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) {
    return ''
  }
  const rounded = Math.round(seconds)
  const mins = Math.floor(rounded / 60)
  const secs = rounded % 60
  return `${mins}:${String(secs).padStart(2, '0')}`
}

export function parseEpisodeVideoManifest(raw: unknown): EpisodeVideoManifest | null {
  if (!raw || typeof raw !== 'object') {
    return null
  }
  const data = raw as Record<string, unknown>
  if (typeof data.date !== 'string' || !CALENDAR_DATE_PATTERN.test(data.date)) {
    return null
  }
  if (!Array.isArray(data.shorts)) {
    return null
  }

  const shorts: EpisodeVideoShort[] = []
  for (const item of data.shorts) {
    if (!item || typeof item !== 'object') {
      continue
    }
    const row = item as Record<string, unknown>
    if (!isAllowedVideoObjectKey(row.videoKey) || !row.videoKey.toLowerCase().endsWith('.mp4')) {
      continue
    }
    const title = typeof row.title === 'string' ? row.title.trim() : ''
    if (!title) {
      continue
    }
    const coverKey = isAllowedVideoObjectKey(row.coverKey) ? row.coverKey : undefined
    shorts.push({
      num: typeof row.num === 'number' && Number.isFinite(row.num) ? row.num : shorts.length + 1,
      rank: typeof row.rank === 'number' && Number.isFinite(row.rank) ? row.rank : shorts.length + 1,
      title,
      subtitle: typeof row.subtitle === 'string' ? row.subtitle.trim() : '',
      kw: typeof row.kw === 'string' ? row.kw.trim() : '',
      kw2: typeof row.kw2 === 'string' ? row.kw2.trim() : '',
      ...(typeof row.socialHook === 'string' && row.socialHook.trim() ? { socialHook: row.socialHook.trim() } : {}),
      videoKey: row.videoKey,
      ...(coverKey ? { coverKey } : {}),
      ...(typeof row.durationSec === 'number' && Number.isFinite(row.durationSec) ? { durationSec: row.durationSec } : {}),
      ...(typeof row.sizeBytes === 'number' && Number.isFinite(row.sizeBytes) ? { sizeBytes: row.sizeBytes } : {}),
      ...(typeof row.width === 'number' && Number.isFinite(row.width) ? { width: row.width } : {}),
      ...(typeof row.height === 'number' && Number.isFinite(row.height) ? { height: row.height } : {}),
      ...(typeof row.speed === 'number' && Number.isFinite(row.speed) ? { speed: row.speed } : {}),
      ...(typeof row.startSec === 'number' && Number.isFinite(row.startSec) ? { startSec: row.startSec } : {}),
      ...(typeof row.endSec === 'number' && Number.isFinite(row.endSec) ? { endSec: row.endSec } : {}),
    })
  }

  let full: EpisodeVideoFull | undefined
  if (data.full && typeof data.full === 'object') {
    const fullRow = data.full as Record<string, unknown>
    if (isAllowedVideoObjectKey(fullRow.videoKey) && fullRow.videoKey.toLowerCase().endsWith('.mp4')) {
      const fullCover = isAllowedVideoObjectKey(fullRow.coverKey) ? fullRow.coverKey : undefined
      full = {
        title: typeof fullRow.title === 'string' && fullRow.title.trim() ? fullRow.title.trim() : titleFallback(data.date),
        videoKey: fullRow.videoKey,
        ...(fullCover ? { coverKey: fullCover } : {}),
        ...(typeof fullRow.durationSec === 'number' && Number.isFinite(fullRow.durationSec) ? { durationSec: fullRow.durationSec } : {}),
        ...(typeof fullRow.sizeBytes === 'number' && Number.isFinite(fullRow.sizeBytes) ? { sizeBytes: fullRow.sizeBytes } : {}),
        ...(typeof fullRow.width === 'number' && Number.isFinite(fullRow.width) ? { width: fullRow.width } : {}),
        ...(typeof fullRow.height === 'number' && Number.isFinite(fullRow.height) ? { height: fullRow.height } : {}),
        ...(typeof fullRow.speed === 'number' && Number.isFinite(fullRow.speed) ? { speed: fullRow.speed } : {}),
      }
    }
  }

  if (shorts.length === 0 && !full) {
    return null
  }

  return {
    version: typeof data.version === 'number' ? data.version : 1,
    date: data.date,
    variant: normalizeVideoVariant(typeof data.variant === 'string' ? data.variant : 'hacker-news'),
    ...(typeof data.episodeTitle === 'string' && data.episodeTitle.trim() ? { episodeTitle: data.episodeTitle.trim() } : {}),
    ...(typeof data.generatedAt === 'string' ? { generatedAt: data.generatedAt } : {}),
    ...(typeof data.planner === 'string' ? { planner: data.planner } : {}),
    ...(typeof data.topN === 'number' ? { topN: data.topN } : {}),
    shorts: shorts.sort((a, b) => a.rank - b.rank),
    ...(full ? { full } : {}),
  }
}

function titleFallback(date: string): string {
  return `${date} 完整節目`
}

export async function getEpisodeVideosByDate(
  env: VideosEnv,
  date: string,
  variant = 'hacker-news',
): Promise<EpisodeVideoManifest | null> {
  if (!env.HACKER_NEWS_R2) {
    return null
  }
  const manifestKey = getEpisodeVideosManifestKey(date, variant)
  if (!manifestKey) {
    return null
  }

  try {
    const object = await env.HACKER_NEWS_R2.get(manifestKey)
    if (!object) {
      return null
    }
    const parsed = await object.json()
    return parseEpisodeVideoManifest(parsed)
  }
  catch (error) {
    console.warn('Failed to load episode video manifest from R2', { manifestKey, error })
    return null
  }
}
