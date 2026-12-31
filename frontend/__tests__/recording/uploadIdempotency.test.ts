import { afterEach, beforeEach, describe, expect, type MockInstance, test, vi } from 'vitest'
import { TEXT_LIMITS } from '@/contracts/limits'
import { DEFAULT_TRANSCRIPTION_OPTIONS } from '@/contracts/transcription-options'
import { act, renderHook } from '@testing-library/react'
import { useCapture } from '@/lib/capture/useCapture'
import { setTestAuth } from '@/__tests__/helpers/auth'

vi.mock('@/lib/auth/AuthProvider', async () => (await import('@/__tests__/helpers/auth')).authProviderMock)
import { Upload } from 'tus-js-client'
vi.mock('tus-js-client', () => ({ Upload: vi.fn() }))
import { runCaptureUpload } from '@/lib/capture/upload'
import { createCaptureSubmission, abandonCaptureSubmission } from '@/lib/capture/submission'
import { AccountChangedError, SIGN_IN_UNCONFIRMED_MESSAGE } from '@/lib/auth/account-boundary'
import { CAPTURE_TRANSFER_FAILED_MESSAGE } from '@/lib/capture/storageTransfer'
import { getAccessToken } from '@/infra/workos/access-token'

vi.mock('@/infra/workos/access-token', () => ({ getAccessToken: vi.fn(async () => 'token'), notifyAccountChanged: vi.fn() }))
const remove = vi.fn()
const deleteRequest = vi.fn(async (_id: string, _userId: string): Promise<void> => {})
vi.mock('@/lib/transcripts/delete-client', () => ({ deleteTranscriptRequest: (id: string, userId: string) => deleteRequest(id, userId) }))
const upload = vi.fn(async () => ({ error: null as null | { message: string } }))
const NOT_STORED = { data: null, error: { message: 'Object not found', code: 'NoSuchKey' } }
const info = vi.fn(async (_path: string): Promise<{ data: { size?: number | null } | null; error: { message: string } | null }> => NOT_STORED)
let row: { id: string; user_id: string; upload_intent_id: string; source_object_key: string | null; project_id: string | null; title: string } | null
const read = vi.fn(async () => ({ data: row, error: null as null | { message: string } }))
// A gone row is "not found", as link_transcript_source answers.
const linkRow = async (patch: { source_object_key: string; title?: string }) => {
  if (!row) return { data: null, error: { code: 'SP001', message: 'transcript not found' } as null | { code?: string; message: string } }
  Object.assign(row, patch)
  return { data: null, error: null as null | { code?: string; message: string } }
}
const link = vi.fn(linkRow)
type LinkArgs = { p_transcript_id: string; p_key: string; p_title?: string; p_expected_title?: string }
// link_transcript_source, seen by the tests as the row patch it makes.
const rpc = vi.fn((_name: string, args: LinkArgs) => ({
  abortSignal: () => link({ source_object_key: args.p_key, ...(args.p_title !== undefined ? { title: args.p_title } : {}) }),
}))
vi.mock('@/infra/supabase/client', () => ({ createClientForUser: () => ({
  storage: { from: () => ({ upload, remove, info }) },
  rpc,
  from: () => ({ select: () => ({ eq: () => ({ abortSignal: () => ({ maybeSingle: read }) }) }) }),
}) }))
const fetchMock = vi.fn()
let file: File
let context: ReturnType<typeof createCaptureSubmission>
const response = (status: number, body: unknown) => ({ ok: status < 400, status,
  json: async () => body, clone: () => response(status, body) })
function createResponse(extra = {}) { return response(200, { transcript: { id: 'p1' }, storagePath: 'u/p1/rec.webm', sourceObjectKey: null, deduped: false, ...extra }) }
function run(extra = {}) { return runCaptureUpload(file, 'Title', [], { userId: 'u', uploadIntentId: context.uploadIntentId, submission: context, ...extra }) }
async function flush() { for (let i = 0; i < 25; i++) await Promise.resolve() }

beforeEach(() => {
  vi.clearAllMocks()
  setTestAuth({ userId: 'u', ready: true })
  file = new File([new Uint8Array(16)], 'rec.webm', { type: 'audio/webm' })
  context = createCaptureSubmission('u', 'intent-1', file, 'recording')
  row = { id: 'p1', user_id: 'u', upload_intent_id: 'intent-1', source_object_key: null, project_id: null, title: 'Title' }
  read.mockReset().mockImplementation(async () => ({ data: row, error: null }))
  link.mockReset().mockImplementation(linkRow)
  upload.mockReset().mockResolvedValue({ error: null })
  info.mockReset().mockResolvedValue(NOT_STORED)
  deleteRequest.mockReset().mockResolvedValue(undefined)
  vi.mocked(getAccessToken).mockReset().mockResolvedValue('token')
  fetchMock.mockReset().mockResolvedValueOnce(createResponse()).mockResolvedValue(response(200, { jobId: 'j1' }))
  global.fetch = fetchMock
})
afterEach(() => {
  vi.useRealTimers()
  // Drops a test's own override, so a failed offline test can't leave later ones offline.
  Reflect.deleteProperty(navigator, 'onLine')
})

