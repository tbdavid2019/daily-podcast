'use client'

import { Rss } from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect } from 'react'
import { LangToggle } from '@/components/lang-toggle'
import { PwaInstallButton } from '@/components/pwa-install-button'
import {
  podcastDescription,
  podcastDescriptionEn,
  podcastTitle,
  podcastTitleEn,
} from '@/config'
import { isEnglishPath } from '@/lib/playback-share'

interface SiteHeaderProps {
  installButton?: React.ReactNode
  bgToggle?: React.ReactNode
}

export function SiteHeader({ installButton, bgToggle }: SiteHeaderProps = {}) {
  const pathname = usePathname()
  const isEn = isEnglishPath(pathname)

  useEffect(() => {
    document.documentElement.lang = isEn ? 'en' : 'zh-TW'
  }, [isEn])

  const title = isEn ? podcastTitleEn : podcastTitle
  const description = isEn ? podcastDescriptionEn : podcastDescription
  const homeHref = isEn ? '/en' : '/'
  const rssHref = isEn ? '/rss-en.xml' : '/rss.xml'
  const rssTitle = isEn ? 'English RSS Feed' : 'RSS 訂閱'

  return (
    <header className="max-w-3xl mx-auto p-6 sm:p-8 glass rounded-2xl mb-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center flex-wrap gap-2">
          <Link href={homeHref} title={isEn ? 'Home' : '首頁'} className="hover:opacity-85 transition-opacity">
            <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-zinc-900 drop-shadow-sm">{title}</h1>
          </Link>
          <a
            href={rssHref}
            aria-label={rssTitle}
            className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] text-pantone-tangerine hover:text-[#C2410C] transition-colors rounded-lg hover:bg-orange-50"
            title={rssTitle}
          >
            <Rss className="w-6 h-6" aria-hidden="true" />
          </a>
        </div>
        <div className="flex items-center gap-2">
          {installButton ?? <PwaInstallButton />}
          <LangToggle />
          {bgToggle}
        </div>
      </div>
      <p className="text-base sm:text-lg text-zinc-700 mt-4 leading-relaxed max-w-2xl font-medium">{description}</p>
    </header>
  )
}
