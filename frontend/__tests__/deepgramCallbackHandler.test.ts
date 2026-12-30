/** @vitest-environment node */
import { beforeEach, describe, expect, type Mock, test, vi } from 'vitest'

/**
 * The Deepgram callback handler, against an in-memory database: the result the
 * receiving function stored is linked and handed off from that file, and a
 * failure fails its own job, with Inngest's retries. The rest it shares with
 * the other engines is tested in fetchingEngineCallback.test.ts and
 * engineResults.test.ts.
 */

import { InngestTestEngine } from '@inngest/test'
import { FakeAdmin, type Row } from './helpers/fakeAdmin'
import type { DeepgramCallbackData } from '@/contracts/events'

const mockAdmin: { db: FakeAdmin } = { db: new FakeAdmin() }
const mockUpload = vi.fn()
const mockRemove = vi.fn()

vi.mock('@/infra/supabase/admin', () => ({ createAdminClient: () => mockAdmin.db.asClient() }))
vi.mock('@/infra/supabase/transcription-results.server', async () => ({
  ...(await vi.importActual('@/infra/supabase/transcription-results.server')),
  uploadTranscriptionResult: (...a: unknown[]) => mockUpload(...a),
  removeTranscriptionResult: (...a: unknown[]) => mockRemove(...a),
}))

import { handleDeepgramCallback, onDeepgramCallbackFailure } from '@/lib/inngest/functions/handle-deepgram-callback'

const transcriptId = '11111111-1111-4111-8111-111111111111'
const userId = '22222222-2222-4222-8222-222222222222'
const jobId = '33333333-3333-4333-8333-333333333333'
const requestId = 'deepgram-request-1'
const resultKey = `${userId}/${transcriptId}/${jobId}.json.gz`
const names = { transcriptId, jobId, userId }
const stored: DeepgramCallbackData = { ...names, outcome: 'stored' }
const failed: DeepgramCallbackData = {
  ...names, outcome: 'failed', requestId, code: 'Bad Request', reason: 'Bad Request: failed to process audio: corrupt or unsupported data',
}
const tooLarge: DeepgramCallbackData = { ...names, outcome: 'too_large', requestId }

function setup(job: Partial<Row> | null = {}) {
  const db = new FakeAdmin()
  if (job) {
    db.tables.transcripts.push({ id: transcriptId, user_id: userId })
    db.tables.jobs.push({
      id: jobId, transcript_id: transcriptId, status: 'processing', engine_request_id: requestId, result_object_key: null, ...job,
    })
  }
  mockAdmin.db = db
}
const job = () => mockAdmin.db.rows('jobs')[0]
const send = vi.fn()
const wait = vi.fn()

async function run(event: DeepgramCallbackData = stored) {
  const out = await new InngestTestEngine({ function: handleDeepgramCallback }).execute({
    events: [{ name: 'deepgram/callback', data: event }],
    steps: [{ id: 'hand-off', handler: () => send() }, { id: 'let-the-start-be-saved', handler: () => wait() }],
  })
  return { ...out, sendEvent: out.ctx.step.sendEvent as unknown as Mock }
}
const handedOff = ['hand-off', {
  name: 'transcription/webhook', id: `transcription-webhook:${jobId}`, data: { transcriptId, jobId, requestId },
}]

beforeEach(() => {
  vi.resetAllMocks()
  setup()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
})

describe('a stored result', () => {
  test.each([
    ['not linked yet', null],
    ['linked by an attempt that was cut off', resultKey],
  ])('is handed off, %s, never uploading it again', async (_label, result_object_key) => {
    setup({ result_object_key })
    send.mockImplementation(() => expect(job().result_object_key).toBe(resultKey))

    const { result, sendEvent } = await run()

    expect(sendEvent).toHaveBeenCalledWith(...handedOff)
    expect(send).toHaveBeenCalledTimes(1)
    expect(mockUpload).not.toHaveBeenCalled()
    expect(result).toEqual({ status: 'completed', transcriptId, jobId })
  })

  test('is the job\'s whichever of its starts it came from: the request handed on is the one it runs', async () => {
    setup({ engine_request_id: 'second-start' })

    const { sendEvent } = await run()

    expect(job()).toMatchObject({ status: 'processing', result_object_key: resultKey })
    expect(sendEvent).toHaveBeenCalledWith('hand-off', expect.objectContaining({ data: { transcriptId, jobId, requestId: 'second-start' } }))
  })

  test.each([
    ['a completed job', { status: 'completed' }, 'completed'],
    ['a failed job', { status: 'error' }, 'stale'],
    ['a job given up on before it knew its request', { status: 'error', engine_request_id: null }, 'stale'],
    ['another transcript\'s job', { transcript_id: userId }, 'stale'],
  ])('for %s: nothing is written, handed off or removed', async (_label, state, status) => {
    setup(state)
    const before = JSON.stringify(mockAdmin.db.tables)

    const { result } = await run()

    expect(JSON.stringify(mockAdmin.db.tables)).toBe(before)
    expect(send).not.toHaveBeenCalled()
    expect(mockRemove).not.toHaveBeenCalled()
    expect(result).toEqual(expect.objectContaining({ status }))
  })

  test('an owner who is not the transcript\'s links and removes nothing', async () => {
    const { result } = await run({ ...stored, userId: '99999999-9999-4999-8999-999999999999' })

    expect(job().result_object_key).toBeNull()
    expect(send).not.toHaveBeenCalled()
    expect(mockRemove).not.toHaveBeenCalled()
    expect(result).toEqual(expect.objectContaining({ status: 'stale' }))
  })

  test('a moment before its start is saved, it waits for that and is then used', async () => {
    setup({ status: 'queued', engine_request_id: null })
    wait.mockImplementation(() => { Object.assign(job(), { status: 'processing', engine_request_id: requestId }) })

    const { sendEvent } = await run()

    expect(wait).toHaveBeenCalledTimes(1)
    expect(job().result_object_key).toBe(resultKey)
    expect(sendEvent).toHaveBeenCalledWith(...handedOff)
  })

  test('while its request id is still not saved, or when the link fails, it throws so Inngest retries', async () => {
    setup({ status: 'queued', engine_request_id: null })
    expect((await run()).error).toBeTruthy()

    setup()
    mockAdmin.db.failingUpdates.add('jobs')
    expect((await run()).error).toBeTruthy()
    expect(send).not.toHaveBeenCalled()
  })
})

