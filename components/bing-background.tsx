'use client'

import Image from 'next/image'
import { useEffect, useState, useSyncExternalStore } from 'react'
import {
  getBgEnabledServerSnapshot,
  getBgEnabledSnapshot,
  subscribeBgEnabled,
} from '@/lib/bg-preference'
import { cn } from '@/lib/utils'

const FALLBACK_BING_URL = 'https://cn.bing.com/th?id=OHR.HathawayCottage_EN-US1795877015_UHD.jpg'
const BING_CACHE_KEY = 'daily_podcast_bing_bg_v1'
const BING_CACHE_TTL_MS = 1000 * 60 * 60 * 12

export function BingBackground() {
  const [isLoaded, setIsLoaded] = useState(false)
  const [imageUrl, setImageUrl] = useState('')
  const isEnabled = useSyncExternalStore(
    subscribeBgEnabled,
    getBgEnabledSnapshot,
    getBgEnabledServerSnapshot,
  )

  useEffect(() => {
    if (!isEnabled || imageUrl) {
      return
    }

    let cancelled = false
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), 8000)

    const fetchRandomImage = async () => {
      try {
        const cachedRaw = sessionStorage.getItem(BING_CACHE_KEY)
        if (cachedRaw) {
          const cached = JSON.parse(cachedRaw) as { url?: string, ts?: number }
          if (typeof cached.url === 'string' && typeof cached.ts === 'number' && Date.now() - cached.ts < BING_CACHE_TTL_MS) {
            if (!cancelled) {
              clearTimeout(timeoutId)
              setImageUrl(cached.url)
            }
            return
          }
        }
      }
      catch {
        // Ignore storage errors
      }

      try {
        const response = await fetch('https://raw.githubusercontent.com/v5tech/bing-wallpaper/main/bing-wallpaper.md', {
          signal: controller.signal,
        })
        const text = await response.text()
        const matches = text.match(/https:\/\/cn\.bing\.com\/th\?id=[^\s)"]+/g)
        const selectedUrl = matches && matches.length > 0
          ? matches[Math.floor(Math.random() * matches.length)]
          : FALLBACK_BING_URL
        if (!cancelled) {
          setImageUrl(selectedUrl)
          try {
            sessionStorage.setItem(BING_CACHE_KEY, JSON.stringify({ url: selectedUrl, ts: Date.now() }))
          }
          catch {
            // Ignore storage errors
          }
        }
      }
      catch (error) {
        if (!cancelled) {
          console.warn('Failed to fetch Bing wallpaper list, using fallback:', error)
          setImageUrl(FALLBACK_BING_URL)
        }
      }
      finally {
        clearTimeout(timeoutId)
      }
    }

    void fetchRandomImage()
    return () => {
      cancelled = true
      controller.abort()
      clearTimeout(timeoutId)
    }
  }, [isEnabled, imageUrl])

  if (!isEnabled || !imageUrl) {
    return null
  }

  return (
    <div
      aria-hidden="true"
      className={cn(
        'fixed inset-0 -z-50 overflow-hidden transition-opacity duration-1000 ease-in-out pointer-events-none',
        isLoaded ? 'opacity-100' : 'opacity-0',
      )}
    >
      <Image
        src={imageUrl}
        alt=""
        fill
        unoptimized
        sizes="100vw"
        className={cn(
          'object-cover',
          isLoaded && 'animate-zoom-out',
        )}
        onLoad={() => setIsLoaded(true)}
        onError={() => {
          if (imageUrl !== FALLBACK_BING_URL) {
            setImageUrl(FALLBACK_BING_URL)
          }
          else {
            setIsLoaded(false)
          }
        }}
      />
      {/* Static scrim without full-viewport live backdrop-blur over animated scale */}
      <div className="absolute inset-0 bg-black/35" />
    </div>
  )
}