test('required intent keys both create and start; own unlinked object may be replaced', async () => {
  expect(await run()).toMatchObject({ kind: 'success', outcome: 'started' })
  expect(JSON.parse(fetchMock.mock.calls[0][1].body).upload_intent_id).toBe('intent-1')
  expect(new Headers(fetchMock.mock.calls[1][1].headers).get('x-idempotency-key')).toBe('start:intent-1')
  expect(upload).toHaveBeenCalledWith('u/p1/rec.webm', file, expect.objectContaining({ upsert: true }))
})
describe('when an earlier attempt already stored a copy', () => {
  beforeEach(() => {
    fetchMock.mockReset().mockResolvedValueOnce(createResponse({ deduped: true })).mockResolvedValue(response(200, { jobId: 'j1' }))
  })
  test.each([['longer', 40], ['as long', 16]])('one that is %s is linked, and nothing is sent', async (_, size) => {
    info.mockResolvedValue({ data: { size }, error: null })
    expect(await run()).toMatchObject({ kind: 'success', outcome: 'started' })
    expect(info).toHaveBeenCalledWith('u/p1/rec.webm')
    expect(upload).not.toHaveBeenCalled()
    expect(row?.source_object_key).toBe('u/p1/rec.webm')
  })
  test('a shorter one makes way for the longer', async () => {
    info.mockResolvedValue({ data: { size: 8 }, error: null })
    expect(await run()).toMatchObject({ kind: 'success', outcome: 'started' })
    expect(upload).toHaveBeenCalledTimes(1)
  })
  test.each([
    ['the check fails', { data: null, error: { message: 'down' } }],
    ['its size is missing', { data: {}, error: null }],
    ['its size is empty', { data: { size: null }, error: null }],
  ])('nothing is sent over it when %s', async (_, answer) => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    info.mockResolvedValue(answer)
    expect(await run()).toMatchObject({ kind: 'failure', message: expect.stringContaining('Your audio is kept') })
    expect(upload).not.toHaveBeenCalled(); expect(link).not.toHaveBeenCalled()
    logged.mockRestore()
  })
})
test('a small file with a wrong reported type uploads, and retries, with the type its name gives', async () => {
  file = new File([new Uint8Array(16)], 'rec.webm', { type: 'application/octet-stream' })
  context = createCaptureSubmission('u', 'intent-1', file, 'file')
  upload.mockResolvedValueOnce({ error: { message: 'offline' } })
  expect(await run()).toMatchObject({ kind: 'failure' })
  expect(await run()).toMatchObject({ kind: 'success', outcome: 'started' })
  const sent = (upload.mock.calls as unknown as [string, File][]).map(([, sentFile]) => sentFile.type)
  expect(sent).toEqual(['video/webm', 'video/webm'])
})
test('retry retains canonical row and warning without replaying create', async () => {
  fetchMock.mockReset().mockResolvedValueOnce(createResponse({ warning: 'project_missing' })).mockResolvedValue(response(200, { jobId: 'j1' }))
  upload.mockResolvedValueOnce({ error: { message: 'offline' } })
  expect(await run({ projectId: 'deleted-project' })).toMatchObject({ kind: 'failure' })
  expect(context.canonical?.id).toBe('p1')
  expect(deleteRequest).not.toHaveBeenCalled()
  expect(await run()).toMatchObject({ kind: 'success', warning: 'project_missing' })
  expect(fetchMock.mock.calls.filter(([url]) => url === '/api/transcripts')).toHaveLength(1)
})
test('a removed transcript takes its project_missing warning with it', async () => {
  fetchMock.mockReset().mockResolvedValueOnce(createResponse({ warning: 'project_missing' }))
  row = null
  expect(await run({ projectId: 'deleted-project' })).toMatchObject({ kind: 'failure' })
  row = { id: 'p1', user_id: 'u', upload_intent_id: 'intent-1', source_object_key: null, project_id: 'valid-project', title: 'Title' }
  fetchMock.mockResolvedValueOnce(createResponse()).mockResolvedValue(response(200, { jobId: 'j1' }))
  const result = await run({ projectId: 'valid-project' })
  expect(result).toMatchObject({ kind: 'success', outcome: 'started' })
  expect(result).toHaveProperty('warning', undefined)
})
test('lost create response replays same intent while ID is unknown', async () => {
  fetchMock.mockReset().mockRejectedValueOnce(new Error('lost')).mockResolvedValueOnce(createResponse({ deduped: true })).mockResolvedValue(response(200, {}))
  expect(await run()).toMatchObject({ kind: 'failure' })
  expect(context.canonical).toBeUndefined()
  expect(await run()).toMatchObject({ kind: 'success', transcriptId: 'p1', outcome: 'started' })
  expect(fetchMock.mock.calls.slice(0, 2).map(([, init]) => JSON.parse(init.body).upload_intent_id)).toEqual(['intent-1', 'intent-1'])
})
test('known-ID read failure retains identity and does not create or send bytes', async () => {
  context.canonical = { id: 'p1', path: 'u/p1/rec.webm', pageOwned: true }
  read.mockResolvedValueOnce({ data: null, error: { message: 'read failed' } })
  expect(await run()).toMatchObject({ kind: 'failure', message: expect.stringContaining('Could not check the transcript') })
  expect(context.canonical.id).toBe('p1'); expect(upload).not.toHaveBeenCalled(); expect(fetchMock).not.toHaveBeenCalled()
})
test.each(['file', 'recording'] as const)('known-ID disappearance stops %s, next explicit Retry may create', async source => {
  context.source = source; context.canonical = { id: 'p1', path: 'u/p1/rec.webm', pageOwned: true }
  row = null
  expect(await run()).toMatchObject({ kind: 'failure' })
  expect(fetchMock).not.toHaveBeenCalled(); expect(context.canonical).toBeUndefined()
  expect(context.uploadIntentId === 'intent-1').toBe(source === 'recording')
})
test('already linked expected media never receives bytes', async () => {
  context.canonical = { id: 'p1', path: 'u/p1/rec.webm', pageOwned: false }
  row!.source_object_key = 'u/p1/rec.webm'; fetchMock.mockReset().mockResolvedValue(response(200, {}))
  expect(await run()).toMatchObject({ kind: 'success' }); expect(upload).not.toHaveBeenCalled(); expect(rpc).not.toHaveBeenCalled()
})
test('a different linked key is a conflict, no overwrite or start', async () => {
  row!.source_object_key = 'u/p1/different.webm'
  const result = await run()
  expect(result).toMatchObject({ kind: 'failure', message: expect.stringContaining('different media') })
  expect(result).toHaveProperty('message', expect.not.stringContaining('Delete that transcript'))
  expect(upload).not.toHaveBeenCalled(); expect(fetchMock).toHaveBeenCalledTimes(1)
})
test('foreign row is refused before bytes', async () => {
  row!.user_id = 'other'
  expect(await run()).toMatchObject({ kind: 'failure', message: expect.stringContaining('account changed') })
  expect(upload).not.toHaveBeenCalled()
})
test.each([false, true])('recovered title applies to unlinked row including dedup=%s', async deduped => {
  fetchMock.mockReset().mockResolvedValueOnce(createResponse({ deduped })).mockResolvedValue(response(200, {}))
  expect(await run({ recoveredTitle: 'Edited recovery title' })).toMatchObject({ kind: 'success' })
  expect(rpc).toHaveBeenCalledWith('link_transcript_source', { p_transcript_id: 'p1', p_key: 'u/p1/rec.webm',
    p_title: 'Edited recovery title', p_expected_title: 'Title' })
})
test('lost link response reconciles same source without cleanup', async () => {
  link.mockImplementationOnce(async patch => { row!.source_object_key = patch.source_object_key; return { data: null, error: { message: 'response lost' } } })
  expect(await run()).toMatchObject({ kind: 'success' }); expect(remove).not.toHaveBeenCalled(); expect(deleteRequest).not.toHaveBeenCalled()
})
test.each(['file', 'recording'] as const)('uncertain %s link retains its deletion guard and explains manual cleanup', async source => {
  context.source = source
  link.mockResolvedValueOnce({ data: null, error: { message: 'response lost' } })
  expect(await run()).toMatchObject({
    kind: 'failure',
    message: expect.stringContaining('Delete that transcript in Library to remove its uploaded audio.'),
  })
  expect(context.linkingBegan).toBe(true)
  abandonCaptureSubmission(context); await flush(); expect(deleteRequest).not.toHaveBeenCalled()
})
test('project-deleting failure retains audio and never deletes potentially linked media', async () => {
  link.mockResolvedValueOnce({ data: null, error: { code: 'PJ002', message: 'deleting' } })
  expect(await run()).toMatchObject({ kind: 'failure', message: expect.stringContaining('That project is being deleted.') })
  expect(remove).not.toHaveBeenCalled(); expect(deleteRequest).not.toHaveBeenCalled()
})
test('an account change during linking never adds old-account cleanup guidance', async () => {
  link.mockResolvedValueOnce({ data: null, error: new AccountChangedError() })
  const result = await run()
  expect(result).toEqual({ kind: 'failure', message: new AccountChangedError().message })
  expect(deleteRequest).not.toHaveBeenCalled()
})
test('a start response loss is saved_status_unknown, no deletion', async () => {
  fetchMock.mockReset().mockResolvedValueOnce(createResponse()).mockRejectedValueOnce(new Error('lost'))
  expect(await run()).toMatchObject({ kind: 'success', outcome: 'saved_status_unknown' })
  expect(deleteRequest).not.toHaveBeenCalled()
})
test('errored start stays keyed, saved media needs explicit library Transcribe', async () => {
  fetchMock.mockReset().mockResolvedValueOnce(createResponse()).mockResolvedValue(response(409, { error: 'job error' }))
  expect(await run()).toMatchObject({ kind: 'success', outcome: 'saved_needs_retry' }); expect(fetchMock).toHaveBeenCalledTimes(2)
})
test('account refusal before start preserves known save', async () => {
  vi.mocked(getAccessToken).mockResolvedValueOnce('token').mockResolvedValueOnce('token').mockRejectedValueOnce(new AccountChangedError())
  expect(await run()).toMatchObject({ kind: 'success', outcome: 'saved_needs_retry' }); expect(deleteRequest).not.toHaveBeenCalled()
})
test('cancel gate stays closed after transfer; deadlines use their own signals', async () => {
  const cancel = new AbortController()
  expect(await run({ signal: cancel.signal, onTransferPhase: (phase: string) => { if (phase === 'linking') cancel.abort() } })).toMatchObject({ kind: 'success' })
  expect(fetchMock.mock.calls[1][1].signal.aborted).toBe(false)
})
test('recording Cancel followed by immediate Retry keeps row and claim identity, no delete', async () => {
  const cancel = new AbortController()
  upload.mockImplementationOnce(async () => { cancel.abort(); return { error: null } })
  expect(await run({ signal: cancel.signal })).toMatchObject({ kind: 'failure', message: 'Upload canceled.' })
  const canonical = context.canonical
  expect(await run()).toMatchObject({ kind: 'success' }); expect(context.canonical).toBe(canonical)
  expect(deleteRequest).not.toHaveBeenCalled(); expect(fetchMock.mock.calls.filter(([u]) => u === '/api/transcripts')).toHaveLength(1)
})
test('page-owned dedup file abandonment deletes in background; same File new intent is independent', async () => {
  context.source = 'file'; fetchMock.mockReset().mockResolvedValueOnce(createResponse({ deduped: true }))
  upload.mockResolvedValueOnce({ error: { message: 'failed' } }); await run()
  let release!: () => void
  deleteRequest.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve }))
  abandonCaptureSubmission(context); await flush()
  expect(deleteRequest).toHaveBeenCalledWith('p1', 'u')
  const next = createCaptureSubmission('u', 'new-intent', file, 'file')
  expect(next.uploadIntentId).not.toBe(context.uploadIntentId); expect(next.abandoned).toBe(false)
  release(); await flush(); expect(next.canonical).toBeUndefined()
})
test('reloaded recording dedup row is not page owned for Discard cleanup', async () => {
  fetchMock.mockReset().mockResolvedValueOnce(createResponse({ deduped: true }))
  upload.mockResolvedValueOnce({ error: { message: 'failed' } }); await run()
  abandonCaptureSubmission(context); await flush(); expect(deleteRequest).not.toHaveBeenCalled()
})
test('create timeout is not Cancel and retains intent for replay', async () => {
  vi.useFakeTimers(); fetchMock.mockReset().mockImplementation(() => new Promise(() => {}))
  const pending = run(); await vi.advanceTimersByTimeAsync(60_000)
  expect(await pending).toMatchObject({ kind: 'failure', message: expect.stringContaining('timed out') })
  expect(context.uploadIntentId).toBe('intent-1'); expect(deleteRequest).not.toHaveBeenCalled()
})
test('link timeout reconciles, never deletes on timeout', async () => {
  vi.useFakeTimers(); link.mockImplementationOnce(() => new Promise(() => {}))
  const pending = run(); await vi.advanceTimersByTimeAsync(60_000)
  expect(await pending).toMatchObject({ kind: 'failure', message: expect.stringContaining('timed out') })
  expect(context.linkingBegan).toBe(true); expect(deleteRequest).not.toHaveBeenCalled()
})
test('start timeout after dispatch is saved_status_unknown', async () => {
  vi.useFakeTimers(); fetchMock.mockReset().mockResolvedValueOnce(createResponse()).mockImplementationOnce(() => new Promise(() => {}))
  const pending = run(); await vi.advanceTimersByTimeAsync(60_000)
  expect(await pending).toMatchObject({ kind: 'success', outcome: 'saved_status_unknown' })
})
test('same-tick submissions are single flight', async () => {
  let release!: () => void; upload.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve({ error: null }) }))
  const first = run(); await flush(); expect(await run()).toMatchObject({ kind: 'failure', message: expect.stringContaining('already running') })
  release(); await first; expect(upload).toHaveBeenCalledTimes(1)
})