describe('a result that never was', () => {
  test('a failure fails its job, with our sentence and Deepgram\'s cause', async () => {
    const { result } = await run(failed)

    expect(job()).toEqual(expect.objectContaining({
      status: 'error',
      error_message: "Deepgram couldn't read the sound in this file. Check that it plays, or convert it to MP3 or M4A and upload it again.",
      error_type: 'transcription_error',
    }))
    expect(JSON.parse(String(job().error_detail))).toEqual({ err_code: 'Bad Request', err_msg: failed.reason, request_id: requestId })
    expect(result).toEqual({ status: 'error', transcriptId, jobId })
    expect(send).not.toHaveBeenCalled()
  })

  test('one too large to keep says so, not that it timed out', async () => {
    await run(tooLarge)
    expect(job()).toMatchObject({
      status: 'error',
      error_message: 'This transcript is too large to save. Split the recording into shorter files and upload them separately.',
    })
  })

  test.each([['a failure', failed], ['one too large to keep', tooLarge]])('a result that is there wins over %s', async (_what, note) => {
    mockAdmin.db.files = [resultKey]

    const { sendEvent } = await run(note)

    expect(job()).toMatchObject({ status: 'processing', result_object_key: resultKey })
    expect(sendEvent).toHaveBeenCalledWith(...handedOff)
  })

  test('a result that lands while a failure is tried again wins too', async () => {
    // A retry as Inngest does it: the steps that were done keep their answers.
    const saved = new Map<string, unknown>()
    const step = {
      run: async (id: string, work: () => unknown) => {
        if (!saved.has(id)) saved.set(id, await work())
        return saved.get(id)
      },
      sendEvent: vi.fn(),
    }
    const { fn } = handleDeepgramCallback as unknown as { fn: (ctx: unknown) => Promise<unknown> }
    const attempt = () => fn({ event: { data: failed }, step })

    mockAdmin.db.failingUpdates.add('jobs')
    await expect(attempt()).rejects.toThrow('Failed to fail job')

    mockAdmin.db.failingUpdates.clear()
    mockAdmin.db.files = [resultKey]
    await attempt()
    expect(job()).toMatchObject({ status: 'processing', result_object_key: resultKey })
  })

  test.each([
    ['another start of the job', { engine_request_id: 'second-start' }],
    ['a completed job', { status: 'completed' }],
    ['a job that failed already', { status: 'error', error_message: 'first' }],
  ])('the failure of one request changes nothing for %s', async (_label, state) => {
    setup(state)
    const before = JSON.stringify(mockAdmin.db.tables)

    expect((await run(failed)).error).toBeUndefined()
    expect(JSON.stringify(mockAdmin.db.tables)).toBe(before)
  })

  test('before the job has its request id, or when Storage can\'t say whether there is a result, it is tried again', async () => {
    setup({ status: 'queued', engine_request_id: null })
    expect((await run(failed)).error).toBeTruthy()

    setup()
    mockAdmin.db.infoError = { message: 'storage down' }
    expect((await run(failed)).error).toBeTruthy()
    expect(job().status).toBe('processing')
  })
})

describe('a transcript deleted since', () => {
  test('the file at the job\'s key is removed, nothing else written', async () => {
    setup(null)

    const { result } = await run()

    expect(mockRemove).toHaveBeenCalledWith(expect.anything(), resultKey, expect.any(String))
    expect(send).not.toHaveBeenCalled()
    expect(result).toEqual(expect.objectContaining({ status: 'forgotten' }))
  })

  test('a removal that fails is retried', async () => {
    setup(null)
    mockRemove.mockRejectedValue(new Error('storage down'))

    expect((await run()).error).toBeTruthy()
  })
})

describe('onDeepgramCallbackFailure', () => {
  const giveUp = (event: DeepgramCallbackData = stored) =>
    onDeepgramCallbackFailure({ event: { data: { event: { data: event } } }, error: new Error('db down') })

  test.each([
    ['a stored result', stored, {}],
    ['a failure', failed, {}],
    ['a result that is linked', stored, { result_object_key: resultKey }],
  ])('leaves the job to the timeout job, which looks in Storage first, and records it: %s', async (_what, event, state) => {
    setup(state)
    await giveUp(event)
    expect(job().status).toBe('processing')
    expect(mockAdmin.db.rows('failed_events')).toEqual([
      expect.objectContaining({ event_name: 'deepgram/callback_unfinished', job_id: jobId, error_message: 'db down' }),
    ])
  })

  test('an owner who is not the transcript\'s: the record points at no rows', async () => {
    await giveUp({ ...stored, userId: '99999999-9999-4999-8999-999999999999' })
    expect(mockAdmin.db.rows('failed_events')).toEqual([expect.objectContaining({ job_id: null })])
  })
})
