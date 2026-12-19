import { cleanUpConfirmedHandoff } from '@/lib/recording/confirmedHandoff'
import { InMemorySessionPersistence } from '@/lib/recording/persistence'

afterEach(() => jest.useRealTimers())

test('confirmed handoff continues at readiness before the three-second cap', async () => {
  jest.useFakeTimers()
  const store = new InMemorySessionPersistence()
  const first = Promise.withResolvers<void>()
  const finish = Promise.withResolvers<void>()
  const began = Promise.withResolvers<void>()
  jest.spyOn(store, 'patchSession').mockResolvedValue()
  jest.spyOn(store, 'deleteSession').mockImplementation(() => { began.resolve(); return finish.promise })
  Object.assign(store, { deletionReady: () => first.promise })
  const cleanup = cleanUpConfirmedHandoff(store, 'confirmed-ready', 'owner', 'started')
  let result: boolean | null = null
  const foreground = cleanup.withinDeadline.then((value) => { result = value })
  try {
    await began.promise
    first.resolve()
    await jest.advanceTimersByTimeAsync(0)
    expect(result).toBe(true)
    expect(jest.getTimerCount()).toBe(0)
  } finally {
    finish.resolve()
    await foreground
    await cleanup.completion
    jest.useRealTimers()
  }
})