test('Cancel during create still honors a response confirming saved media without starting', async () => {
  const cancel = new AbortController()
  fetchMock.mockReset().mockImplementationOnce(async () => {
    cancel.abort()
    return createResponse({ sourceObjectKey: 'u/p1/rec.webm', deduped: true })
  })
  expect(await run({ signal: cancel.signal })).toMatchObject({ kind: 'success', outcome: 'saved_needs_retry' })
  expect(upload).not.toHaveBeenCalled(); expect(fetchMock).toHaveBeenCalledTimes(1)
  expect(deleteRequest).not.toHaveBeenCalled()
})


test('2xx start succeeds without waiting for its unreadable response body', async () => {
  const json = vi.fn(() => new Promise(() => {}))
  fetchMock.mockReset().mockResolvedValueOnce(createResponse()).mockResolvedValueOnce({ ok: true, status: 200, json })
  expect(await run()).toMatchObject({ kind: 'success', outcome: 'started' })
  expect(json).not.toHaveBeenCalled()
})
test.each([400, 500])('create refusal %s distinguishes definite rejection from ambiguous server error', async status => {
  fetchMock.mockReset().mockResolvedValueOnce(response(status, { error: 'create refused' }))
  expect(await run()).toMatchObject({ kind: 'failure' })
  expect(context.createMayExist).toBe(status === 500)
  expect(Boolean(context.metadata)).toBe(status === 500)
  expect(deleteRequest).not.toHaveBeenCalled()
})


