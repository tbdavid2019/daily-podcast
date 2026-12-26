import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createImeGuard, IME_POST_COMPOSITION_GUARD_MS, isImeKeyEvent } from '../lib/ime'

describe('cross-browser IME guard', () => {
  it('detects standard isComposing and legacy 229 key events', () => {
    assert.equal(isImeKeyEvent({ key: 'Enter', isComposing: true }), true)
    assert.equal(isImeKeyEvent({ key: 'Enter', nativeEvent: { isComposing: true } }), true)
    assert.equal(isImeKeyEvent({ key: 'Enter', keyCode: 229 }), true)
    assert.equal(isImeKeyEvent({ key: 'Enter', nativeEvent: { keyCode: 229 } }), true)
    assert.equal(isImeKeyEvent({ key: 'Enter', which: 229 }), true)
    assert.equal(isImeKeyEvent({ key: 'Enter', keyCode: 13, nativeEvent: { isComposing: false, keyCode: 13 } }), false)
  })

  it('prevents Enter submission while composing and ignores resulting form submit', () => {
    let now = 1000
    const guard = createImeGuard({ now: () => now })
    let prevented = false

    guard.onCompositionStart()
    const blocked = guard.handleInputKeyDown({
      key: 'Enter',
      preventDefault: () => {
        prevented = true
      },
    })

    assert.equal(blocked, true)
    assert.equal(prevented, true)
    assert.equal(guard.shouldIgnoreSubmit(), true)

    guard.onCompositionEnd()
    now += IME_POST_COMPOSITION_GUARD_MS + 10
    assert.equal(guard.shouldIgnoreSubmit(), false)
  })

  it('blocks Safari Enter right after compositionend within the grace window', () => {
    let now = 2000
    const guard = createImeGuard({ now: () => now })
    let prevented = false

    guard.onCompositionStart()
    guard.onCompositionEnd()

    now += 5
    const blocked = guard.handleInputKeyDown({
      key: 'Enter',
      isComposing: false,
      keyCode: 13,
      preventDefault: () => {
        prevented = true
      },
    })

    assert.equal(blocked, true)
    assert.equal(prevented, true)
    assert.equal(guard.shouldIgnoreSubmit(), true)
  })

  it('allows normal Enter and later button clicks after the grace window expires', () => {
    let now = 3000
    const guard = createImeGuard({ now: () => now })
    let prevented = false

    guard.onCompositionStart()
    guard.onCompositionEnd()
    now += 5
    assert.equal(guard.handleInputKeyDown({ key: 'Enter' }), true)

    // User clicks submit button much later without firing submit during IME
    now += 500
    assert.equal(guard.shouldIgnoreSubmit(), false)

    const blocked = guard.handleInputKeyDown({
      key: 'Enter',
      isComposing: false,
      keyCode: 13,
      preventDefault: () => {
        prevented = true
      },
    })
    assert.equal(blocked, false)
    assert.equal(prevented, false)
    assert.equal(guard.shouldIgnoreSubmit(), false)
  })
})
