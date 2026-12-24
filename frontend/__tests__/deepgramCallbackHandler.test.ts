/** @vitest-environment node */
import { beforeEach, describe, expect, type Mock, test, vi } from 'vitest'

/**
 * The Deepgram callback handler, against an in-memory database: the result its
 * route stored is linked and handed off from that file, with Inngest's
 * retries. The rest it shares with the other engines is tested in
 * fetchingEngineCallback.test.ts and engineResults.test.ts.
 */

import { InngestTestEngine } from '@inngest/test'
import { FakeAdmin, type Row } from './helpers/fakeAdmin'

const mockAdmin: { db: FakeAdmin } = { db: new FakeAdmin() }
const mockUpload = vi.fn()
const mockRemove = vi.fn()

vi.mock('@/infra/supabase/admin', () => ({ createAdminClient: () => mockAdmin.db.asClient() }))
vi.mock('@/infra/supabase/transcription-results.server', () => ({
  uploadTranscriptionResult: (...a: unknown[]) => mockUpload(...a),
  removeTranscriptionResult: (...a: unknown[]) => mockRemove(...a),
}))

import { handleDeepgramCallback, onDeepgramCallbackFailure } from '@/lib/inngest/functions/handle-deepgram-callback'

const transcriptId = '11111111-1111-4111-8111-111111111111'
const userId = '22222222-2222-4222-8222-222222222222'
const jobId = '33333333-3333-4333-8333-333333333333'
const requestId = 'deepgram-request-1'
const resultKey = `${userId}/${transcriptId}/${jobId}.json.gz`
const data = { transcriptId, jobId, requestId, userId }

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

async function run(event = data) {
  const out = await new InngestTestEngine({ function: handleDeepgramCallback }).execute({
    events: [{ name: 'deepgram/callback', data: event }],
    steps: [{ id: 'hand-off', handler: () => send() }],
  })
  return { ...out, sendEvent: out.ctx.step.sendEvent as unknown as Mock }
}

beforeEach(() => {
  vi.resetAllMocks()
  setup()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

describe('handleDeepgramCallback', () => {
  test.each([
    ['not linked yet', null],
    ['linked by an attempt that was cut off', resultKey],
  ])('hands off the stored file, %s, never uploading it again', async (_label, result_object_key) => {
    setup({ result_object_key })
    send.mockImplementation(() => expect(job().result_object_key).toBe(resultKey))

    const { result, sendEvent } = await run()

    expect(sendEvent).toHaveBeenCalledWith('hand-off', {
      name: 'transcription/webhook', id: `transcription-webhook:${jobId}`, data: { transcriptId, jobId, requestId },
    })
    expect(send).toHaveBeenCalledTimes(1)
    expect(mockUpload).not.toHaveBeenCalled()
    expect(result).toEqual({ status: 'completed', transcriptId, jobId })
  })

  test.each([
    ['a completed job', { status: 'completed' }, 'completed'],
    ['a failed job', { status: 'error' }, 'stale'],
    ['an orphaned start', { engine_request_id: 'another' }, 'stale'],
  ])('%s: nothing is written, handed off or removed', async (_label, state, status) => {
    setup(state)
    const before = JSON.stringify(mockAdmin.db.tables)

    const { result } = await run()

    expect(JSON.stringify(mockAdmin.db.tables)).toBe(before)
    expect(send).not.toHaveBeenCalled()
    expect(mockRemove).not.toHaveBeenCalled()
    expect(result).toEqual(expect.objectContaining({ status }))
  })

  test('an owner who is not the transcript\'s links and removes nothing', async () => {
    const { result } = await run({ ...data, userId: '99999999-9999-4999-8999-999999999999' })

    expect(job().result_object_key).toBeNull()
    expect(send).not.toHaveBeenCalled()
    expect(mockRemove).not.toHaveBeenCalled()
    expect(result).toEqual(expect.objectContaining({ status: 'stale' }))
  })

  test('before its request id is saved, or when the link fails, it throws so Inngest retries', async () => {
    setup({ status: 'queued', engine_request_id: null })
    expect((await run()).error).toBeTruthy()

    setup()
    mockAdmin.db.failingUpdates.add('jobs')
    expect((await run()).error).toBeTruthy()
    expect(send).not.toHaveBeenCalled()
  })

  test('a transcript deleted here: the file at the job\'s key is removed, nothing else written', async () => {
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
  const giveUp = (event = data) =>
    onDeepgramCallbackFailure({ event: { data: { event: { data: event } } }, error: new Error('db down') })

  test('with nothing linked it fails the exact job', async () => {
    await giveUp()
    expect(job()).toEqual(expect.objectContaining({ status: 'error', error_detail: 'db down' }))
  })

  test('a linked result is left for the timeout job, and recorded', async () => {
    setup({ result_object_key: resultKey })
    await giveUp()
    expect(job().status).toBe('processing')
    expect(mockAdmin.db.rows('failed_events')).toEqual([
      expect.objectContaining({ event_name: 'deepgram/callback_unfinished', job_id: jobId }),
    ])
  })

  test('an owner who is not the transcript\'s fails nothing, and the record points at no rows', async () => {
    await giveUp({ ...data, userId: '99999999-9999-4999-8999-999999999999' })
    expect(job().status).toBe('processing')
    expect(mockAdmin.db.rows('failed_events')).toEqual([expect.objectContaining({ job_id: null })])
  })
})