test.each([false, true])('confirmed disappearance after transfer sweeps its old folder (sweep fails: %s)', async failed => {
  upload.mockImplementationOnce(async () => { row = null; return { error: null } })
  link.mockResolvedValueOnce({ data: null, error: { code: 'PGRST116', message: 'raw PostgREST error' } })
  if (failed) deleteRequest.mockRejectedValueOnce(new Error('sweep failed'))
  expect(await run()).toMatchObject({ kind: 'failure', message: expect.stringContaining('The transcript was removed.') })
  expect(deleteRequest).toHaveBeenCalledWith('p1', 'u')
  expect(context.canonical).toBeUndefined()
  expect(context.uploadIntentId).toBe('intent-1')
})
test('a post-link absence read failure retains canonical media and does not sweep', async () => {
  link.mockResolvedValueOnce({ data: null, error: { code: 'PGRST116', message: 'raw PostgREST error' } })
  read.mockResolvedValueOnce({ data: row, error: null }).mockResolvedValueOnce({ data: null, error: { message: '<html>database failure</html>' } })
  const result = await run()
  expect(result).toMatchObject({ kind: 'failure', message: expect.stringContaining('could not be confirmed') })
  expect(result.message).not.toContain('PostgREST'); expect(result.message).not.toContain('<html>')
  expect(context.canonical).toBeDefined(); expect(context.linkingBegan).toBe(true)
  expect(deleteRequest).not.toHaveBeenCalled()
})
const notJson = (status: number) => ({ ok: false, status, json: async () => { throw new SyntaxError("Unexpected token '<'") }, clone() { return this } })
const START_FAILED = "Couldn't start transcription. Your audio was saved. Retry transcription from the Transcripts page."

