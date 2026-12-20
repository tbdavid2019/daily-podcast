'use client'

import { MessageSquare } from 'lucide-react'
import React, { useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'

export interface CommentsProps {
  date: string
  title?: string
  url?: string
  slug?: string
  variant?: string
  published?: string
  className?: string
  showHeader?: boolean
}

const GARRUL_API = 'https://garrul.raspy-salad-a4b7.workers.dev'
const GARRUL_SCRIPT_SRC = 'https://garrul.raspy-salad-a4b7.workers.dev/embed.js'
const GARRUL_SCRIPT_ID = 'garrul-embed-script'
const DEFAULT_BASE_URL = 'https://podcast.david888.com'

function safeIsoDate(value?: string): string | undefined {
  if (!value) {
    return undefined
  }
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString()
}

export function Comments({
  date,
  title,
  url,
  slug,
  variant,
  published,
  className,
  showHeader = true,
}: CommentsProps) {
  const hostContainerRef = useRef<HTMLDivElement>(null)
  const [loadError, setLoadError] = useState(false)
  const isEn = variant === 'en'
  const lang = isEn ? 'en' : 'zh-Hant'
  const defaultSlug = variant && variant !== 'hacker-news' ? `podcast-${date}-${variant}` : `podcast-${date}`
  const finalSlug = slug || defaultSlug
  const canonicalUrl = url || `${DEFAULT_BASE_URL}/post/${date}${variant && variant !== 'hacker-news' ? `/${variant}` : ''}`
  const publishedDate = safeIsoDate(published) || safeIsoDate(date)

  useEffect(() => {
    const container = hostContainerRef.current
    if (!container) {
      return
    }

    setLoadError(false)

    // Manage #garrul imperatively inside an unmanaged wrapper so React reconciliation never loses its node.
    const freshHost = document.createElement('div')
    freshHost.id = 'garrul'
    freshHost.dataset.api = GARRUL_API
    freshHost.dataset.slug = finalSlug
    if (title) {
      freshHost.dataset.title = title
    }
    if (canonicalUrl) {
      freshHost.dataset.url = canonicalUrl
    }
    if (publishedDate) {
      freshHost.dataset.published = publishedDate
    }
    if (lang) {
      freshHost.dataset.lang = lang
    }
    freshHost.style.minHeight = '220px'
    container.replaceChildren(freshHost)

    const existingScript = document.getElementById(GARRUL_SCRIPT_ID)
    if (existingScript) {
      existingScript.remove()
    }

    const script = document.createElement('script')
    script.id = GARRUL_SCRIPT_ID
    script.src = GARRUL_SCRIPT_SRC
    script.async = true
    script.onerror = () => {
      setLoadError(true)
    }
    document.body.appendChild(script)

    return () => {
      const currentScript = document.getElementById(GARRUL_SCRIPT_ID)
      if (currentScript) {
        currentScript.remove()
      }
      container.replaceChildren()
    }
  }, [finalSlug, title, canonicalUrl, publishedDate, lang])

  return (
    <div
      className={cn('w-full', className)}
      style={{
        '--garrul-font': 'var(--font-jetbrains-mono), var(--font-gen-jyuu-gothic), system-ui, -apple-system, sans-serif',
        '--garrul-accent': '#0F4C81',
        '--garrul-accent-hover': '#0a365c',
        '--garrul-link': '#0F4C81',
        '--garrul-radius': '12px',
        '--garrul-border': '#e4e4e7',
        '--garrul-muted': '#52525b',
        '--garrul-fg': '#18181b',
        '--garrul-input-bg': '#ffffff',
        '--garrul-badge-bg': '#e0f2fe',
        '--garrul-badge-fg': '#0369a1',
      } as React.CSSProperties}
    >
      {showHeader && (
        <div className="flex items-center gap-2 mb-4 pb-2 border-b border-zinc-200/60">
          <MessageSquare className="size-4.5 text-pantone-blue stroke-[2.2]" aria-hidden="true" />
          <h3 className="text-base font-bold text-zinc-900 tracking-tight">
            {isEn ? 'Discussion' : '留言討論'}
          </h3>
        </div>
      )}
      {loadError
        ? (
            <p className="py-6 text-center text-sm text-zinc-600 bg-zinc-50 rounded-xl border border-zinc-200/70">
              {isEn ? 'Comments could not be loaded right now. Please try again later.' : '留言區塊暫時無法載入，請稍後重新整理頁面。'}
            </p>
          )
        : <div ref={hostContainerRef} style={{ minHeight: '220px' }} />}
    </div>
  )
}
