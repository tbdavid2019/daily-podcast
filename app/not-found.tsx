import Link from 'next/link'

export default function NotFound() {
  return (
    <section className="glass rounded-2xl p-8 sm:p-10 text-center space-y-4">
      <p className="text-sm font-mono font-semibold text-zinc-600">404</p>
      <h2 className="text-2xl font-bold text-zinc-900">找不到這個頁面 / Page Not Found</h2>
      <p className="text-sm text-zinc-600 max-w-md mx-auto leading-relaxed">
        您要找的節目或頁面可能尚未產出、已移動，或網址有誤。
      </p>
      <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
        <Link
          href="/"
          className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 rounded-xl text-sm font-semibold bg-[#0F4C81] text-white hover:bg-[#0A365C] transition-colors"
        >
          返回繁中首頁
        </Link>
        <Link
          href="/en"
          className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 rounded-xl text-sm font-semibold bg-zinc-100 text-zinc-800 border border-zinc-200 hover:bg-zinc-200 transition-colors"
        >
          English Home
        </Link>
      </div>
    </section>
  )
}
