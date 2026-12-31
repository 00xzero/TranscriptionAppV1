/** @vitest-environment node */
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import http from 'node:http'
import { runCaptureUpload } from '@/lib/capture/upload'
import { createCaptureSubmission, abandonCaptureSubmission } from '@/lib/capture/submission'
import { CAPTURE_TRANSFER_FAILED_MESSAGE } from '@/lib/capture/storageTransfer'

// Real installed TUS/Node HTTP client. Only app APIs, row reads and auth are fixtures.
vi.mock('@/infra/workos/access-token', () => ({ getAccessToken: vi.fn(async () => 'fixture-token'), notifyAccountChanged: vi.fn() }))
const deleteRequest = vi.fn(async (_id: string, _user: string) => {})
vi.mock('@/lib/transcripts/delete-client', () => ({ deleteTranscriptRequest: (id: string, user: string) => deleteRequest(id, user) }))
let row: { id: string; user_id: string; upload_intent_id: string; source_object_key: string | null; project_id: null; title: string } | null
let reads = 0
let readFailures = 0
let objectBytes = 0
vi.mock('@/infra/supabase/client', () => ({ createClientForUser: () => ({
  // An upload that isn't finished is no file yet.
  storage: { from: () => ({ info: async () => ({ data: null, error: { message: 'Object not found', code: 'NoSuchKey' } }) }) },
  from: () => ({
    select: () => ({ eq: () => ({ abortSignal: () => ({ maybeSingle: async () => {
      reads++
      if (readFailures) { readFailures--; return { data: null, error: { message: 'temporary read failure' } } }
      return { data: row, error: null }
    } }) }) }),
  }),
  rpc: (_name: string, args: { p_key: string }) => ({ abortSignal: async () => {
    if (row) row.source_object_key = args.p_key
    return { data: null, error: null }
  } }),
}) }))

const CHUNK = 6 * 1024 * 1024
vi.setConfig({ testTimeout: 20_000 })
const oldUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
const oldKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
const originalFetch = global.fetch
let server: http.Server
let failPatches: boolean
let afterCreate: () => void
let location: string
let onPatch: (() => void) | undefined
let onDelete: (respond: () => void) => void
let posts: number, heads: number, patches: number, creates: number, starts: number
let context: ReturnType<typeof createCaptureSubmission>
let file: File

