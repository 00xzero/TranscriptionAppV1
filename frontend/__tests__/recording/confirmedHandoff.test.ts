import { afterEach, expect, test, vi } from 'vitest'
import { cleanUpConfirmedHandoff } from '@/lib/recording/confirmedHandoff'
import { InMemorySessionPersistence } from '@/lib/recording/persistence'

afterEach(() => vi.useRealTimers())

test('confirmed handoff continues at readiness before the three-second cap', async () => {
  vi.useFakeTimers()
  const store = new InMemorySessionPersistence()
  const first = Promise.withResolvers<void>()
  const finish = Promise.withResolvers<void>()
  const began = Promise.withResolvers<void>()
  vi.spyOn(store, 'patchSession').mockResolvedValue()
  vi.spyOn(store, 'deleteSession').mockImplementation(() => { began.resolve(); return finish.promise })
  Object.assign(store, { deletionReady: () => first.promise })
  const cleanup = cleanUpConfirmedHandoff(store, 'confirmed-ready', 'owner', 'started')
  let result: boolean | null = null
  const foreground = cleanup.withinDeadline.then((value) => { result = value })
  try {
    await began.promise
    first.resolve()
    await vi.advanceTimersByTimeAsync(0)
    expect(result).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    finish.resolve()
    await foreground
    await cleanup.completion
    vi.useRealTimers()
  }
})