describe("only our own sentences reach the person", () => {
  let logged: MockInstance
  beforeEach(() => { logged = vi.spyOn(console, 'error').mockImplementation(() => {}) })
  afterEach(() => logged.mockRestore())

  test.each([
    ['a dropped connection', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['a server error', async () => response(500, { error: 'duplicate key value violates unique constraint' })],
    ['a refusal', async () => response(400, { error: 'Invalid input: expected string' })],
    ['a page that is not JSON', async () => notJson(502)],
    ['an answer without a transcript', async () => response(200, {})],
  ])('create: %s', async (_case, answer) => {
    fetchMock.mockReset().mockImplementationOnce(answer)
    expect(await run()).toEqual({ kind: 'failure', message: CAPTURE_TRANSFER_FAILED_MESSAGE })
    expect(logged).toHaveBeenCalled()
  })

  test.each([
    ['a server error', async () => response(500, { error: 'relation "jobs" does not exist' }), START_FAILED],
    ['a page that is not JSON', async () => notJson(502), START_FAILED],
    ['too many starts', async () => response(429, { unexpected: ['shape'] }),
      'Too many transcriptions were started. Try again later. Your audio was saved. Retry transcription from the Transcripts page.'],
  ])('start: %s', async (_case, answer, message) => {
    fetchMock.mockReset().mockResolvedValueOnce(createResponse()).mockImplementationOnce(answer)
    expect(await run()).toMatchObject({ kind: 'success', outcome: 'saved_needs_retry', message })
    expect(logged).toHaveBeenCalled()
  })

  test('start: a dropped connection leaves the status unknown', async () => {
    fetchMock.mockReset().mockResolvedValueOnce(createResponse()).mockRejectedValueOnce(new TypeError('Failed to fetch'))
    expect(await run()).toMatchObject({ kind: 'success', outcome: 'saved_status_unknown',
      message: "Couldn't start transcription. Your audio was saved. Transcription status is unknown; check Transcripts before retrying." })
  })

  test('a storage failure keeps its cause for the console', async () => {
    const cause = { message: 'new row violates row-level security policy', status: 403 }
    upload.mockResolvedValueOnce({ error: cause })
    expect(await run()).toEqual({ kind: 'failure', message: CAPTURE_TRANSFER_FAILED_MESSAGE })
    expect(logged).toHaveBeenCalledWith(expect.any(String), cause)
  })

  test('an unconfirmed sign-in is explained', async () => {
    vi.mocked(getAccessToken).mockRejectedValueOnce(new Error(SIGN_IN_UNCONFIRMED_MESSAGE))
    expect(await run()).toEqual({ kind: 'failure', message: SIGN_IN_UNCONFIRMED_MESSAGE })
  })
})
test.each(['known', 'create'] as const)('server-prepared M4A on %s identity skips bytes and replays original start key', async mode => {
  const prepared = 'u/p1/11111111-2222-4333-8444-555555555555.m4a'
  if (mode === 'known') { context.canonical = { id: 'p1', path: 'u/p1/rec.webm', pageOwned: true }; row!.source_object_key = prepared; fetchMock.mockReset().mockResolvedValue(response(200, {})) }
  else fetchMock.mockReset().mockResolvedValueOnce(createResponse({ sourceObjectKey: prepared })).mockResolvedValue(response(200, {}))
  expect(await run()).toMatchObject({ kind: 'success', outcome: 'started' })
  expect(upload).not.toHaveBeenCalled(); expect(context.linkingBegan).toBe(true)
  expect(new Headers(fetchMock.mock.calls.at(-1)![1].headers).get('x-idempotency-key')).toBe('start:intent-1')
})
test('observing an unrelated linked key also prevents destructive abandonment', async () => {
  row!.source_object_key = 'u/another-transcript/11111111-2222-4333-8444-555555555555.m4a'
  await run(); abandonCaptureSubmission(context); await flush()
  expect(context.linkingBegan).toBe(true); expect(deleteRequest).not.toHaveBeenCalled(); expect(upload).not.toHaveBeenCalled()
})
test('recovered title matching canonical title is not sent with the link', async () => {
  row!.title = 'Edited recovery title'
  await run({ recoveredTitle: 'Edited recovery title' })
  expect(rpc).toHaveBeenCalledWith('link_transcript_source', { p_transcript_id: 'p1', p_key: 'u/p1/rec.webm' })
})
test('an unedited recovered Save preserves an external canonical rename', async () => {
  row!.title = 'Renamed elsewhere'
  await run()
  expect(rpc).toHaveBeenCalledWith('link_transcript_source', { p_transcript_id: 'p1', p_key: 'u/p1/rec.webm' })
  expect(row!.title).toBe('Renamed elsewhere')
})


test.each([false, true])('TUS transfer followed by confirmed row disappearance sweeps (failure: %s)', async failed => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321'
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon'
  Object.defineProperty(file, 'size', { value: 7 * 1024 * 1024 })
  vi.mocked(Upload).mockImplementation((function (_file: File, options: NonNullable<ConstructorParameters<typeof Upload>[1]>) { return {
    options, url: null, abort: vi.fn(async () => {}), start: () => {
      row = null
      options.onAfterResponse?.({ getMethod: () => 'PATCH' } as never,
        { getStatus: () => 204, getHeader: () => String(file.size) } as never)
      options.onSuccess?.({} as never)
    },
  } }) as never)
  if (failed) deleteRequest.mockRejectedValueOnce(new Error('sweep failed'))
  expect(await run()).toMatchObject({ kind: 'failure', message: expect.stringContaining('The transcript was removed.') })
  expect(deleteRequest).toHaveBeenCalledWith('p1', 'u')
  expect(context.canonical).toBeUndefined(); expect(upload).not.toHaveBeenCalled()
})


