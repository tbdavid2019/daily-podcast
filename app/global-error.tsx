'use client'

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <html lang="zh-TW">
      <body className="min-h-screen flex items-center justify-center bg-zinc-50 text-zinc-900 p-6 font-sans">
        <main className="max-w-md w-full bg-white rounded-2xl border border-zinc-200 shadow-lg p-8 text-center space-y-4">
          <h1 className="text-xl font-bold">系統暫時無法回應</h1>
          <p className="text-sm text-zinc-600 leading-relaxed">
            頁面發生非預期錯誤，請點擊下方按鈕重試。
          </p>
          <button
            type="button"
            onClick={() => reset()}
            className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 rounded-xl text-sm font-semibold bg-[#0F4C81] text-white hover:bg-[#0A365C] transition-colors"
          >
            重新嘗試
          </button>
        </main>
      </body>
    </html>
  )
}
