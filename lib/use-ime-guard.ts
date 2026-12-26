'use client'

import type React from 'react'
import type { ImeGuardOptions } from '@/lib/ime'
import { useCallback, useRef } from 'react'
import { createImeGuard } from '@/lib/ime'

export function useImeGuard(options?: ImeGuardOptions) {
  const guardRef = useRef<ReturnType<typeof createImeGuard> | null>(null)

  const getGuard = useCallback(() => {
    if (!guardRef.current) {
      guardRef.current = createImeGuard(options)
    }
    return guardRef.current
  }, [options])

  const onCompositionStart = useCallback(() => {
    getGuard().onCompositionStart()
  }, [getGuard])

  const onCompositionEnd = useCallback(() => {
    getGuard().onCompositionEnd()
  }, [getGuard])

  const handleInputKeyDown = useCallback((event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    return getGuard().handleInputKeyDown(event)
  }, [getGuard])

  const shouldIgnoreSubmit = useCallback(() => {
    return getGuard().shouldIgnoreSubmit()
  }, [getGuard])

  return {
    onCompositionStart,
    onCompositionEnd,
    handleInputKeyDown,
    shouldIgnoreSubmit,
  }
}
