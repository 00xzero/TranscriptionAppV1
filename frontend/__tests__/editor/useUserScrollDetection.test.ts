import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useUserScrollDetection } from '@/app/(app)/editor/[id]/hooks/useUserScrollDetection'

describe('useUserScrollDetection', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.runOnlyPendingTimers()
    vi.useRealTimers()
  })

  it('keeps touch intent active until the first scroll event arrives', () => {
    const container = document.createElement('div')
    const onUserScroll = vi.fn()

    renderHook(() => useUserScrollDetection({
      container,
      isProgrammaticScrollActive: () => false,
      onUserScroll,
    }))

    act(() => {
      container.dispatchEvent(new Event('touchstart'))
      vi.advanceTimersByTime(300)
      container.dispatchEvent(new Event('scroll'))
    })

    expect(onUserScroll).toHaveBeenCalledTimes(1)
  })

  it('expires wheel intent if no scroll follows shortly after', () => {
    const container = document.createElement('div')
    const onUserScroll = vi.fn()

    renderHook(() => useUserScrollDetection({
      container,
      isProgrammaticScrollActive: () => false,
      onUserScroll,
    }))

    act(() => {
      container.dispatchEvent(new Event('wheel'))
      vi.advanceTimersByTime(200)
      container.dispatchEvent(new Event('scroll'))
    })

    expect(onUserScroll).not.toHaveBeenCalled()
  })
})
