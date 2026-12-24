import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import {
  clearIntervalIfRunning,
  setTickObserver,
  startIntervalIfNeeded,
} from '@/lib/recording/sessionStore'

describe('recording sessionStore tick observers', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    clearIntervalIfRunning()
  })

  afterEach(() => {
    clearIntervalIfRunning()
    vi.useRealTimers()
  })

  test('keyed tick observers replace prior registrations for the same key', () => {
    const first = vi.fn()
    const second = vi.fn()
    const removeFirst = setTickObserver('hmr-watchdog', first)
    const removeSecond = setTickObserver('hmr-watchdog', second)

    startIntervalIfNeeded()
    vi.advanceTimersByTime(1_000)

    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)

    removeFirst()
    vi.advanceTimersByTime(1_000)
    expect(second).toHaveBeenCalledTimes(2)

    removeSecond()
  })
})
