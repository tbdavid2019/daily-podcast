export const IME_POST_COMPOSITION_GUARD_MS = 120

export interface ImeKeyboardEventLike {
  key?: string
  keyCode?: number
  which?: number
  isComposing?: boolean
  nativeEvent?: {
    isComposing?: boolean
    keyCode?: number
    which?: number
  }
  preventDefault?: () => void
}

export function isImeKeyEvent(event?: ImeKeyboardEventLike | null): boolean {
  if (!event) {
    return false
  }
  return Boolean(
    event.isComposing
    || event.nativeEvent?.isComposing
    || event.keyCode === 229
    || event.nativeEvent?.keyCode === 229
    || event.which === 229
    || event.nativeEvent?.which === 229,
  )
}

export interface ImeGuardOptions {
  now?: () => number
  graceMs?: number
}

export interface ImeGuard {
  onCompositionStart: () => void
  onCompositionEnd: () => void
  isComposing: (event?: ImeKeyboardEventLike | null) => boolean
  handleInputKeyDown: (event?: ImeKeyboardEventLike | null) => boolean
  shouldIgnoreSubmit: () => boolean
}

/**
 * Cross-browser IME composition guard for inputs and form submission.
 * Handles Chrome/Firefox/Edge (`isComposing` / `keyCode === 229`) and
 * macOS Safari where `compositionend` fires immediately before `keydown(Enter)`.
 */
export function createImeGuard({
  now = () => Date.now(),
  graceMs = IME_POST_COMPOSITION_GUARD_MS,
}: ImeGuardOptions = {}): ImeGuard {
  let composing = false
  let lastEndedAt = Number.NEGATIVE_INFINITY
  let blockSubmitUntil = Number.NEGATIVE_INFINITY

  const inPostCompositionGrace = () => {
    const elapsed = now() - lastEndedAt
    return elapsed >= 0 && elapsed < graceMs
  }

  return {
    onCompositionStart() {
      composing = true
      blockSubmitUntil = Number.NEGATIVE_INFINITY
    },
    onCompositionEnd() {
      composing = false
      lastEndedAt = now()
    },
    isComposing(event) {
      return composing || isImeKeyEvent(event) || inPostCompositionGrace()
    },
    handleInputKeyDown(event) {
      if (!event || event.key !== 'Enter') {
        return false
      }
      if (composing || isImeKeyEvent(event) || inPostCompositionGrace()) {
        event.preventDefault?.()
        blockSubmitUntil = Math.max(blockSubmitUntil, now() + graceMs)
        return true
      }
      blockSubmitUntil = Number.NEGATIVE_INFINITY
      return false
    },
    shouldIgnoreSubmit() {
      const currentTime = now()
      if (composing || inPostCompositionGrace() || currentTime < blockSubmitUntil) {
        blockSubmitUntil = Number.NEGATIVE_INFINITY
        return true
      }
      blockSubmitUntil = Number.NEGATIVE_INFINITY
      return false
    },
  }
}
