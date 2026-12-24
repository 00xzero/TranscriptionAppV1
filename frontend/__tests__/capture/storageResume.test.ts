import { afterEach, beforeEach, expect, type Mock, test, vi } from 'vitest'
import { Upload } from 'tus-js-client'
import { transferToStorage, TUS_INACTIVITY_MS } from '@/lib/capture/storageTransfer'
import { createCaptureSubmission } from '@/lib/capture/submission'
import { AccountChangedError } from '@/lib/auth/account-boundary'
import { getAccessToken } from '@/infra/workos/access-token'

vi.mock('tus-js-client', () => ({ Upload: vi.fn() }))
vi.mock('@/infra/workos/access-token', () => ({ getAccessToken: vi.fn(async () => 'owner-token') }))
vi.mock('@/lib/transcripts/delete-client', () => ({ deleteTranscriptRequest: vi.fn() }))
type Options = NonNullable<ConstructorParameters<typeof Upload>[1]>
const clients: Array<{ options: Options; url: string; abort: Mock }> = []
const behavior = vi.fn()
const info = vi.fn()
const supabase = { storage: { from: () => ({ info }) } } as never
let location: string
let file: File
let context: ReturnType<typeof createCaptureSubmission>
const path = 'u/t/recording.webm'
function response(status = 200, offset = file.size, length = file.size) {
  return { getStatus: () => status, getHeader: (key: string) => key === 'Upload-Offset' ? String(offset) : String(length) } as never
}
function request(method: string) { return { getMethod: () => method, setHeader: vi.fn() } as never }
function succeed(index: number, method = 'PATCH') {
  const client = clients[index]
  client.options.onAfterResponse?.(request(method), response())
  client.options.onSuccess?.(response())
}
function fail(index: number, status: number) {
  clients[index].options.onError?.(Object.assign(new Error('injected'), { originalResponse: response(status) }))
}
async function flush() { for (let i = 0; i < 40; i++) await Promise.resolve() }
function run(extra = {}) { return transferToStorage(supabase, path, file, { userId: 'u', contentType: 'audio/webm', upsert: true, context, ...extra }) }

beforeEach(() => {
  vi.useFakeTimers(); clients.length = 0; behavior.mockReset()
  location = 'http://localhost:54321/storage/v1/upload/resumable/url-0'
  file = new File([new Uint8Array(7 * 1024 * 1024)], 'recording.webm', { type: 'audio/webm' })
  context = createCaptureSubmission('u', 'intent', file, 'recording')
  info.mockReset().mockResolvedValue({ data: { size: file.size }, error: null })
  vi.mocked(getAccessToken).mockReset().mockResolvedValue('owner-token')
  vi.mocked(Upload).mockImplementation((function (_file: File, options: Options) {
    const index = clients.length
    const client = { options, url: location, abort: vi.fn(async () => {}) }
    clients.push(client)
    return Object.assign(client, { start: () => {
      options.onUploadUrlAvailable?.()
      behavior(index)
    } })
  }) as never)
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321'
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon'
})
afterEach(() => vi.useRealTimers())

