'use client'

import type React from 'react'
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  CornerDownLeft,
} from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { useImeGuard } from '@/lib/use-ime-guard'
import { cn } from '@/lib/utils'

interface PaginationProps {
  currentPage: number
  totalPages: number
  className?: string
  basePath?: string
}

export function Pagination({ currentPage, totalPages, className, basePath = '' }: PaginationProps) {
  const router = useRouter()
  const [jumpPage, setJumpPage] = useState('')
  const imeGuard = useImeGuard()
  const isEn = basePath === '/en' || basePath.startsWith('/en/')

  const getPageUrl = (page: number) => {
    const prefix = basePath || ''
    return `${prefix}?page=${page}`
  }

  if (totalPages <= 1) {
    return null
  }

  const hasPrev = currentPage > 1
  const hasNext = currentPage < totalPages

  // 產生分頁按鈕清單（包含前後頁碼與省略號）
  const getPageItems = () => {
    const delta = 2 // 當前頁面前後顯示幾頁
    const range: number[] = []
    const items: Array<{ key: string, type: 'page' | 'dots', value?: number }> = []
    let l: number | undefined

    for (let i = 1; i <= totalPages; i++) {
      if (i === 1 || i === totalPages || (i >= currentPage - delta && i <= currentPage + delta)) {
        range.push(i)
      }
    }

    for (const i of range) {
      if (l !== undefined) {
        if (i - l === 2) {
          items.push({ key: `page-${l + 1}`, type: 'page', value: l + 1 })
        }
        else if (i - l !== 1) {
          items.push({ key: `dots-after-${l}`, type: 'dots' })
        }
      }
      items.push({ key: `page-${i}`, type: 'page', value: i })
      l = i
    }

    return items
  }

  const pageItems = getPageItems()

  const handleJumpSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (imeGuard.shouldIgnoreSubmit()) {
      return
    }
    const pageNum = Number.parseInt(jumpPage.trim(), 10)
    if (!Number.isNaN(pageNum) && pageNum >= 1 && pageNum <= totalPages) {
      router.push(getPageUrl(pageNum))
      setJumpPage('')
    }
  }

  // 統一按鈕基礎樣式（確保所有按鈕顏色、字體、高度 100% 一致）
  const baseBtnClass
    = 'inline-flex items-center justify-center h-10 rounded-xl text-sm font-medium text-zinc-700 dark:text-zinc-300 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F4C81]'
  const enabledBtnClass
    = 'hover:bg-zinc-100/90 dark:hover:bg-zinc-800/90 hover:text-zinc-950 dark:hover:text-zinc-50 cursor-pointer active:scale-95'
  const disabledBtnClass
    = 'opacity-30 cursor-not-allowed pointer-events-none select-none'

  return (
    <nav
      aria-label={isEn ? 'Pagination' : '分頁導航'}
      className={cn(
        'w-full flex flex-col items-center justify-center gap-3 py-8 px-2',
        className,
      )}
    >
      {/* 第 1 行：核心分頁導航列（單行不折行、毛玻璃一致底色） */}
      <div className="flex items-center justify-center gap-1 sm:gap-1.5 p-1.5 rounded-2xl glass backdrop-blur-xl bg-white/85 dark:bg-zinc-900/85 border border-zinc-200/80 dark:border-zinc-800/80 shadow-md shadow-zinc-950/5 max-w-full overflow-x-auto">
        {/* 第一頁按鈕 */}
        {hasPrev
          ? (
              <Link
                href={getPageUrl(1)}
                title={isEn ? 'First page' : '第一頁'}
                className={cn(baseBtnClass, enabledBtnClass, 'size-10')}
                aria-label={isEn ? 'First page' : '第一頁'}
              >
                <ChevronsLeft className="size-4" aria-hidden="true" />
              </Link>
            )
          : (
              <span
                className={cn(baseBtnClass, disabledBtnClass, 'size-10')}
                aria-hidden="true"
              >
                <ChevronsLeft className="size-4" aria-hidden="true" />
              </span>
            )}

        {/* 上一頁按鈕 */}
        {hasPrev
          ? (
              <Link
                href={getPageUrl(currentPage - 1)}
                title={isEn ? 'Previous page' : '上一頁'}
                className={cn(baseBtnClass, enabledBtnClass, 'px-2.5 sm:px-3 gap-1')}
                aria-label={isEn ? 'Previous page' : '上一頁'}
              >
                <ChevronLeft className="size-4" aria-hidden="true" />
                <span className="hidden sm:inline">{isEn ? 'Prev' : '上一頁'}</span>
              </Link>
            )
          : (
              <span
                className={cn(baseBtnClass, disabledBtnClass, 'px-2.5 sm:px-3 gap-1')}
                aria-hidden="true"
              >
                <ChevronLeft className="size-4" aria-hidden="true" />
                <span className="hidden sm:inline">{isEn ? 'Prev' : '上一頁'}</span>
              </span>
            )}

        {/* 數字頁碼 pills */}
        <div className="flex items-center gap-1">
          {pageItems.map((item) => {
            if (item.type === 'dots') {
              return (
                <span
                  key={item.key}
                  className="inline-flex items-center justify-center size-9 sm:size-10 text-xs text-zinc-600 dark:text-zinc-400 font-semibold select-none"
                >
                  •••
                </span>
              )
            }

            const pageNum = item.value!
            const isActive = pageNum === currentPage

            return isActive
              ? (
                  <span
                    key={item.key}
                    aria-current="page"
                    className="inline-flex items-center justify-center min-w-9 sm:min-w-10 h-9 sm:h-10 px-2.5 sm:px-3 rounded-xl text-xs sm:text-sm font-bold bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 shadow-sm shadow-zinc-950/10 ring-1 ring-zinc-900/10 dark:ring-zinc-100/20 select-none tabular-nums"
                  >
                    {pageNum}
                  </span>
                )
              : (
                  <Link
                    key={item.key}
                    href={getPageUrl(pageNum)}
                    className={cn(
                      baseBtnClass,
                      enabledBtnClass,
                      'min-w-9 sm:min-w-10 h-9 sm:h-10 px-2.5 sm:px-3 text-xs sm:text-sm tabular-nums',
                    )}
                  >
                    {pageNum}
                  </Link>
                )
          })}
        </div>

        {/* 下一頁按鈕 */}
        {hasNext
          ? (
              <Link
                href={getPageUrl(currentPage + 1)}
                title={isEn ? 'Next page' : '下一頁'}
                className={cn(baseBtnClass, enabledBtnClass, 'px-2.5 sm:px-3 gap-1')}
                aria-label={isEn ? 'Next page' : '下一頁'}
              >
                <span className="hidden sm:inline">{isEn ? 'Next' : '下一頁'}</span>
                <ChevronRight className="size-4" aria-hidden="true" />
              </Link>
            )
          : (
              <span
                className={cn(baseBtnClass, disabledBtnClass, 'px-2.5 sm:px-3 gap-1')}
                aria-hidden="true"
              >
                <span className="hidden sm:inline">{isEn ? 'Next' : '下一頁'}</span>
                <ChevronRight className="size-4" aria-hidden="true" />
              </span>
            )}

        {/* 最後一頁按鈕 */}
        {hasNext
          ? (
              <Link
                href={getPageUrl(totalPages)}
                title={isEn ? `Last page (${totalPages})` : `最後一頁 (第 ${totalPages} 頁)`}
                className={cn(baseBtnClass, enabledBtnClass, 'size-10')}
                aria-label={isEn ? 'Last page' : '最後一頁'}
              >
                <ChevronsRight className="size-4" aria-hidden="true" />
              </Link>
            )
          : (
              <span
                className={cn(baseBtnClass, disabledBtnClass, 'size-10')}
                aria-hidden="true"
              >
                <ChevronsRight className="size-4" aria-hidden="true" />
              </span>
            )}
      </div>

      {/* 第 2 行：快速跳頁輸入工具（獨立置中） */}
      <form
        onSubmit={handleJumpSubmit}
        className="flex items-center gap-2 px-4 py-2 rounded-2xl glass backdrop-blur-xl bg-white/85 dark:bg-zinc-900/85 border border-zinc-200/80 dark:border-zinc-800/80 shadow-sm text-xs font-medium text-zinc-700 dark:text-zinc-300"
      >
        <span className="whitespace-nowrap">{isEn ? 'Go to page' : '跳至第'}</span>
        <div className="relative flex items-center">
          <input
            type="number"
            min={1}
            max={totalPages}
            value={jumpPage}
            onChange={e => setJumpPage(e.target.value)}
            onCompositionStart={imeGuard.onCompositionStart}
            onCompositionEnd={imeGuard.onCompositionEnd}
            onKeyDown={imeGuard.handleInputKeyDown}
            placeholder={String(currentPage)}
            className="w-14 h-9 text-center text-xs font-semibold tabular-nums text-zinc-900 dark:text-zinc-100 bg-zinc-100/90 dark:bg-zinc-800/90 border border-zinc-200 dark:border-zinc-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C81] [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
            aria-label={isEn ? 'Page number' : '跳至指定頁數'}
          />
        </div>
        <span className="whitespace-nowrap tabular-nums">
          {isEn ? `of ${totalPages}` : `頁 / 共 ${totalPages} 頁`}
        </span>
        <button
          type="submit"
          disabled={!jumpPage.trim()}
          className="inline-flex items-center justify-center gap-1 h-9 px-3 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:opacity-90 disabled:opacity-30 disabled:cursor-not-allowed transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F4C81] cursor-pointer active:scale-95"
          title={isEn ? 'Jump to page' : '前往指定頁數'}
        >
          <span>{isEn ? 'Go' : '前往'}</span>
          <CornerDownLeft className="size-3.5" aria-hidden="true" />
        </button>
      </form>
    </nav>
  )
}