test('a wrapped account refusal during TUS row recheck is not retried or hidden by generic database copy', async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321'
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon'
  Object.defineProperty(file, 'size', { value: 7 * 1024 * 1024 })
  read.mockResolvedValueOnce({ data: row, error: null })
    .mockResolvedValueOnce({ data: null, error: new AccountChangedError() })
  vi.mocked(Upload).mockImplementation((function (_file: File, options: NonNullable<ConstructorParameters<typeof Upload>[1]>) { return {
    options, url: null, abort: vi.fn(async () => {}), start: () => {
      void Promise.resolve(options.onBeforeRequest?.({ getMethod: () => 'PATCH', setHeader: vi.fn() } as never))
        .catch(error => {
          expect(options.onShouldRetry?.(error, 0, options)).toBe(false)
          options.onError?.(error)
        })
    },
  } }) as never)
  expect(await run()).toMatchObject({ kind: 'failure', message: expect.stringContaining('account changed') })
  expect(deleteRequest).not.toHaveBeenCalled()
})


test.each([false, true])('retry confirms gone row after failed absence read, sweeps old folder (failure: %s)', async failed => {
  upload.mockImplementationOnce(async () => { row = null; return { error: null } })
  link.mockResolvedValueOnce({ data: null, error: { code: 'PGRST116', message: 'no row' } })
  const original = row
  read.mockResolvedValueOnce({ data: original, error: null })
    .mockResolvedValueOnce({ data: null, error: { message: 'absence read failed' } })
  expect(await run()).toMatchObject({ kind: 'failure' })
  expect(context.canonical?.id).toBe('p1')
  expect(context.linkingBegan).toBe(true)
  expect(deleteRequest).not.toHaveBeenCalled()
  if (failed) deleteRequest.mockRejectedValueOnce(new Error('sweep failed'))
  const retried = await run()
  expect(retried).toMatchObject({ kind: 'failure', message: expect.stringContaining('The transcript was removed.') })
  if (failed) expect(retried.message).toContain('cleanup could not be confirmed')
  expect(deleteRequest).toHaveBeenCalledWith('p1', 'u')
  expect(context.canonical).toBeUndefined()
  expect(context.uploadIntentId).toBe('intent-1')
  expect(fetchMock.mock.calls.filter(([url]) => url === '/api/transcripts')).toHaveLength(1)
})

test('Cancel during create sweeps a late unlinked page-owned file row exactly once', async () => {
  context.source = 'file'
  const created = Promise.withResolvers<ReturnType<typeof createResponse>>()
  let requestSignal!: AbortSignal
  fetchMock.mockReset().mockImplementationOnce((_url, init) => new Promise((resolve, reject) => {
    requestSignal = init.signal
    const abort = () => reject(new DOMException('aborted', 'AbortError'))
    requestSignal.addEventListener('abort', abort, { once: true })
    created.promise.then(value => { requestSignal.removeEventListener('abort', abort); resolve(value) }, reject)
  }))
  const pending = run(); await flush()
  abandonCaptureSubmission(context)
  expect(requestSignal.aborted).toBe(false)
  expect(deleteRequest).not.toHaveBeenCalled()
  created.resolve(createResponse()); await pending; await flush()
  expect(upload).not.toHaveBeenCalled()
  expect(deleteRequest).toHaveBeenCalledTimes(1)
  expect(deleteRequest).toHaveBeenCalledWith('p1', 'u')
  abandonCaptureSubmission(context); await flush()
  expect(deleteRequest).toHaveBeenCalledTimes(1)
})