test('URL is memory-only and automatic retry cannot fall back to POST', async () => {
  behavior.mockImplementation(index => succeed(index))
  await run()
  expect(clients[0].options.storeFingerprintForResuming).toBe(false)
  expect(clients[0].options.endpoint).toBeNull()
  expect(info).not.toHaveBeenCalled()
  expect(context.transfer).toBeUndefined()
})
test('user Retry resumes exact File by URL without endpoint, HEAD chooses accepted offset', async () => {
  behavior.mockImplementationOnce(index => fail(index, 500)).mockImplementationOnce(index => succeed(index, 'HEAD'))
  await expect(run()).rejects.toThrow('Your audio is kept')
  const saved = context.transfer?.url
  await run()
  expect(clients[1].options.uploadUrl).toBe(saved)
  expect(clients[1].options.endpoint).toBeNull()
  expect(info).toHaveBeenCalledWith(path)
})
test.each([403, 500])('HEAD %s is surfaced without fresh creation', async status => {
  behavior.mockImplementation(index => fail(index, status))
  await expect(run()).rejects.toMatchObject({ status })
  expect(clients).toHaveLength(1)
})
test.each([404, 410])('HEAD %s restarts only after own-row reconciliation', async status => {
  behavior.mockImplementationOnce(index => fail(index, status)).mockImplementationOnce(index => succeed(index))
  const beforeFreshTransfer = vi.fn(async () => {})
  await run({ beforeFreshTransfer })
  expect(beforeFreshTransfer).toHaveBeenCalledTimes(1)
  expect(clients).toHaveLength(2); expect(clients[1].options.uploadUrl).toBeNull()
})
test('complete HEAD without object retries visibility, then starts fresh; no premature full progress', async () => {
  info.mockResolvedValue({ data: null, error: { code: 'NoSuchKey', message: 'missing' } })
  behavior.mockImplementationOnce(index => succeed(index, 'HEAD')).mockImplementationOnce(index => succeed(index))
  const progress = vi.fn(); const beforeFreshTransfer = vi.fn(async () => {})
  const pending = run({ onProgress: progress, beforeFreshTransfer })
  await flush(); expect(progress).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1750); await pending
  expect(info).toHaveBeenCalledTimes(4); expect(beforeFreshTransfer).toHaveBeenCalledTimes(1)
  expect(progress).toHaveBeenLastCalledWith(file.size, file.size)
})
test('complete HEAD visibility delay resolves exact size without another transfer', async () => {
  info.mockResolvedValueOnce({ data: null, error: { code: 'NoSuchKey', message: 'missing' } })
  behavior.mockImplementation(index => succeed(index, 'HEAD'))
  const pending = run(); await vi.advanceTimersByTimeAsync(250); await pending
  expect(clients).toHaveLength(1); expect(info).toHaveBeenCalledTimes(2)
})
test.each(['refusal', 'size'])('complete HEAD %s cannot link/resolve transfer', async kind => {
  info.mockResolvedValue(kind === 'size' ? { data: { size: file.size - 1 }, error: null } : { data: null, error: { message: 'forbidden' } })
  behavior.mockImplementation(index => succeed(index, 'HEAD'))
  await expect(run()).rejects.toThrow(kind === 'size' ? 'size differs' : 'Could not confirm the saved audio')
  expect(clients).toHaveLength(1)
  // A size that can never match must not be resumed by Retry; a failed check may be.
  behavior.mockImplementation(index => succeed(index))
  await run()
  expect(clients[1].options.uploadUrl).toBe(kind === 'size' ? null : location)
})
test('a stalled object info is bounded independently', async () => {
  info.mockImplementation(() => new Promise(() => {})); behavior.mockImplementation(index => succeed(index, 'HEAD'))
  const pending = run(); const observed = pending.catch(error => error)
  // A timeout consumes retry budget rather than creating unbounded new attempts.
  await vi.advanceTimersByTimeAsync(30_000)
  expect(await observed).toHaveProperty('name', 'CaptureTimeoutError')
})
test('changed File invalidates handle even with identical filename and size', async () => {
  behavior.mockImplementationOnce(index => fail(index, 500)).mockImplementationOnce(index => succeed(index))
  await expect(run()).rejects.toThrow()
  file = new File([new Uint8Array(file.size)], file.name, { type: file.type })
  await run()
  expect(clients[0].abort).toHaveBeenCalledWith(true)
  expect(clients[1].options.uploadUrl).toBeNull()
})
test('Cancel clears handle and ignores late complete HEAD', async () => {
  const controller = new AbortController(); const progress = vi.fn()
  const pending = run({ signal: controller.signal, onProgress: progress }); await flush()
  controller.abort(); await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  expect(context.transfer).toBeUndefined(); expect(clients[0].abort).toHaveBeenCalledWith(true)
  succeed(0, 'HEAD'); await flush(); expect(info).not.toHaveBeenCalled(); expect(progress).not.toHaveBeenCalled()
})
test('TUS inactivity aborts without termination, resumes through HEAD within shared retry budget', async () => {
  behavior.mockImplementationOnce(() => {}).mockImplementationOnce(index => succeed(index, 'HEAD'))
  const pending = run(); await flush(); await vi.advanceTimersByTimeAsync(TUS_INACTIVITY_MS); await pending
  expect(clients[0].abort).toHaveBeenCalledWith(false)
  expect(clients[1].options.uploadUrl).toBeTruthy(); expect(info).toHaveBeenCalledTimes(1)
})
test('raw resent progress resets watchdog even below display high-water', async () => {
  const progress = vi.fn(); const pending = run({ onProgress: progress }); await flush()
  clients[0].options.onProgress?.(500, file.size)
  await vi.advanceTimersByTimeAsync(100_000)
  clients[0].options.onProgress?.(100, file.size)
  await vi.advanceTimersByTimeAsync(100_000)
  expect(clients).toHaveLength(1); expect(progress).toHaveBeenCalledTimes(1)
  succeed(0); await pending
})
test('invalid HEAD offset rejects without completing', async () => {
  behavior.mockImplementation(index => {
    clients[index].options.onAfterResponse?.(request('HEAD'), response(200, file.size + 1))
    clients[index].options.onSuccess?.(response())
  })
  await expect(run()).rejects.toThrow('invalid upload offset')
  behavior.mockImplementation(index => succeed(index))
  await run()
  expect(clients[1].options.uploadUrl).toBeNull()
})
test('account-change refusal is never retried and clears handle', async () => {
  behavior.mockImplementation(index => clients[index].options.onError?.(new AccountChangedError()))
  await expect(run()).rejects.toThrow('account changed')
  expect(clients).toHaveLength(1); expect(context.transfer).toBeUndefined()
})


