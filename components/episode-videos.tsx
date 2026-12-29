'use client'

import type { EpisodeVideoManifest } from '@/lib/videos'
import { Check, Clock, Copy, Download, Film } from 'lucide-react'
import React, { useState } from 'react'
import { copyTextToClipboard } from '@/lib/playback-share'
import { formatVideoDuration, resolveVideoAssetUrl } from '@/lib/videos'

interface EpisodeVideosProps {
  manifest: EpisodeVideoManifest
  staticHost: string
  isEnglish?: boolean
}

export function EpisodeVideos({ manifest, staticHost, isEnglish = false }: EpisodeVideosProps) {
  const [copiedRank, setCopiedRank] = useState<number | null>(null)

  if (!manifest.shorts.length && !manifest.full) {
    return null
  }

  const handleCopyHook = async (rank: number, text: string) => {
    try {
      await copyTextToClipboard(text)
      setCopiedRank(rank)
      setTimeout(() => {
        setCopiedRank(prev => (prev === rank ? null : prev))
      }, 2200)
    }
    catch {
      // Ignore clipboard permission errors cleanly
    }
  }

  const fullVideoUrl = manifest.full ? resolveVideoAssetUrl(staticHost, manifest.full.videoKey) : null
  const fullCoverUrl = manifest.full?.coverKey ? resolveVideoAssetUrl(staticHost, manifest.full.coverKey) : null

  return (
    <section
      aria-label={isEnglish ? 'Episode Highlight Videos' : '本集焦點短影音'}
      className="w-full px-4 sm:px-6 pt-5 pb-2 border-b border-zinc-200/70 bg-gradient-to-b from-orange-50/40 to-white/30"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3.5">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center justify-center size-7 rounded-lg bg-[#FE5000]/10 text-[#E35205]">
            <Film className="size-4" aria-hidden="true" />
          </span>
          <h3 className="text-sm sm:text-base font-bold text-zinc-900 tracking-tight">
            {isEnglish ? 'Top 3 Highlight Clips' : '今日精選 3 則焦點短影音'}
          </h3>
          <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-orange-100/80 text-[#E35205] border border-orange-200/70">
            {isEnglish ? '1.5× Speed · Subtitled' : '1.5× 語速 · 逐句字幕'}
          </span>
        </div>
        {fullVideoUrl && (
          <a
            href={fullVideoUrl}
            download
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-700 hover:text-pantone-blue transition-colors"
          >
            <Download className="size-3.5" aria-hidden="true" />
            <span>{isEnglish ? 'Full 16:9 Episode' : '下載整集橫式影片'}</span>
          </a>
        )}
      </div>

      {manifest.shorts.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pb-3">
          {manifest.shorts.map((short) => {
            const videoUrl = resolveVideoAssetUrl(staticHost, short.videoKey)
            if (!videoUrl) {
              return null
            }
            const coverUrl = short.coverKey ? resolveVideoAssetUrl(staticHost, short.coverKey) : null
            const durLabel = formatVideoDuration(short.durationSec)
            const isCopied = copiedRank === short.rank

            return (
              <article
                key={`${short.rank}-${short.videoKey}`}
                className="flex flex-col rounded-xl border border-zinc-200/80 bg-white/85 shadow-xs overflow-hidden hover:border-orange-300/80 transition-colors"
              >
                <div className="relative w-full aspect-[9/16] bg-zinc-950 overflow-hidden">
                  <video
                    src={videoUrl}
                    poster={coverUrl || undefined}
                    controls
                    playsInline
                    preload="metadata"
                    className="w-full h-full object-contain"
                  />
                </div>
                <div className="p-3 flex-1 flex flex-col justify-between gap-2.5">
                  <div>
                    <div className="flex items-center justify-between gap-1.5 mb-1">
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold bg-[#14213D] text-[#FFF3E0]">
                        {`#${short.rank}`}
                      </span>
                      {durLabel && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-500">
                          <Clock className="size-3" aria-hidden="true" />
                          {durLabel}
                        </span>
                      )}
                    </div>
                    <h4 className="text-sm font-bold text-zinc-900 leading-snug line-clamp-1" title={short.title}>
                      {short.title}
                    </h4>
                    {short.subtitle && (
                      <p className="text-xs text-zinc-600 mt-0.5 line-clamp-1" title={short.subtitle}>
                        {short.subtitle}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1 border-t border-zinc-100">
                    {short.socialHook
                      ? (
                          <button
                            type="button"
                            onClick={() => void handleCopyHook(short.rank, short.socialHook!)}
                            className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1.5 rounded-lg bg-zinc-100 hover:bg-zinc-200/80 text-zinc-800 transition-colors min-h-[32px]"
                          >
                            {isCopied
                              ? (
                                  <>
                                    <Check className="size-3.5 text-emerald-600" aria-hidden="true" />
                                    <span>{isEnglish ? 'Copied' : '已複製貼文'}</span>
                                  </>
                                )
                              : (
                                  <>
                                    <Copy className="size-3.5" aria-hidden="true" />
                                    <span>{isEnglish ? 'Copy Copy' : '複製社群貼文'}</span>
                                  </>
                                )}
                          </button>
                        )
                      : (
                          <span className="text-[11px] text-zinc-400 font-medium">{short.kw}</span>
                        )}
                    <a
                      href={videoUrl}
                      download
                      className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1.5 rounded-lg text-[#E35205] hover:bg-orange-50 transition-colors min-h-[32px]"
                    >
                      <Download className="size-3.5" aria-hidden="true" />
                      <span>MP4</span>
                    </a>
                  </div>
                </div>
              </article>
            )
          })}
        </div>
      )}

      {fullVideoUrl && (
        <details className="pb-3 pt-1">
          <summary className="cursor-pointer text-xs font-semibold text-zinc-600 hover:text-zinc-900 select-none">
            {isEnglish ? 'Watch Full Horizontal Episode (16:9)' : '展開觀看整集橫式影片 (16:9)'}
          </summary>
          <div className="mt-2.5 rounded-xl overflow-hidden border border-zinc-200 bg-zinc-950 aspect-video">
            <video
              src={fullVideoUrl}
              poster={fullCoverUrl || undefined}
              controls
              playsInline
              preload="metadata"
              className="w-full h-full object-contain"
            />
          </div>
        </details>
      )}
    </section>
  )
}