test('offline settles create ambiguity, retains intent, and explicit Retry replays create', async () => {
  const late = Promise.withResolvers<ReturnType<typeof createResponse>>()
  fetchMock.mockReset().mockReturnValueOnce(late.promise).mockResolvedValueOnce(createResponse()).mockResolvedValue(response(200, {}))
  const pending = run(); await flush()
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
  window.dispatchEvent(new Event('offline'))
  expect(await pending).toMatchObject({ kind: 'failure', message: expect.stringContaining('offline') })
  expect(context.createMayExist).toBe(true)
  expect(upload).not.toHaveBeenCalled()
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
  window.dispatchEvent(new Event('online')); late.resolve(createResponse()); await flush()
  expect(fetchMock).toHaveBeenCalledTimes(1)
  expect(context.canonical).toBeUndefined()
  expect(await run()).toMatchObject({ kind: 'success' })
  expect(fetchMock.mock.calls.slice(0, 2).map(([, options]) => JSON.parse(options.body).upload_intent_id)).toEqual(['intent-1', 'intent-1'])
})


test.each(['single_transfer', 'linking'] as const)('real pipeline refuses creating-era Cancel after entering %s before render', async phase => {
  const created = Promise.withResolvers<ReturnType<typeof createResponse>>()
  fetchMock.mockReset().mockImplementationOnce((_url, init) => {
    row!.upload_intent_id = JSON.parse(init.body).upload_intent_id
    return created.promise
  }).mockResolvedValue(response(200, {}))
  const { result } = renderHook(() => useCapture())
  let pending!: ReturnType<typeof result.current.upload>
  act(() => { pending = result.current.upload(file, 'Title', []) })
  const creatingCancel = result.current.cancel
  expect(result.current.phase).toBe('creating')
  if (phase === 'single_transfer') upload.mockImplementationOnce(async () => {
    creatingCancel()
    expect(deleteRequest).not.toHaveBeenCalled()
    return { error: null }
  })
  else link.mockImplementationOnce(async patch => {
    creatingCancel()
    Object.assign(row!, patch)
    return { data: null, error: null }
  })
  await act(async () => {
    created.resolve(createResponse())
    expect(await pending).toMatchObject({ transcriptId: 'p1', outcome: 'started' })
  })
  expect(deleteRequest).not.toHaveBeenCalled()
  expect(row!.source_object_key).toBe('u/p1/rec.webm')
  expect(fetchMock.mock.calls.filter(([url]) => url.endsWith('/start'))).toHaveLength(1)
})

test.each([false, true])('token preflight failure sends nothing and preserves prior ambiguity: %s', async ambiguous => {
  context.createMayExist = ambiguous
  vi.mocked(getAccessToken).mockRejectedValueOnce(new Error('Token unavailable'))
  expect(await run()).toMatchObject({ kind: 'failure', message: CAPTURE_TRANSFER_FAILED_MESSAGE })
  expect(fetchMock).not.toHaveBeenCalled()
  expect(context.createMayExist).toBe(ambiguous)
  expect(Boolean(context.metadata)).toBe(ambiguous)
})

test('a definite new create refusal cannot disprove an earlier ambiguous insert', async () => {
  context.createMayExist = true
  fetchMock.mockReset().mockResolvedValueOnce(response(403, { error: 'Forbidden' }))
  await run()
  expect(context.createMayExist).toBe(true)
  expect(context.metadata).toBeDefined()
})

test.each(['recording', 'caller signal', 'offline', 'deadline'] as const)('dispatched create still aborts on %s after file-detachment change', async reason => {
  vi.useFakeTimers()
  let requestSignal!: AbortSignal
  fetchMock.mockReset().mockImplementationOnce((_url, init) => new Promise((_resolve, reject) => {
    requestSignal = init.signal
    requestSignal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true })
  }))
  context.source = reason === 'recording' ? 'recording' : 'file'
  const cancel = new AbortController()
  const pending = run({ signal: cancel.signal }); await flush()
  expect(requestSignal.aborted).toBe(false)
  if (reason === 'deadline') {
    abandonCaptureSubmission(context)
    expect(requestSignal.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(60_000)
  } else if (reason === 'offline') {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
    window.dispatchEvent(new Event('offline'))
  } else cancel.abort()
  expect(await pending).toMatchObject({ kind: 'failure' })
  expect(requestSignal.aborted).toBe(true)
  expect(deleteRequest).not.toHaveBeenCalled()
  expect(upload).not.toHaveBeenCalled()
})

test.each([false, true])('offline start keeps saved guidance without requesting reupload (dispatched: %s)', async dispatched => {
  if (dispatched) {
    fetchMock.mockReset().mockResolvedValueOnce(createResponse()).mockImplementationOnce((_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true })
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
      window.dispatchEvent(new Event('offline'))
    }))
  }
  const result = await run({ onTransferPhase: (phase: string) => {
    if (!dispatched && phase === 'starting') {
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
    }
  } })
  expect(result).toMatchObject({ kind: 'success', outcome: dispatched ? 'saved_status_unknown' : 'saved_needs_retry' })
  expect(result.message).toContain("You're offline. Your audio was saved.")
  expect(result.message).not.toContain('retry the upload')
  expect(deleteRequest).not.toHaveBeenCalled()
})


