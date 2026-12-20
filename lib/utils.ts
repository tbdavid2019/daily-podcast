import type { ClassValue } from 'clsx'
import { clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'
import { formatSpeakerDisplayName } from '@/lib/cast-registry'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

const ONE_DAY = 24 * 60 * 60 * 1000

export function getArticleTimestamp(articleDate: string, fallback?: number) {
  if (typeof fallback === 'number' && Number.isFinite(fallback)) {
    return fallback
  }

  const parsed = Date.parse(`${articleDate}T00:00:00+08:00`)
  return Number.isNaN(parsed) ? Date.now() : parsed
}

export function getPastDays(days: number, timezoneOffset: number = 8) {
  return Array.from({ length: days }, (_, index) => {
    const now = new Date()
    // 計算指定時區的時間
    const localTime = new Date(now.getTime() + timezoneOffset * 60 * 60 * 1000)
    // 從當地時間減去天數
    const targetTime = new Date(localTime.getTime() - index * ONE_DAY)
    return targetTime.toISOString().split('T')[0]
  })
}
// Helper to map new script data to Article interface
export function mapScriptToArticle(data: any, runEnv: string, variant: string = 'hacker-news'): any {
  if (!data)
    return null

  // Construct audio path based on new workflow convention
  // Path: {yyyy}/{mm}/{dd}/{env}/{variant}-{date}.mp3
  // Note: The audio workflow uploads to: `${displayDate.replaceAll('-', '/')}/${runEnv}/${variant}-${displayDate}.mp3`
  const safeDisplayDate = typeof data.displayDate === 'string' ? data.displayDate : ''
  const audioPath = data.audio || (safeDisplayDate ? `${safeDisplayDate.replace(/-/g, '/')}/${runEnv}/${variant}-${safeDisplayDate}.mp3` : '')

  // Format dialogue and normalize speakers based on variant
  const isEnglish = variant === 'en'
  const normalizedDialogue: { speaker: string, text: string }[] | undefined = Array.isArray(data.dialogue)
    ? data.dialogue.map((line: { speaker?: string, text?: string }) => ({
        speaker: typeof line.speaker === 'string'
          ? formatSpeakerDisplayName(line.speaker, isEnglish)
          : '',
        text: typeof line.text === 'string' ? line.text : '',
      }))
    : undefined

  const podcastContent = normalizedDialogue
    ? normalizedDialogue.map(line => `${line.speaker}: ${line.text}`).join('\n\n')
    : data.dialogue

  // Use the generated title if available (new format), otherwise fallback to constructed title
  let finalTitle = data.title

  if (!finalTitle) {
    const storyTitles = (data.stories || [])
      .slice(0, 3)
      .map((s: any) => s.title)
      .join(' | ')

    finalTitle = storyTitles
      ? `[備用標題] ${data.displayDate} | ${storyTitles}`
      : `[備用標題] ${data.displayDate}`
  }

  return {
    title: finalTitle,
    date: data.displayDate,
    updatedAt: getArticleTimestamp(data.displayDate, data.generatedAt),
    introContent: data.introContent,
    blogContent: data.blogContent,
    podcastContent,
    stories: data.stories || [],
    audio: audioPath,
    variant,
    dialogue: normalizedDialogue,
    ...(Array.isArray(data.dialogueTimings) ? { dialogueTimings: data.dialogueTimings } : {}),
    ...(typeof data.audioDurationSec === 'number' ? { audioDurationSec: data.audioDurationSec } : {}),
  }
}
