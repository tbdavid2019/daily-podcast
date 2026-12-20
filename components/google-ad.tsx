'use client'

import { useEffect, useRef } from 'react'

interface GoogleAdProps {
  className?: string
  style?: React.CSSProperties
  slot?: string
  format?: string
  layoutKey?: string
  client?: string
  fullWidthResponsive?: boolean
  minWidthMediaQuery?: string
}

declare global {
  interface Window {
    adsbygoogle?: unknown[]
  }
}

export function GoogleAd({
  className,
  style,
  slot = '7008136098', // User provided slot ID
  format = 'auto',
  layoutKey,
  client = 'ca-pub-5210017545918559', // User provided client ID
  fullWidthResponsive = true,
  minWidthMediaQuery,
}: GoogleAdProps) {
  const insRef = useRef<HTMLModElement>(null)

  useEffect(() => {
    const el = insRef.current
    if (!el || el.dataset.adsbygoogleStatus) {
      return
    }
    if (minWidthMediaQuery && !window.matchMedia(minWidthMediaQuery).matches) {
      return
    }
    if (el.offsetParent === null) {
      return
    }
    try {
      (window.adsbygoogle = window.adsbygoogle || []).push({})
    }
    catch (e) {
      console.error('AdSense error', e)
    }
  }, [minWidthMediaQuery])

  return (
    <div className={className} aria-hidden={true}>
      <ins
        ref={insRef}
        className="adsbygoogle"
        style={style || { display: 'block' }}
        data-ad-client={client}
        data-ad-slot={slot}
        data-ad-format={format}
        data-full-width-responsive={fullWidthResponsive ? 'true' : 'false'}
        {...(layoutKey ? { 'data-ad-layout-key': layoutKey } : {})}
      />
    </div>
  )
}