beforeEach(async () => {
  reads = readFailures = objectBytes = posts = heads = patches = creates = starts = 0
  failPatches = false; afterCreate = () => {}
  location = '/storage/v1/upload/resumable/private-upload-url'; onPatch = undefined; onDelete = respond => respond()
  row = { id: 't', user_id: 'u', upload_intent_id: 'intent', source_object_key: null, project_id: null, title: 'Title' }
  deleteRequest.mockReset().mockImplementation(async () => { objectBytes = 0 })
  // The installed Node file reader consumes Buffers; same reference and declared
  // metadata model the prepared File. Browser File identity has separate coverage.
  const buffer = Buffer.alloc(CHUNK + 1024) as Buffer & { size: number; name: string; type: string }
  Object.assign(buffer, { size: buffer.length, name: 'rec.webm', type: 'audio/webm' })
  file = buffer as unknown as File
  context = createCaptureSubmission('u', 'intent', file, 'recording')
  global.fetch = vi.fn(async (url) => {
    if (url === '/api/transcripts') { creates++; return new Response(JSON.stringify({ transcript: { id: 't' }, storagePath: 'u/t/rec.webm' })) }
    starts++; return new Response('{}')
  }) as typeof fetch
  server = http.createServer((req, res) => {
    let size = 0
    req.on('data', chunk => { size += chunk.length })
    req.on('end', () => {
      res.setHeader('Tus-Resumable', '1.0.0')
      if (req.method === 'POST') {
        posts++; objectBytes = size; afterCreate()
        res.writeHead(201, { Location: location, 'Upload-Offset': String(objectBytes) })
      } else if (req.method === 'HEAD') {
        heads++; res.writeHead(200, { 'Upload-Offset': String(objectBytes), 'Upload-Length': String(file.size) })
      } else if (req.method === 'PATCH') {
        patches++
        if (onPatch) { onPatch(); return } // Held open: the transfer stays in flight.
        if (failPatches) { res.writeHead(503); res.end('private response details'); return }
        expect(Number(req.headers['upload-offset'])).toBe(objectBytes)
        objectBytes += size
        res.writeHead(204, { 'Upload-Offset': String(objectBytes) })
      } else if (req.method === 'DELETE') { onDelete(() => res.writeHead(204).end()); return }
      else res.writeHead(204)
      res.end()
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  process.env.NEXT_PUBLIC_SUPABASE_URL = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'fixture-anon'
})
afterEach(async () => {
  global.fetch = originalFetch
  if (oldUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL
  else process.env.NEXT_PUBLIC_SUPABASE_URL = oldUrl
  if (oldKey === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = oldKey
  server.closeAllConnections()
  await new Promise<void>(resolve => server.close(() => resolve()))
})
const run = (extra = {}) => runCaptureUpload(file, 'Title', [], { userId: 'u', uploadIntentId: context.uploadIntentId, submission: context, ...extra })

test('503 hides real-client request details; explicit Retry keeps URL and resumes at accepted offset', async () => {
  failPatches = true
  const failed = await run()
  expect(failed).toEqual({ kind: 'failure', message: CAPTURE_TRANSFER_FAILED_MESSAGE })
  expect(failed.message).not.toMatch(/https?:|private-upload-url|private response|fixture-token|PATCH/)
  expect(patches).toBe(5) // Original plus four retries without accepted progress.
  const url = context.transfer?.url
  expect(url).toContain('private-upload-url')
  const priorHeads = heads
  failPatches = false
  expect(await run()).toMatchObject({ kind: 'success', outcome: 'started' })
  expect(heads).toBe(priorHeads + 1)
  expect(posts).toBe(1); expect(creates).toBe(1); expect(starts).toBe(1)
  expect(objectBytes).toBe(file.size)
})

test.each([false, true])('row gone after accepted chunk sweeps in the same attempt without TUS retry (sweep failure: %s)', async failedSweep => {
  afterCreate = () => { row = null }
  if (failedSweep) deleteRequest.mockRejectedValueOnce(new Error('sweep failed'))
  const result = await run()
  expect(result).toMatchObject({ kind: 'failure', message: expect.stringContaining('The transcript was removed.') })
  expect(result.message).not.toMatch(/https?:|private-upload-url|fixture-token/)
  if (failedSweep) expect(result.message).toContain('cleanup could not be confirmed')
  expect(heads).toBe(0); expect(patches).toBe(0)
  expect(reads).toBe(3) // Initial guard, POST guard, one refused PATCH guard; no delayed retry.
  expect(deleteRequest).toHaveBeenCalledTimes(1)
  expect(deleteRequest).toHaveBeenCalledWith('t', 'u')
  expect(context.canonical).toBeUndefined()
  expect(creates).toBe(1); expect(starts).toBe(0)
})

test.each(['linked', 'changed'] as const)('%s destination refusal is terminal without leaking the wrapped TUS request', async reason => {
  afterCreate = () => {
    if (reason === 'linked') row!.source_object_key = 'u/t/other.webm'
    else row!.upload_intent_id = 'different-intent'
  }
  const result = await run()
  expect(result).toMatchObject({ kind: 'failure', message: expect.stringContaining('No audio was overwritten.') })
  expect(result.message).not.toMatch(/https?:|private-upload-url|fixture-token/)
  expect(heads).toBe(0); expect(patches).toBe(0); expect(reads).toBe(3)
  expect(deleteRequest).not.toHaveBeenCalled()
  if (reason === 'linked') {
    abandonCaptureSubmission(context)
    await Promise.resolve(); await Promise.resolve()
    expect(deleteRequest).not.toHaveBeenCalled()
  }
})

test('a failed row read before PATCH remains automatically retryable', async () => {
  afterCreate = () => { readFailures = 1 }
  expect(await run()).toMatchObject({ kind: 'success', outcome: 'started' })
  expect(heads).toBe(1); expect(patches).toBe(1)
  expect(posts).toBe(1); expect(creates).toBe(1)
  expect(deleteRequest).not.toHaveBeenCalled()
})

test('a rejected upload URL never receives a request or the token, even when the submission is abandoned', async () => {
  const foreign: Array<string | undefined> = []
  const other = http.createServer((req, res) => { foreign.push(`${req.method} ${req.headers.authorization}`); res.writeHead(204).end() })
  await new Promise<void>(resolve => other.listen(0, '127.0.0.1', resolve))
  try {
    location = `http://127.0.0.1:${(other.address() as { port: number }).port}/storage/v1/upload/resumable/elsewhere`
    expect(await run()).toEqual({ kind: 'failure', message: 'Storage returned an unexpected upload URL.' })
    const deleted = Promise.withResolvers<void>()
    deleteRequest.mockImplementationOnce(async () => { deleted.resolve() })
    abandonCaptureSubmission(context)
    await deleted.promise // Row cleanup waits for termination, so any DELETE has been answered.
    expect(foreign).toEqual([])
  } finally {
    other.closeAllConnections()
    await new Promise<void>(resolve => other.close(() => resolve()))
  }
})

test('abandoning an active transfer terminates it once, before its row is deleted', async () => {
  const inFlight = Promise.withResolvers<void>()
  const deleted = Promise.withResolvers<void>()
  const events: string[] = []
  onPatch = () => inFlight.resolve()
  onDelete = respond => {
    events.push('terminate')
    setTimeout(() => { events.push('terminated'); respond() }, 100)
  }
  deleteRequest.mockImplementationOnce(async () => { events.push('row'); deleted.resolve() })
  const pending = run()
  await inFlight.promise
  abandonCaptureSubmission(context)
  await pending; await deleted.promise
  expect(events).toEqual(['terminate', 'terminated', 'row'])
})
test('recording Cancel settles before DELETE, while Retry waits then starts fresh', async () => {
  const patchBegan = Promise.withResolvers<void>()
  const deleteBegan = Promise.withResolvers<void>()
  const finishDelete = Promise.withResolvers<void>()
  let deletes = 0
  onPatch = () => patchBegan.resolve()
  onDelete = respond => {
    deletes++; deleteBegan.resolve()
    void finishDelete.promise.then(respond)
  }
  const controller = new AbortController()
  const pending = run({ signal: controller.signal })
  await patchBegan.promise
  controller.abort()
  await deleteBegan.promise
  let terminationSettled = false
  const termination = context.termination!
  void termination.then(() => { terminationSettled = true })
  try {
    expect(await pending).toMatchObject({ kind: 'failure', message: 'Upload canceled.' })
    expect(terminationSettled).toBe(false)
    expect(context.transfer).toBeUndefined()
    expect(deletes).toBe(1)
    expect(deleteRequest).not.toHaveBeenCalled()
    const originalIntent = context.uploadIntentId
    onPatch = undefined
    const beforePosts = posts
    const retry = run()
    await new Promise(resolve => setImmediate(resolve))
    expect(posts).toBe(beforePosts)
    finishDelete.resolve()
    expect(await retry).toMatchObject({ kind: 'success', outcome: 'started' })
    expect(posts).toBe(beforePosts + 1)
    expect(context.uploadIntentId).toBe(originalIntent)
    expect(creates).toBe(1)
    expect(deletes).toBe(1)
  } finally { finishDelete.resolve(); await termination }
})