test.each([
  ['https://project.supabase.co/storage/v1/upload/resumable/fixture', true],
  ['https://project.storage.supabase.co/storage/v1/upload/resumable/fixture', true],
  ['https://other.supabase.co/storage/v1/upload/resumable/fixture', false],
  ['https://project.supabase.co.evil.example/storage/v1/upload/resumable/fixture', false],
  ['http://project.supabase.co/storage/v1/upload/resumable/fixture', false],
  ['https://project.supabase.co/unrelated/fixture', false],
])('hosted Location %s respects the project origin pair and path (accepted: %s)', async (url, accepted) => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.supabase.co'
  location = url
  behavior.mockImplementation(index => succeed(index))
  if (accepted) await expect(run()).resolves.toBeUndefined()
  else await expect(run()).rejects.toThrow('unexpected upload URL')
})
test('watchdog and HTTP retries share the same no-progress budget', async () => {
  const failure = Object.assign(new Error('no progress'), { originalResponse: response(500, 0), originalRequest: request('PATCH'), causingError: null })
  behavior.mockImplementationOnce(index => {
    for (let n = 0; n < 3; n++) expect(clients[index].options.onShouldRetry?.(failure, n, {} as never)).toBe(true)
  }).mockImplementationOnce(index => {
    expect(clients[index].options.onShouldRetry?.(failure, 0, {} as never)).toBe(false)
    fail(index, 500)
  })
  const observed = run().catch(error => error)
  await flush(); await vi.advanceTimersByTimeAsync(TUS_INACTIVITY_MS + 5000)
  expect(await observed).toHaveProperty('status', 500)
  expect(clients).toHaveLength(2)
})
test('missing upload permits only one fresh restart per attempt', async () => {
  behavior.mockImplementation(index => fail(index, 404))
  await expect(run()).rejects.toHaveProperty('status', 404)
  expect(clients).toHaveLength(2)
})

