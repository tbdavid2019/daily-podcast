import type { PodcastSpeakerId } from '@/lib/cast-registry'

export type { PodcastSpeakerId }

export interface WorkflowParams {
  today?: string
  force?: boolean
  variant?: string // Default: 'hacker-news'
  phase?: 'script' | 'audio' // Default: 'script'
  type?: string // Alias for variant, for user convenience (e.g. 'main')
  audioKey?: string
  audioRootInstanceId?: string
  audioPartIndex?: number
  audioStartBatchIndex?: number
}

export interface PodcastDialogueLine {
  speaker: PodcastSpeakerId
  text: string
}

export interface PodcastScriptResponse {
  title?: string
  intro?: string
  dialogue: PodcastDialogueLine[]
  dialogueTimings?: [number, number][]
  audioDurationSec?: number
  llmProvider?: string
  llmModel?: string
}

export interface Story {
  id?: string
  title?: string
  url?: string
  content?: string
  summary?: string
  source?: 'hacker-news' | 'github-trending' | 'product-hunt' | 'dev-to' | 'reddit'
  sourceUrl?: string
  score?: number
  comments?: number
  time?: number
  description?: string
  votes?: number
  stars?: number
  upvotes?: number
  subreddit?: string
  hackerNewsUrl?: string
  decisionScore?: number
}

export interface GeneratedScriptData {
  title?: string
  dialogue: PodcastDialogueLine[]
  dialogueTimings?: [number, number][]
  audioDurationSec?: number
  blogContent: string
  introContent: string
  stories: Story[]
  storySummaries: string[]
  displayDate: string
  generatedAt?: number
  audio?: string
}
