import { afterEach, expect, test, vi } from 'vitest'
import { withCaptureConnection } from '@/lib/capture/connection'

function network(online: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: online })
  window.dispatchEvent(new Event(online ? 'online' : 'offline'))
}
afterEach(() => { network(true); vi.useRealTimers() })

test('offline settles a stalled request, aborts its transport and never resumes on online', async () => {
  vi.useFakeTimers()
  const pending = Promise.withResolvers<string>()
  let signal!: AbortSignal
  const work = vi.fn((owned: AbortSignal) => { signal = owned; return pending.promise })
  const result = withCaptureConnection(work).catch(error => error)
  await Promise.resolve(); await Promise.resolve()
  network(false)
  expect(await result).toMatchObject({ name: 'CaptureOfflineError' })
  expect(signal.aborted).toBe(true)
  network(true)
  await vi.advanceTimersByTimeAsync(120_000)
  pending.resolve('late'); await Promise.resolve()
  expect(work).toHaveBeenCalledTimes(1)
  expect(await withCaptureConnection(async () => 'explicit retry')).toBe('explicit retry')
})
test('starting offline dispatches nothing', async () => {
  network(false)
  const work = vi.fn()
  await expect(withCaptureConnection(work)).rejects.toHaveProperty('name', 'CaptureOfflineError')
  expect(work).not.toHaveBeenCalled()
})
test('deadline has a distinct error and does not abort the caller', async () => {
  vi.useFakeTimers()
  const caller = new AbortController()
  const result = withCaptureConnection(() => new Promise(() => {}), caller.signal, 50).catch(error => error)
  await vi.advanceTimersByTimeAsync(50)
  expect(await result).toHaveProperty('name', 'CaptureTimeoutError')
  expect(caller.signal.aborted).toBe(false)
})
test('accepted Cancel still observes a late create result when requested', async () => {
  const pending = Promise.withResolvers<string>(); const caller = new AbortController()
  const result = withCaptureConnection(() => pending.promise, caller.signal, 60_000, false)
  await Promise.resolve(); await Promise.resolve(); caller.abort()
  pending.resolve('known row')
  expect(await result).toBe('known row')
})
test('a rejection without a reason still rejects, and an empty result still resolves', async () => {
  const settled = (work: () => Promise<unknown>) => withCaptureConnection(work).then(() => 'resolved', () => 'rejected')
  expect(await settled(() => Promise.reject())).toBe('rejected')
  expect(await settled(() => Promise.resolve())).toBe('resolved')
})
