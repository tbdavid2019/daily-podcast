import type { Metadata, Viewport } from 'next'
import localFont from 'next/font/local'
import Script from 'next/script'
import { AudioPlayerProvider } from '@/components/audio-player-context'
import { BgToggle } from '@/components/bg-toggle'
import { BingBackground } from '@/components/bing-background'
import { GlobalBottomPlayer } from '@/components/global-bottom-player'
import { GoogleAd } from '@/components/google-ad'
import { PwaInstallButton } from '@/components/pwa-install-button'
import { PwaServiceWorker } from '@/components/pwa-service-worker'
import { SiteFooter } from '@/components/site-footer'
import { SiteHeader } from '@/components/site-header'
import { WebMcpProvider } from '@/components/webmcp-provider'
import { brandAssetVersion, podcastDescription, podcastTitle } from '@/config'
import { getBaseUrl } from '@/lib/discovery'
import './globals.css'

const baseUrl = getBaseUrl()

export const metadata: Metadata = {
  metadataBase: new URL(baseUrl),
  title: podcastTitle,
  description: podcastDescription,
  openGraph: {
    title: podcastTitle,
    description: podcastDescription,
    url: baseUrl,
    siteName: podcastTitle,
    type: 'website',
    locale: 'zh_TW',
    images: [
      {
        url: `/opengraph-image.png?v=${brandAssetVersion}`,
        width: 1200,
        height: 630,
        alt: podcastTitle,
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: podcastTitle,
    description: podcastDescription,
    site: '@david888',
    images: [
      {
        url: `/twitter-image.png?v=${brandAssetVersion}`,
        width: 1200,
        height: 630,
        alt: podcastTitle,
      },
    ],
  },
  alternates: {
    canonical: baseUrl,
    types: {
      'application/rss+xml': [
        {
          url: '/rss.xml',
          title: podcastTitle,
        },
      ],
    },
  },
  icons: {
    icon: [
      { url: `/favicon.ico?v=${brandAssetVersion}` },
      { url: `/favicon-32x32.png?v=${brandAssetVersion}`, type: 'image/png', sizes: '32x32' },
      { url: `/favicon.svg?v=${brandAssetVersion}`, type: 'image/svg+xml', sizes: 'any' },
      { url: `/icons/icon-512.png?v=${brandAssetVersion}`, type: 'image/png', sizes: '512x512' },
    ],
    shortcut: [`/favicon.ico?v=${brandAssetVersion}`],
    apple: [
      { url: `/icons/apple-touch-icon.png?v=${brandAssetVersion}`, type: 'image/png', sizes: '180x180' },
    ],
  },
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    title: podcastTitle,
    statusBarStyle: 'black-translucent',
  },
}

export const viewport: Viewport = {
  themeColor: '#111827',
  viewportFit: 'cover',
}

const jetbrainsMono = localFont({
  src: '../public/fonts/JetBrainsMono-Medium.woff2',
  variable: '--font-jetbrains-mono',
  display: 'swap',
  preload: false,
})

const genJyuuGothic = localFont({
  src: '../public/fonts/GenJyuuGothic-Medium.woff2',
  variable: '--font-gen-jyuu-gothic',
  display: 'swap',
  preload: false,
})

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="zh-TW">
      <body
        className={`${jetbrainsMono.variable} ${genJyuuGothic.variable} font-sans antialiased`}
      >
        <AudioPlayerProvider>
          <PwaServiceWorker />
          <WebMcpProvider />
          <script
            type="application/ld+json"
            // eslint-disable-next-line react/dom-no-dangerously-set-innerhtml
            dangerouslySetInnerHTML={{
              __html: JSON.stringify({
                '@context': 'https://schema.org',
                '@type': 'WebSite',
                'name': podcastTitle,
                'description': podcastDescription,
                'url': baseUrl,
              }).replace(/</g, '\\u003c'),
            }}
          />
          <Script
            id="adsbygoogle-init"
            async
            src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-5210017545918559"
            crossOrigin="anonymous"
            strategy="afterInteractive"
          />
          <Script
            id="webtalk-widget"
            src="https://webtalk.david888.com/webtalk.js"
            data-webtalk-scope="origin"
            data-webtalk-ai-endpoint="https://webtalk.david888.com/api/webtalk/ai"
            strategy="lazyOnload"
          />
          <Script
            id="flow-ai-tracking"
            src="https://flow.aiurl.tw/script.js?siteId=f0a518eb-4d95-4899-a9ea-6295240e8cf4"
            strategy="afterInteractive"
          />

          <a
            href="#main-content"
            className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-[60] focus:px-4 focus:py-2.5 focus:rounded-xl focus:bg-[#0F4C81] focus:text-white focus:text-sm focus:font-semibold focus:shadow-lg focus:outline-none focus:ring-2 focus:ring-white focus:ring-offset-2 focus:ring-offset-[#0F4C81]"
          >
            跳至主要內容 / Skip to content
          </a>

          <BingBackground />

          <div className="flex justify-center min-h-screen relative">
            {/* Left Sidebar - PC Only */}
            <aside aria-label="左側廣告 / Left advertisement" className="hidden xl:block w-[160px] sticky top-4 h-fit pt-20 mr-4">
              <div className="glass p-2.5 rounded-2xl border border-zinc-200/80 shadow-md">
                <div className="text-[11px] font-bold text-center text-zinc-600 mb-2 uppercase tracking-wider">Advertisement</div>
                <GoogleAd slot="7008136098" minWidthMediaQuery="(min-width: 1280px)" style={{ display: 'inline-block', width: '136px', height: '600px' }} />
              </div>
            </aside>

            {/* Main Content */}
            <div className="w-full max-w-3xl flex-shrink-0 z-10 px-4 pt-4 pb-[calc(8.5rem+env(safe-area-inset-bottom))]">
              <SiteHeader installButton={<PwaInstallButton />} bgToggle={<BgToggle />} />
              <main id="main-content" className="max-w-3xl mx-auto">
                <div className="max-w-3xl mx-auto space-y-6">
                  {children}
                </div>
              </main>
              <SiteFooter />
            </div>

            {/* Right Sidebar - PC Only */}
            <aside aria-label="右側廣告 / Right advertisement" className="hidden xl:block w-[160px] sticky top-4 h-fit pt-20 ml-4">
              <div className="glass p-2.5 rounded-2xl border border-zinc-200/80 shadow-md">
                <div className="text-[11px] font-bold text-center text-zinc-600 mb-2 uppercase tracking-wider">Advertisement</div>
                <GoogleAd slot="7008136098" minWidthMediaQuery="(min-width: 1280px)" style={{ display: 'inline-block', width: '136px', height: '600px' }} />
              </div>
            </aside>
          </div>

          <GlobalBottomPlayer />
        </AudioPlayerProvider>
      </body>
    </html>
  )
}