test('real hook keeps fields editable after token preflight refuses without dispatch', async () => {
  vi.mocked(getAccessToken).mockRejectedValueOnce(new Error('Token unavailable'))
  const { result } = renderHook(() => useCapture())
  await act(async () => { expect(await result.current.upload(file, 'Title', [])).toBeNull() })
  expect(fetchMock).not.toHaveBeenCalled()
  expect(result.current).toMatchObject({ fieldsLocked: false, hasRetry: true, error: CAPTURE_TRANSFER_FAILED_MESSAGE })
})


test('create preserves project, key terms, engine options and shortened filename fallback title', async () => {
  file = new File(['audio'], 'a'.repeat(TEXT_LIMITS.transcriptTitle + 30) + '.webm', { type: 'audio/webm' })
  context = createCaptureSubmission('u', 'intent-1', file, 'file')
  // Stop after create; this test verifies the public request body, not a destination fixture.
  fetchMock.mockReset().mockResolvedValueOnce(response(503, {}))
  const options = { ...DEFAULT_TRANSCRIPTION_OPTIONS, language: 'fr' as const, mask_profanity: true }
  await runCaptureUpload(file, '', ['alpha', 'beta'], { userId: 'u', uploadIntentId: 'intent-1', submission: context,
    projectId: 'project-1', transcriptionOptions: options })
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
    capture_source: 'file', project_id: 'project-1', key_terms: ['alpha', 'beta'], transcription_options: options,
    title: 'a'.repeat(TEXT_LIMITS.transcriptTitle - 1) + '…',
  })
})

test('a retry sends the day the recording started, not the day of the retry', async () => {
  fetchMock.mockReset().mockResolvedValue(response(503, {}))
  const submit = (meetingDate: string) => runCaptureUpload(file, 'Title', [], { userId: 'u', uploadIntentId: 'intent-1',
    submission: context, meetingDate })
  await submit('2026-05-04')
  await submit('2026-05-06')
  expect(fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body).meeting_date)).toEqual(['2026-05-04', '2026-05-04'])
})

test.each(['refused', 'unknown'] as const)('project_missing survives saved outcome %s', async mode => {
  fetchMock.mockReset().mockResolvedValueOnce(createResponse({ warning: 'project_missing' }))
  if (mode === 'refused') fetchMock.mockResolvedValueOnce(response(503, {}))
  else fetchMock.mockRejectedValueOnce(new Error('response lost'))
  expect(await run()).toMatchObject({ kind: 'success', warning: 'project_missing',
    outcome: mode === 'refused' ? 'saved_needs_retry' : 'saved_status_unknown' })
})

test.each([false, true])('unmount with file submission never deletes (active: %s)', async active => {
  let requestSignal!: AbortSignal
  if (active) fetchMock.mockReset().mockImplementationOnce((_url, init) => new Promise((_resolve, reject) => {
    requestSignal = init.signal
    requestSignal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true })
  }))
  else {
    fetchMock.mockReset().mockImplementationOnce((_url, init) => {
      row!.upload_intent_id = JSON.parse(init.body).upload_intent_id
      return Promise.resolve(createResponse())
    })
    upload.mockResolvedValueOnce({ error: { message: 'network failed' } })
  }
  const { result, unmount } = renderHook(() => useCapture())
  let pending!: ReturnType<typeof result.current.upload>
  await act(async () => {
    pending = result.current.upload(file, 'Title', [])
    if (!active) await pending
    else await flush()
  })
  if (!active) expect(result.current.hasRetry).toBe(true)
  unmount()
  if (active) { expect(requestSignal.aborted).toBe(true); await pending }
  await flush()
  expect(deleteRequest).not.toHaveBeenCalled()
})


test('unmount during an active PUT with a known canonical row keeps the row and never links or deletes', async () => {
  const put = Promise.withResolvers<{ error: null }>()
  upload.mockImplementationOnce(() => put.promise)
  fetchMock.mockReset().mockImplementationOnce((_url, init) => {
    row!.upload_intent_id = JSON.parse(init.body).upload_intent_id
    return Promise.resolve(createResponse())
  })
  const { result, unmount } = renderHook(() => useCapture())
  let pending!: ReturnType<typeof result.current.upload>
  await act(async () => { pending = result.current.upload(file, 'Title', []); await flush() })
  expect(result.current.phase).toBe('single_transfer')
  unmount()
  put.resolve({ error: null }); await pending; await flush()
  expect(deleteRequest).not.toHaveBeenCalled()
  expect(rpc).not.toHaveBeenCalled()
  expect(row!.source_object_key).toBeNull()
})


test('gone-row file intent rotation also supports the UUID fallback', async () => {
  context.source = 'file'
  context.canonical = { id: 'p1', path: 'u/p1/rec.webm', pageOwned: true }
  read.mockResolvedValueOnce({ data: null, error: null })
  const original = crypto.randomUUID
  try {
    Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: undefined })
    expect(await run()).toMatchObject({ kind: 'failure', message: expect.stringContaining('The transcript was removed.') })
    expect(context.uploadIntentId).toMatch(/^[0-9a-f-]{36}$/)
    expect(context.uploadIntentId).not.toBe('intent-1')
    expect(fetchMock).not.toHaveBeenCalled()
  } finally { Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: original }) }
})
