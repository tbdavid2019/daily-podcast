'use client'

import Link from 'next/link'
import { useEffect } from 'react'

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error('App route error boundary caught:', error)
  }, [error])

  return (
    <section className="glass rounded-2xl p-8 sm:p-10 text-center space-y-4">
      <h2 className="text-2xl font-bold text-zinc-900">頁面載入時發生錯誤</h2>
      <p className="text-sm text-zinc-600 max-w-md mx-auto leading-relaxed">
        目前無法取得節目資料，請稍後重試。若問題持續發生，歡迎返回首頁瀏覽其他集數。
      </p>
      <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
        <button
          type="button"
          onClick={() => reset()}
          className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 rounded-xl text-sm font-semibold bg-[#0F4C81] text-white hover:bg-[#0A365C] transition-colors"
        >
          重新載入
        </button>
        <Link
          href="/"
          className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 rounded-xl text-sm font-semibold bg-zinc-100 text-zinc-800 border border-zinc-200 hover:bg-zinc-200 transition-colors"
        >
          返回首頁
        </Link>
      </div>
    </section>
  )
}
