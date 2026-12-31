import type { WorkflowEvent, WorkflowStep } from 'cloudflare:workers'
import type { GeneratedScriptData, PodcastSpeakerId, WorkflowParams } from './types'
import { WorkflowEntrypoint } from 'cloudflare:workers'
import { formatSpeakerDisplayName } from '@/lib/cast-registry'
import { getArticleTimestamp } from '@/lib/utils'
import {
  buildAudioContinuationInstanceId,
  createIdempotentWorkflowInstance,
  getCalendarDate,
  parseTimezoneOffset,
} from '@/worker/workflow-security'
import {
  buildDialogueTimings,
  computeWavSegmentDurationMs,
  createPcmWavHeader,
  planAudioMultipartUpload,
  uploadAudioMultipartPart,
  WAV_HEADER_BYTES,
} from './audio-multipart'
import {
  AUDIO_BATCH_SIZE,
  AUDIO_BATCH_STEP_CONFIG,
  buildAudioBatchKey,
  buildAudioMultipartStateKey,
  buildAudioSegmentKey,
  buildEpisodeCatalogKey,
  buildRssCacheKey,
  IO_STEP_CONFIG,
  isAudioCheckpointForInstance,
  MAX_BATCHES_PER_AUDIO_INSTANCE,
  MAX_TTS_SEGMENT_CHARS,
  parseAudioBatchDurations,
  parseEpisodeCatalogIndex,
  planAudioBatchRange,
  splitDialogueText,
  toCatalogStories,
  upsertEpisodeCatalogEntry,
} from './efficiency'
import synthesize, { resolveTtsProvider } from './tts'

interface Env extends CloudflareEnv {
  WORKER_ENV?: string
  HACKER_NEWS_KV: KVNamespace
  HACKER_NEWS_R2: R2Bucket
  HACKER_NEWS_AUDIO_WORKFLOW?: Workflow<WorkflowParams>
  // TTS & Audio config
  TTS_PROVIDER?: string
  TTS_API_URL?: string
  TTS_API_ID?: string
  TTS_API_KEY?: string
  TTS_API_SECRET?: string
  TTS_MODEL?: string
  MAN_VOICE_ID?: string
  WOMAN_VOICE_ID?: string
  AUDIO_SPEED?: string
  // 新增時區設定
  TIMEZONE_OFFSET?: string
  TIMEZONE_NAME?: string
  // Gemini TTS
  GEMINI_TTS_API_KEY?: string
  GEMINI_TTS_API_SECRET?: string
  GEMINI_TTS_BASE_URL?: string
  GEMINI_TTS_MODEL?: string
  GEMINI_TTS_FALLBACK_API_KEY?: string
  GEMINI_TTS_FALLBACK_API_SECRET?: string
  GEMINI_TTS_FALLBACK_BASE_URL?: string
  // Optional GitHub Actions dispatch for automated video rendering
  GITHUB_DISPATCH_TOKEN?: string
  GITHUB_DISPATCH_REPO?: string
}

const TTS_RATE_LIMIT_DELAY_MS = 400

interface AudioMultipartCheckpoint {
  version: 1
  podcastKey: string
  uploadId: string
}