test('offline suspends TUS without termination; online waits for explicit Retry using exact File/URL', async () => {
  const pending = run().catch(error => error); await flush()
  const url = context.transfer?.url
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
  window.dispatchEvent(new Event('offline'))
  expect(await pending).toHaveProperty('name', 'CaptureOfflineError')
  expect(clients[0].abort).toHaveBeenCalledWith(false)
  expect(context.transfer?.url).toBe(url)
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
  window.dispatchEvent(new Event('online'))
  await vi.advanceTimersByTimeAsync(300_000)
  expect(clients).toHaveLength(1)
  behavior.mockImplementation(index => succeed(index, 'HEAD'))
  await run()
  expect(clients[1].options.uploadUrl).toBe(url)
  expect(vi.mocked(Upload).mock.calls.at(-1)?.[0]).toBe(file)
})


test('Cancel during watchdog backoff retires the URL through shared termination', async () => {
  const controller = new AbortController()
  const pending = run({ signal: controller.signal }).catch(error => error)
  await flush()
  await vi.advanceTimersByTimeAsync(TUS_INACTIVITY_MS)
  expect(clients).toHaveLength(2)
  await vi.advanceTimersByTimeAsync(TUS_INACTIVITY_MS)
  expect(clients).toHaveLength(2) // Waiting for the second retry's one-second backoff.
  controller.abort()
  expect(await pending).toHaveProperty('name', 'AbortError')
  expect(context.transfer).toBeUndefined()
  expect(clients[1].abort.mock.calls.filter(([terminate]) => terminate)).toHaveLength(1)
  await context.termination
})

test('Cancel during retained-URL token preflight terminates the old client once', async () => {
  behavior.mockImplementationOnce(index => fail(index, 503))
  await expect(run()).rejects.toThrow()
  vi.mocked(getAccessToken).mockImplementationOnce(() => new Promise(() => {}))
  const controller = new AbortController()
  const pending = run({ signal: controller.signal }).catch(error => error)
  await flush(); controller.abort()
  expect(await pending).toHaveProperty('name', 'AbortError')
  expect(context.transfer).toBeUndefined()
  expect(clients[0].abort).toHaveBeenCalledTimes(1)
  expect(clients[0].abort).toHaveBeenCalledWith(true)
  await context.termination
})

test('offline during watchdog backoff retains the URL and waits for explicit Retry', async () => {
  const pending = run().catch(error => error)
  await flush(); await vi.advanceTimersByTimeAsync(TUS_INACTIVITY_MS * 2)
  const url = context.transfer?.url
  try {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
    window.dispatchEvent(new Event('offline'))
    expect(await pending).toHaveProperty('name', 'CaptureOfflineError')
    expect(context.transfer?.url).toBe(url)
    expect(clients[1].abort).not.toHaveBeenCalledWith(true)
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
    window.dispatchEvent(new Event('online'))
    await vi.advanceTimersByTimeAsync(10_000)
    expect(clients).toHaveLength(2)
    behavior.mockImplementation(index => succeed(index, 'HEAD'))
    await run()
    expect(clients[2].options.uploadUrl).toBe(url)
  } finally { Object.defineProperty(navigator, 'onLine', { configurable: true, value: true }) }
})


test('active TUS Cancel settles while its shared termination is still pending', async () => {
  const deleted = Promise.withResolvers<void>()
  const controller = new AbortController()
  const settled = vi.fn()
  const pending = run({ signal: controller.signal }).catch(error => { settled(error); return error })
  await flush()
  clients[0].abort.mockImplementation(async terminate => { if (terminate) await deleted.promise })
  try {
    controller.abort()
    await flush()
    expect(settled).toHaveBeenCalledWith(expect.objectContaining({ name: 'AbortError' }))
    expect(await pending).toHaveProperty('name', 'AbortError')
    expect(context.transfer).toBeUndefined()
    let terminated = false
    void context.termination!.then(() => { terminated = true })
    await flush()
    expect(terminated).toBe(false)
    expect(clients[0].abort).toHaveBeenCalledTimes(1)
    expect(clients[0].abort).toHaveBeenCalledWith(true)
  } finally { deleted.resolve(); await context.termination }
})
