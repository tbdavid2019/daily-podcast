'use client'

import { Image as ImageIcon, ImageOff } from 'lucide-react'
import { usePathname } from 'next/navigation'
import { useSyncExternalStore } from 'react'
import {
  getBgEnabledServerSnapshot,
  getBgEnabledSnapshot,
  setBgEnabledPreference,
  subscribeBgEnabled,
} from '@/lib/bg-preference'
import { isEnglishPath } from '@/lib/playback-share'
import { cn } from '@/lib/utils'

export function BgToggle() {
  const pathname = usePathname()
  const isEn = isEnglishPath(pathname)
  const enabled = useSyncExternalStore(
    subscribeBgEnabled,
    getBgEnabledSnapshot,
    getBgEnabledServerSnapshot,
  )

  const toggle = () => {
    setBgEnabledPreference(!enabled)
  }

  const label = isEn
    ? (enabled ? 'Disable background image' : 'Enable background image')
    : (enabled ? '關閉背景圖片' : '開啟背景圖片')

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={label}
      aria-pressed={enabled}
      title={label}
      className={cn(
        'inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-xl transition-colors border shadow-sm active:scale-95',
        enabled
          ? 'text-[#0F4C81] bg-blue-50/80 border-blue-200/80 hover:bg-blue-100/80'
          : 'text-zinc-600 bg-zinc-100/80 border-zinc-200/80 hover:bg-zinc-200/80',
      )}
    >
      {enabled ? <ImageIcon className="w-5 h-5" aria-hidden="true" /> : <ImageOff className="w-5 h-5" aria-hidden="true" />}
    </button>
  )
}