function parseAudioMultipartCheckpoint(value: unknown, podcastKey: string): AudioMultipartCheckpoint | null {
  if (!value || typeof value !== 'object')
    return null

  const checkpoint = value as Partial<AudioMultipartCheckpoint>
  if (
    checkpoint.version !== 1
    || checkpoint.podcastKey !== podcastKey
    || typeof checkpoint.uploadId !== 'string'
    || !checkpoint.uploadId
  ) {
    return null
  }
  return checkpoint as AudioMultipartCheckpoint
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/**
 * Combines multiple audio buffers into one.
 * Handles WAV format specifically by stripping headers and concatenating PCM data.
 * For other formats (like MP3), it performs simple concatenation.
 */
function combineAudioBuffers(buffers: Uint8Array[], isWav: boolean): Uint8Array {
  if (buffers.length === 0)
    return new Uint8Array(0)

  if (isWav) {
    // WAV concatenation: Strip 44-byte header from each and assemble PCM directly into one buffer.
    let totalPcmLength = 0
    for (const buffer of buffers) {
      if (buffer.byteLength > WAV_HEADER_BYTES) {
        totalPcmLength += buffer.byteLength - WAV_HEADER_BYTES
      }
    }

    const header = createPcmWavHeader(totalPcmLength)
    const combined = new Uint8Array(WAV_HEADER_BYTES + totalPcmLength)
    combined.set(header, 0)

    let offset = WAV_HEADER_BYTES
    for (const buffer of buffers) {
      if (buffer.byteLength > WAV_HEADER_BYTES) {
        const pcmPart = buffer.subarray(WAV_HEADER_BYTES)
        combined.set(pcmPart, offset)
        offset += pcmPart.byteLength
      }
    }

    return combined
  }
  else {
    // Simple concatenation for MP3
    const totalLength = buffers.reduce((total, buffer) => total + buffer.byteLength, 0)
    const combined = new Uint8Array(totalLength)
    let offset = 0
    for (const buffer of buffers) {
      combined.set(buffer, offset)
      offset += buffer.byteLength
    }
    return combined
  }
}

export class PodcastAudioWorkflow extends WorkflowEntrypoint<Env, WorkflowParams> {
  async run(event: WorkflowEvent<WorkflowParams>, step: WorkflowStep) {
    console.info('trigged event: PodcastAudioWorkflow', event)

    const runEnv = this.env.WORKER_ENV || 'production'
    const params = event.payload || {}

    // Handle variant/type mapping
    let variant = params.variant || params.type || 'hacker-news'
    if (variant === 'main')
      variant = 'hacker-news'

    const isEnglish = variant === 'en'

    // Check if using Gemini TTS (which outputs WAV); default resolves to Gemini when unset
    const isGeminiTTS = resolveTtsProvider(this.env.TTS_PROVIDER) === 'gemini'

    // 時區處理邏輯
    const now = new Date(event.timestamp.getTime())
    const timezoneOffset = parseTimezoneOffset(this.env.TIMEZONE_OFFSET)
    const localToday = getCalendarDate(now, timezoneOffset)

    const userSpecifiedDate = params.today
    const displayDate = userSpecifiedDate || localToday

    const scriptKey = `script:${runEnv}:${variant}:${displayDate}`
    const rssCacheKey = buildRssCacheKey(runEnv, variant)

    // 1. Load Script from KV
    const scriptData = await step.do('load script from kv', IO_STEP_CONFIG, async () => {
      const data = await this.env.HACKER_NEWS_KV.get(scriptKey)
      if (!data) {
        throw new Error(`Script not found in KV: ${scriptKey}`)
      }
      return JSON.parse(data) as GeneratedScriptData
    })

    const dialogue = scriptData.dialogue
    if (!dialogue || dialogue.length === 0) {
      console.warn('Dialogue is empty, aborting audio generation')
      return
    }

    // Output R2 Key: If forced rerun, append deterministic workflow event timestamp for CDN edge cache busting
    const rootInstanceId = params.audioRootInstanceId?.trim() || event.instanceId
    const partIndex = Number.isInteger(params.audioPartIndex) && (params.audioPartIndex as number) >= 0
      ? (params.audioPartIndex as number)
      : 0
    const isForced = Boolean(params.force)
    const basePodcastKey = `${displayDate.replaceAll('-', '/')}/${runEnv}/${variant}-${displayDate}.mp3`
    const podcastKey = params.audioKey || (isForced
      ? `${displayDate.replaceAll('-', '/')}/${runEnv}/${variant}-${displayDate}-${scriptData.generatedAt || event.timestamp.getTime()}.mp3`
      : basePodcastKey)

    console.info('Audio Generation Config:', {
      variant,
      displayDate,
      scriptKey,
      podcastKey,
      rootInstanceId,
      partIndex,
      isGeminiTTS,
      isForced,
    })

    console.info(`Loaded script with ${dialogue.length} lines`)

    // 2. Flatten and chunk all dialogue (keeping original dialogueIndex for exact timing reconstruction)
    const allSegments: { text: string, speaker: PodcastSpeakerId, dialogueIndex: number }[] = []
    for (const [dialogueIndex, line] of dialogue.entries()) {
      const text = line.text.trim()
      if (!text)
        continue
      const chunks = splitDialogueText(text, isEnglish ? 1000 : MAX_TTS_SEGMENT_CHARS)
      for (const chunk of chunks) {
        allSegments.push({ text: chunk, speaker: line.speaker, dialogueIndex })
      }
    }

    if (allSegments.length === 0) {
      console.warn('No synthesizable audio segments, aborting audio generation')
      return
    }

    // 3. Process in bounded batches per Workflow instance so external TTS fetches stay well
    // below the Cloudflare Workers Free Plan 50-subrequest limit across long scripts.
    const canChainContinuation = Boolean(this.env.HACKER_NEWS_AUDIO_WORKFLOW)
    const batchRange = planAudioBatchRange(
      allSegments.length,
      params.audioStartBatchIndex ?? 0,
      AUDIO_BATCH_SIZE,
      canChainContinuation ? MAX_BATCHES_PER_AUDIO_INSTANCE : Number.MAX_SAFE_INTEGER,
    )
    const allBatchPlans = Array.from({ length: batchRange.totalBatches }, (_, batchIndex) => {
      const start = batchIndex * AUDIO_BATCH_SIZE
      const batchSegments = allSegments.slice(start, start + AUDIO_BATCH_SIZE)
      const batchKeyInput = {
        displayDate,
        runEnv,
        variant,
        instanceId: rootInstanceId,
        batchIndex,
      }
      return {
        batchIndex,
        batchSegments,
        deterministicBatchKey: buildAudioBatchKey(batchKeyInput),
        segmentKeys: batchSegments.map((_, index) =>
          buildAudioSegmentKey({ ...batchKeyInput, segmentIndex: index }),
        ),
      }
    })
    const batchKeys = allBatchPlans.map(plan => plan.deterministicBatchKey)
    const segmentCheckpointKeys = allBatchPlans.flatMap(plan => plan.segmentKeys)
    const currentPartDurationsByBatch = new Map<number, number[] | null>()
    const trippedGeminiConfigIds = new Set<string>()

    for (let batchIndex = batchRange.startBatchIndex; batchIndex < batchRange.endBatchIndex; batchIndex += 1) {
      const { batchSegments, deterministicBatchKey, segmentKeys } = allBatchPlans[batchIndex]

      if (batchIndex > batchRange.startBatchIndex) {
        await step.sleep(`pause before audio batch ${batchIndex + 1}`, '1 second')
      }

      const batchResult = await step.do(`create audio batch ${batchIndex + 1}`, AUDIO_BATCH_STEP_CONFIG, async () => {
        const existingBatch = await this.env.HACKER_NEWS_R2.head(deterministicBatchKey)
        if (existingBatch) {
          return {
            key: deterministicBatchKey,
            segmentDurationsMs: parseAudioBatchDurations(
              existingBatch.customMetadata?.segmentDurationsMs,
              batchSegments.length,
            ),
          }
        }

        const segmentBuffers: Uint8Array[] = []
        const segmentDurationsMs: number[] | null = isGeminiTTS ? [] : null

        for (const [index, segment] of batchSegments.entries()) {
          const segmentKey = segmentKeys[index]
          const checkpoint = await this.env.HACKER_NEWS_R2.get(segmentKey)
          if (checkpoint) {
            const buffer = new Uint8Array(await checkpoint.arrayBuffer())
            segmentBuffers.push(buffer)
            if (segmentDurationsMs) {
              segmentDurationsMs.push(computeWavSegmentDurationMs(buffer.byteLength))
            }
            continue
          }

          const audio = await synthesize(segment.text, segment.speaker, this.env, {
            isEnglish,
            trippedConfigIds: trippedGeminiConfigIds,
          })
          const typedBuffer = new Uint8Array(await audio.arrayBuffer())
          if (!typedBuffer.byteLength) {
            throw new Error('podcast audio size is 0')
          }

          await this.env.HACKER_NEWS_R2.put(segmentKey, typedBuffer)
          segmentBuffers.push(typedBuffer)
          if (segmentDurationsMs) {
            segmentDurationsMs.push(computeWavSegmentDurationMs(typedBuffer.byteLength))
          }

          // Rate limit between segments
          if (index < batchSegments.length - 1) {
            await sleep(TTS_RATE_LIMIT_DELAY_MS)
          }
        }

        // Combine batch
        const combined = combineAudioBuffers(segmentBuffers, isGeminiTTS)

        await this.env.HACKER_NEWS_R2.put(
          deterministicBatchKey,
          combined,
          segmentDurationsMs
            ? { customMetadata: { segmentDurationsMs: JSON.stringify(segmentDurationsMs) } }
            : undefined,
        )
        return {
          key: deterministicBatchKey,
          segmentDurationsMs,
        }
      })

      currentPartDurationsByBatch.set(batchIndex, batchResult.segmentDurationsMs)
    }

    if (batchRange.hasMoreBatches && this.env.HACKER_NEWS_AUDIO_WORKFLOW) {
      const audioWorkflow = this.env.HACKER_NEWS_AUDIO_WORKFLOW
      const nextPartIndex = partIndex + 1
      const nextInstanceId = await step.do(`trigger audio continuation part ${nextPartIndex}`, IO_STEP_CONFIG, async () => {
        const continuationId = await buildAudioContinuationInstanceId(rootInstanceId, nextPartIndex)
        const { instance, duplicateDetected } = await createIdempotentWorkflowInstance(audioWorkflow, {
          id: continuationId,
          params: {
            today: displayDate,
            variant,
            phase: 'audio',
            force: isForced,
            audioKey: podcastKey,
            audioRootInstanceId: rootInstanceId,
            audioPartIndex: nextPartIndex,
            audioStartBatchIndex: batchRange.endBatchIndex,
          },
        })
        console.info('Triggered audio continuation workflow', {
          rootInstanceId,
          nextPartIndex,
          nextStartBatchIndex: batchRange.endBatchIndex,
          totalBatches: batchRange.totalBatches,
          continuationInstanceId: instance.id,
          duplicateDetected,
        })
        return instance.id
      })

      return {
        continuedInstanceId: nextInstanceId,
        podcastKey,
        completedBatches: batchRange.endBatchIndex,
        totalBatches: batchRange.totalBatches,
      }
    }

    let priorDurationsByBatch: Record<number, number[] | null> = {}
    if (isGeminiTTS && batchRange.startBatchIndex > 0) {
      priorDurationsByBatch = await step.do('load prior audio batch metadata', IO_STEP_CONFIG, async () => {
        const collected: Record<number, number[] | null> = {}
        for (let priorIndex = 0; priorIndex < batchRange.startBatchIndex; priorIndex += 1) {
          const plan = allBatchPlans[priorIndex]
          const existingBatch = await this.env.HACKER_NEWS_R2.head(plan.deterministicBatchKey)
          if (!existingBatch) {
            throw new Error(`Missing prior audio batch file: ${plan.deterministicBatchKey}`)
          }
          collected[priorIndex] = parseAudioBatchDurations(
            existingBatch.customMetadata?.segmentDurationsMs,
            plan.batchSegments.length,
          )
        }
        return collected
      })
    }

    const allSegmentDurationsMs: number[] = []
    let hasAllSegmentDurations = isGeminiTTS
    if (hasAllSegmentDurations) {
      for (let batchIndex = 0; batchIndex < batchRange.totalBatches; batchIndex += 1) {
        const durations = batchIndex < batchRange.startBatchIndex
          ? priorDurationsByBatch[batchIndex]
          : currentPartDurationsByBatch.get(batchIndex)
        if (durations) {
          allSegmentDurationsMs.push(...durations)
        }
        else {
          hasAllSegmentDurations = false
          break
        }
      }
    }

    const timingSummary = hasAllSegmentDurations
      ? buildDialogueTimings(
          dialogue.length,
          allSegments.map(segment => segment.dialogueIndex),
          allSegmentDurationsMs,
        )
      : null

    // 4. Merge all batches with bounded-memory R2 multipart streams.
    const completedAudioLength = await step.do('check final audio checkpoint', IO_STEP_CONFIG, async () => {
      const existingAudio = await this.env.HACKER_NEWS_R2.head(podcastKey)
      if (isAudioCheckpointForInstance(existingAudio, rootInstanceId)) {
        return existingAudio?.size || 0
      }
      return null
    })

    const multipartStateKey = buildAudioMultipartStateKey({
      displayDate,
      runEnv,
      variant,
      instanceId: rootInstanceId,
      batchIndex: 0,
    })
    let totalLength = completedAudioLength ?? 0

    if (completedAudioLength === null) {
      const multipartPlan = await step.do('plan audio multipart upload', IO_STEP_CONFIG, async () => {
        const batches: Array<{ key: string, size: number }> = []
        for (const key of batchKeys) {
          const object = await this.env.HACKER_NEWS_R2.head(key)
          if (!object)
            throw new Error(`Missing batch file: ${key}`)
          batches.push({ key, size: object.size })
        }
        return planAudioMultipartUpload(batches, isGeminiTTS)
      })

      const uploadId = await step.do('create audio multipart upload', IO_STEP_CONFIG, async () => {
        const storedCheckpoint = await this.env.HACKER_NEWS_R2.get(multipartStateKey)
        if (storedCheckpoint) {
          const checkpoint = parseAudioMultipartCheckpoint(await storedCheckpoint.json(), podcastKey)
          if (!checkpoint) {
            throw new Error(`Invalid audio multipart checkpoint: ${multipartStateKey}`)
          }
          return checkpoint.uploadId
        }

        const multipart = await this.env.HACKER_NEWS_R2.createMultipartUpload(podcastKey, {
          httpMetadata: {
            contentType: isGeminiTTS ? 'audio/wav' : 'audio/mpeg',
            cacheControl: 'public, max-age=31536000, immutable',
          },
          customMetadata: { workflowInstanceId: rootInstanceId },
        })
        const checkpoint: AudioMultipartCheckpoint = {
          version: 1,
          podcastKey,
          uploadId: multipart.uploadId,
        }
        await this.env.HACKER_NEWS_R2.put(multipartStateKey, JSON.stringify(checkpoint))
        return multipart.uploadId
      })

      const uploadedParts: R2UploadedPart[] = []
      const wavHeader = isGeminiTTS
        ? createPcmWavHeader(multipartPlan.pcmLength)
        : new Uint8Array(0)

      try {
        for (const part of multipartPlan.parts) {
          const uploadedPart = await step.do(
            `upload audio multipart part ${part.partNumber}`,
            AUDIO_BATCH_STEP_CONFIG,
            async () => {
              const multipart = this.env.HACKER_NEWS_R2.resumeMultipartUpload(podcastKey, uploadId)
              return uploadAudioMultipartPart(
                this.env.HACKER_NEWS_R2,
                multipart,
                part,
                wavHeader,
              )
            },
          )
          uploadedParts.push(uploadedPart)
        }

        totalLength = await step.do('complete audio multipart upload', AUDIO_BATCH_STEP_CONFIG, async () => {
          const existingAudio = await this.env.HACKER_NEWS_R2.head(podcastKey)
          if (isAudioCheckpointForInstance(existingAudio, rootInstanceId)) {
            return existingAudio?.size || 0
          }

          const multipart = this.env.HACKER_NEWS_R2.resumeMultipartUpload(podcastKey, uploadId)
          const completed = await multipart.complete(uploadedParts)
          if (completed.size !== multipartPlan.totalLength) {
            throw new Error(`Completed audio size mismatch: expected ${multipartPlan.totalLength}, received ${completed.size}`)
          }
          return completed.size
        })
      }
      catch (error) {
        try {
          await step.do('abort failed audio multipart upload', IO_STEP_CONFIG, async () => {
            const existingAudio = await this.env.HACKER_NEWS_R2.head(podcastKey)
            if (!isAudioCheckpointForInstance(existingAudio, rootInstanceId)) {
              const multipart = this.env.HACKER_NEWS_R2.resumeMultipartUpload(podcastKey, uploadId)
              await multipart.abort()
            }
            await this.env.HACKER_NEWS_R2.delete(multipartStateKey)
          })
        }
        catch (abortError) {
          console.warn('Failed to abort audio multipart upload', { abortError })
        }
        throw error
      }
    }

    // Publish metadata & RSS cache invalidation in a durable step so partial failures
    // never leave a newly synthesized episode unpublished.
    await step.do('publish final audio metadata', IO_STEP_CONFIG, async () => {
      const shouldUpdateScript = scriptData.audio !== podcastKey
        || Boolean(timingSummary && (
          !scriptData.dialogueTimings
          || scriptData.audioDurationSec !== timingSummary.audioDurationSec
        ))

      if (shouldUpdateScript) {
        scriptData.audio = podcastKey
        if (timingSummary) {
          scriptData.dialogueTimings = timingSummary.dialogueTimings
          scriptData.audioDurationSec = timingSummary.audioDurationSec
        }
        await this.env.HACKER_NEWS_KV.put(scriptKey, JSON.stringify(scriptData))
      }

      if (podcastKey !== basePodcastKey) {
        const freshAudio = await this.env.HACKER_NEWS_R2.get(podcastKey)
        if (freshAudio) {
          const freshContentType = freshAudio.httpMetadata?.contentType || (isGeminiTTS ? 'audio/wav' : 'audio/mpeg')
          await this.env.HACKER_NEWS_R2.put(basePodcastKey, freshAudio.body, {
            httpMetadata: {
              contentType: freshContentType,
              cacheControl: 'public, max-age=60',
            },
          })
        }
      }

      await this.env.HACKER_NEWS_KV.delete(rssCacheKey)

      try {
        const catalogKey = buildEpisodeCatalogKey(runEnv, variant)
        const existingCatalogRaw = await this.env.HACKER_NEWS_KV.get<unknown>(catalogKey, 'json')
        const existingCatalog = parseEpisodeCatalogIndex(existingCatalogRaw)
        const fallbackStoryTitles = (scriptData.stories || [])
          .slice(0, 3)
          .map(s => s.title)
          .filter(Boolean)
          .join(' | ')
        const resolvedTitle = scriptData.title
          || (fallbackStoryTitles ? `[備用標題] ${displayDate} | ${fallbackStoryTitles}` : `[備用標題] ${displayDate}`)
        const firstLine = dialogue[0]
          ? `${formatSpeakerDisplayName(dialogue[0].speaker, isEnglish)}: ${dialogue[0].text}`
          : ''
        const resolvedIntro = (scriptData.introContent || '').trim() || firstLine
        const resolvedUpdatedAt = getArticleTimestamp(displayDate, scriptData.generatedAt ?? event.timestamp.getTime())
        const nextAudioDurationSec = timingSummary?.audioDurationSec ?? scriptData.audioDurationSec
        const currentEntry = existingCatalog.entries.find(entry => entry.date === displayDate)
        const compactStories = toCatalogStories(scriptData.stories)
        const shouldUpdateCatalog = !currentEntry
          || currentEntry.audio !== podcastKey
          || currentEntry.audioDurationSec !== nextAudioDurationSec
          || currentEntry.title !== resolvedTitle
          || (!currentEntry.stories && Boolean(compactStories))
        if (shouldUpdateCatalog) {
          const nextCatalog = upsertEpisodeCatalogEntry(existingCatalog, {
            date: displayDate,
            title: resolvedTitle,
            introContent: resolvedIntro,
            audio: podcastKey,
            updatedAt: resolvedUpdatedAt,
            variant,
            ...(typeof nextAudioDurationSec === 'number' ? { audioDurationSec: nextAudioDurationSec } : {}),
            ...(compactStories ? { stories: compactStories } : {}),
          })
          await this.env.HACKER_NEWS_KV.put(catalogKey, JSON.stringify(nextCatalog))
        }
      }
      catch (catalogError) {
        // Catalog index update is non-blocking so KV rate limits never block canonical audio/RSS publication.
        console.warn('Failed to update episode catalog index after audio publication', { catalogError })
      }
    })

    try {
      await step.do('cleanup audio checkpoints', IO_STEP_CONFIG, async () => {
        await this.env.HACKER_NEWS_R2.delete([...batchKeys, ...segmentCheckpointKeys, multipartStateKey])
      })
    }
    catch (error) {
      // The final podcast is already published. Cleanup failure must not mark paid work as failed.
      console.warn('Failed to cleanup temporary audio checkpoints', { error })
    }

    const dispatchToken = this.env.GITHUB_DISPATCH_TOKEN?.trim()
    if (dispatchToken) {
      try {
        await step.do('dispatch episode video rendering', IO_STEP_CONFIG, async () => {
          const repo = (this.env.GITHUB_DISPATCH_REPO || 'tbdavid2019/daily-podcast').trim()
          const res = await fetch(`https://api.github.com/repos/${repo}/dispatches`, {
            method: 'POST',
            headers: {
              'Accept': 'application/vnd.github+json',
              'Authorization': `Bearer ${dispatchToken}`,
              'Content-Type': 'application/json',
              'User-Agent': 'daily-podcast-worker/1.0',
              'X-GitHub-Api-Version': '2022-11-28',
            },
            body: JSON.stringify({
              event_type: 'render-episode-videos',
              client_payload: {
                date: displayDate,
                variant,
              },
            }),
          })
          if (!res.ok) {
            console.warn('GitHub video dispatch returned non-OK status', { status: res.status, repo, displayDate, variant })
          }
        })
      }
      catch (dispatchError) {
        // Video rendering dispatch is best-effort and must never fail audio publication.
        console.warn('Failed to dispatch episode video rendering', { dispatchError })
      }
    }

    console.info('Audio generation completed successfully', {
      podcastKey,
      totalBytes: totalLength,
    })

    return { podcastKey, totalLength }
  }
}
