/** @vitest-environment node */
import { beforeEach, describe, expect, type Mock, type MockedFunction, test, vi } from 'vitest'

/**
 * The Deepgram webhook route: it stores the result for its exact job attempt
 * and passes it to Inngest, so a request cut off anywhere is simply redone by
 * Deepgram's retry. The handoff itself is tested in
 * deepgramCallbackHandler.test.ts.
 */

const mockAdmin: { db: FakeAdmin } = { db: new FakeAdmin() }

vi.mock('@/infra/supabase/admin', () => ({ createAdminClient: () => mockAdmin.db.asClient() }))

vi.mock('@/infra/supabase/transcription-results.server', () => ({
  uploadTranscriptionResult: vi.fn(async () => undefined),
  removeTranscriptionResult: vi.fn(async () => undefined),
  downloadTranscriptionResult: vi.fn(),
}))

vi.mock('@/infra/inngest/client', () => {
  const sendInngestEvent = vi.fn(async () => undefined)
  return { sendInngestEvent, inngest: { send: sendInngestEvent } }
})

import { POST } from '../app/api/webhooks/deepgram/route'
import { sendInngestEvent } from '@/infra/inngest/client'
import {
  removeTranscriptionResult,
  uploadTranscriptionResult,
} from '@/infra/supabase/transcription-results.server'
import { FakeAdmin, type Row } from './helpers/fakeAdmin'

const mockUpload = uploadTranscriptionResult as MockedFunction<typeof uploadTranscriptionResult>
const mockRemove = removeTranscriptionResult as MockedFunction<typeof removeTranscriptionResult>
const mockSend = sendInngestEvent as unknown as Mock

const TRANSCRIPT_ID = '00000000-0000-4000-8000-000000000456'
const USER_ID = '00000000-0000-4000-8000-000000000789'
const JOB_ID = '00000000-0000-4000-8000-0000000000a1'
const REQUEST_ID = 'req-123'
const RESULT_KEY = `${USER_ID}/${TRANSCRIPT_ID}/${JOB_ID}.json.gz`

// Our own hex secret; Deepgram sends it back as Basic Auth from the callback URL.
const SECRET = 'a'.repeat(64)
const basic = (credentials: string, scheme = 'Basic') => `${scheme} ${Buffer.from(credentials).toString('base64')}`
const AUTHORIZED = () => new Headers({ authorization: basic(`deepgram:${SECRET}`) })

function requestWithText(text: string, headers = AUTHORIZED()) {
  return { headers, text: async () => text } as any
}

function requestWithBody(body: unknown, headers?: Headers) {
  return requestWithText(JSON.stringify(body), headers)
}

function makeBody(extra: Record<string, unknown> = {}) {
  return {
    metadata: {
      request_id: REQUEST_ID,
      extra: { transcript_id: TRANSCRIPT_ID, job_id: JOB_ID, user_id: USER_ID, ...extra },
    },
    results: { channels: [] },
  }
}

/** One transcript with one job, running this request unless `job` says otherwise; null for a deleted transcript. */
function setup(job: Partial<Row> | null = {}) {
  const db = new FakeAdmin()
  if (job) {
    db.tables.transcripts.push({ id: TRANSCRIPT_ID, user_id: USER_ID, status: 'processing' })
    db.tables.jobs.push({
      id: JOB_ID, transcript_id: TRANSCRIPT_ID, status: 'processing', engine_request_id: REQUEST_ID, result_object_key: null, ...job,
    })
  }
  mockAdmin.db = db
}
const job = () => mockAdmin.db.rows('jobs')[0]
const everyRow = () => JSON.stringify(mockAdmin.db.tables)
const duringUpload = (change: () => void) => mockUpload.mockImplementationOnce(async () => change())

beforeEach(() => {
  vi.clearAllMocks()
  setup()
  mockUpload.mockReset()
  mockUpload.mockResolvedValue(undefined)
  mockRemove.mockReset()
  mockRemove.mockResolvedValue(undefined)
  mockSend.mockReset()
  mockSend.mockResolvedValue(undefined)
  process.env.DEEPGRAM_WEBHOOK_SECRET = SECRET
})

describe('Deepgram webhook route: storing and passing on', () => {
  test('stores the body exactly as sent at the job\'s own key, then passes it on; linking is the Inngest function\'s', async () => {
    const before = everyRow()
    // Fields our schema does not list must survive into the stored file.
    const text = JSON.stringify({ ...makeBody(), model_info: { arch: 'nova-3' } }, null, 2)

    const res = await POST(requestWithText(text))

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ received: true })
    expect(mockUpload).toHaveBeenCalledWith(expect.anything(), RESULT_KEY, text)
    expect(mockSend).toHaveBeenCalledWith({
      name: 'deepgram/callback',
      id: `deepgram-callback:${REQUEST_ID}`,
      data: { transcriptId: TRANSCRIPT_ID, jobId: JOB_ID, requestId: REQUEST_ID, userId: USER_ID },
    })
    expect(mockUpload.mock.invocationCallOrder[0]).toBeLessThan(mockSend.mock.invocationCallOrder[0])
    expect(everyRow()).toBe(before)
  })

  test.each([
    ['still queued', { status: 'queued', engine_request_id: null }],
    ['processing without the request id saved yet', { engine_request_id: null }],
  ])('a job %s: 503 to retry, and nothing is written (another start\'s result must not land on it)', async (_label, state) => {
    setup(state)

    const res = await POST(requestWithBody(makeBody()))

    expect(res.status).toBe(503)
    expect(res.headers.get('Retry-After')).toBe('30')
    expect(mockUpload).not.toHaveBeenCalled()
    expect(mockSend).not.toHaveBeenCalled()
  })

  test.each([
    ['carries another request', { engine_request_id: 'req-other' }],
    ['belongs to another transcript', { transcript_id: '00000000-0000-4000-8000-000000000999' }],
    ['has completed', { status: 'completed' }],
  ])('a job that %s: 200 and nothing is written', async (_label, state) => {
    setup(state)

    const res = await POST(requestWithBody(makeBody()))

    expect(res.status).toBe(200)
    expect(mockUpload).not.toHaveBeenCalled()
    expect(mockRemove).not.toHaveBeenCalled()
    expect(mockSend).not.toHaveBeenCalled()
  })

  test('a job that has failed keeps the late result for the next start, and passes nothing on', async () => {
    setup({ status: 'error' })

    const res = await POST(requestWithBody(makeBody()))

    expect(res.status).toBe(200)
    expect(mockUpload).toHaveBeenCalledTimes(1)
    expect(mockSend).not.toHaveBeenCalled()
  })

  test('a callback whose user id is not the transcript\'s owner stores and removes nothing', async () => {
    const res = await POST(requestWithBody(makeBody({ user_id: '00000000-0000-4000-8000-000000000111' })))

    expect(res.status).toBe(200)
    expect(mockUpload).not.toHaveBeenCalled()
    expect(mockRemove).not.toHaveBeenCalled()
    expect(mockSend).not.toHaveBeenCalled()
  })

  test('a deleted transcript: 200, and any file an earlier delivery left at the job\'s key is removed', async () => {
    setup(null)

    const res = await POST(requestWithBody(makeBody()))

    expect(res.status).toBe(200)
    expect(mockUpload).not.toHaveBeenCalled()
    expect(mockRemove).toHaveBeenCalledWith(expect.anything(), RESULT_KEY, expect.any(String))
    expect(mockSend).not.toHaveBeenCalled()
  })

  test('a removal that fails is a 500, so Deepgram retries it', async () => {
    setup(null)
    mockRemove.mockRejectedValueOnce(new Error('storage down'))

    expect((await POST(requestWithBody(makeBody()))).status).toBe(500)
  })

  test('a transcript deleted during the upload: the file is removed and nothing is passed on', async () => {
    duringUpload(() => {
      mockAdmin.db.tables.transcripts.length = 0
      mockAdmin.db.tables.jobs.length = 0
    })

    const res = await POST(requestWithBody(makeBody()))

    expect(res.status).toBe(200)
    expect(mockRemove).toHaveBeenCalledWith(expect.anything(), RESULT_KEY, expect.any(String))
    expect(mockUpload.mock.invocationCallOrder[0]).toBeLessThan(mockRemove.mock.invocationCallOrder[0])
    expect(mockSend).not.toHaveBeenCalled()
  })

  test('a job that failed during the upload keeps the file in its own folder and passes nothing on', async () => {
    duringUpload(() => { job().status = 'error' })

    const res = await POST(requestWithBody(makeBody()))

    expect(res.status).toBe(200)
    expect(mockRemove).not.toHaveBeenCalled()
    expect(mockSend).not.toHaveBeenCalled()
  })

  test('an upload that fails is a 500 and passes nothing on', async () => {
    mockUpload.mockRejectedValueOnce(new Error('storage down'))

    const res = await POST(requestWithBody(makeBody()))

    expect(res.status).toBe(500)
    expect(mockSend).not.toHaveBeenCalled()
    // Saved with its ids, so it can be looked up without the server's log.
    expect(mockAdmin.db.rows('failed_events')).toEqual([expect.objectContaining({
      event_name: 'deepgram/webhook_failure',
      event_data: { transcriptId: TRANSCRIPT_ID, jobId: JOB_ID, requestId: REQUEST_ID },
      error_message: 'storage down',
    })])
  })

  test('a database that never answers does not hold up the 500', async () => {
    vi.useFakeTimers()
    try {
      mockUpload.mockRejectedValueOnce(new Error('storage down'))
      const from = mockAdmin.db.from.bind(mockAdmin.db)
      mockAdmin.db.from = ((table: string) =>
        table === 'failed_events' ? { insert: () => new Promise(() => undefined) } : from(table)) as typeof from
      const answer = POST(requestWithBody(makeBody()))
      await vi.advanceTimersByTimeAsync(3_000)
      expect((await answer).status).toBe(500)
    } finally {
      vi.useRealTimers()
    }
  })

  test('a send that fails is a 500; the retry sends the same event', async () => {
    mockSend.mockRejectedValueOnce(new Error('Inngest down'))

    expect((await POST(requestWithBody(makeBody()))).status).toBe(500)
    expect((await POST(requestWithBody(makeBody()))).status).toBe(200)

    expect(mockUpload.mock.calls.map((call) => call[1])).toEqual([RESULT_KEY, RESULT_KEY])
    expect(mockSend.mock.calls[0][0].id).toBe(mockSend.mock.calls[1][0].id)
  })

  test('a job that cannot be read is a 500, writing nothing', async () => {
    mockAdmin.db.failingReads.add('jobs')

    const res = await POST(requestWithBody(makeBody()))

    expect(res.status).toBe(500)
    expect(mockUpload).not.toHaveBeenCalled()
  })
})

describe('Deepgram webhook route: checks before anything is stored', () => {
  test.each([
    ['no credentials', new Headers({})],
    ['a wrong secret', new Headers({ authorization: basic(`deepgram:${'b'.repeat(64)}`) })],
    ['a wrong user', new Headers({ authorization: basic(`someone:${SECRET}`) })],
    ['a secret one character short', new Headers({ authorization: basic(`deepgram:${SECRET.slice(1)}`) })],
    ['another scheme', new Headers({ authorization: basic(`deepgram:${SECRET}`, 'Bearer') })],
    ['the secret unencoded', new Headers({ authorization: `Basic deepgram:${SECRET}` })],
    // Buffer.from would decode this to the right credentials by skipping the "*".
    ['base64 with a character Node would skip', new Headers({ authorization: `Basic *${Buffer.from(`deepgram:${SECRET}`).toString('base64')}` })],
    ['only the old dg-token header', new Headers({ 'dg-token': 'test-token' })],
  ])('refuses %s, storing, sending and failing nothing', async (_label, headers) => {
    const before = everyRow()

    const res = await POST(requestWithBody(makeBody(), headers))

    expect(res.status).toBe(401)
    expect(mockSend).not.toHaveBeenCalled()
    expect(mockUpload).not.toHaveBeenCalled()
    expect(everyRow()).toBe(before)
  })

  test('takes the Basic scheme in any case, with no dg-token', async () => {
    const res = await POST(requestWithText(JSON.stringify(makeBody()), new Headers({ authorization: basic(`deepgram:${SECRET}`, 'basic') })))

    expect(res.status).toBe(200)
    expect(mockSend).toHaveBeenCalled()
  })

  test('without its own secret configured it refuses everything', async () => {
    delete process.env.DEEPGRAM_WEBHOOK_SECRET

    const res = await POST(requestWithBody(makeBody()))

    expect(res.status).toBe(500)
    expect(mockUpload).not.toHaveBeenCalled()
  })

  // --- Callbacks we can't use: they fail only the job that carries their request ---

  test.each([
    ['naming no transcript or job', { metadata: { request_id: REQUEST_ID, extra: {} }, results: { channels: [] } }],
    ['naming no job', makeBody({ job_id: undefined })],
    ['with a transcript id that is no id', { metadata: { request_id: REQUEST_ID, extra: { transcript_id: 'not-a-uuid' } } }],
  ])('one %s is refused, and fails the job that carries its request', async (_label, body) => {
    const res = await POST(requestWithBody(body))

    expect(res.status).toBe(400)
    expect(job()).toEqual(expect.objectContaining({
      status: 'error',
      error_message: 'Something went wrong while transcribing. Please try again.',
      error_type: 'transcription_error',
    }))
    expect(job().error_detail).toMatch(/Deepgram/)
    expect(mockUpload).not.toHaveBeenCalled()
    expect(mockSend).not.toHaveBeenCalled()
  })

  test('a stale one, for a request no job carries, leaves the job that is running alone', async () => {
    setup({ engine_request_id: 'req-newer' })
    const before = everyRow()

    const res = await POST(requestWithBody(makeBody({ job_id: undefined })))

    expect(res.status).toBe(400)
    expect(everyRow()).toBe(before)
  })

  test('one without a request id fails nothing, and is recorded', async () => {
    const res = await POST(requestWithBody({ metadata: { extra: { transcript_id: TRANSCRIPT_ID } }, results: { channels: [] } }))

    expect(res.status).toBe(400)
    expect(job().status).toBe('processing')
    expect(mockAdmin.db.rows('transcripts')[0].status).toBe('processing')
    expect(mockAdmin.db.rows('failed_events')).toEqual([expect.objectContaining({
      event_name: 'deepgram/webhook_failure',
      event_data: { transcriptId: TRANSCRIPT_ID },
      error_message: 'Deepgram webhook missing its transcript, job or request id.',
    })])
  })

  // --- Deepgram error callback ---
  // Captured from a corrupt-audio run: top-level fields only, no metadata.
  const ERROR_CALLBACK = {
    err_code: 'Bad Request',
    err_msg: 'Bad Request: failed to process audio: corrupt or unsupported data',
    request_id: REQUEST_ID,
  }

  test('an error callback fails the job that carries its request, with our sentence and Deepgram\'s cause', async () => {
    const res = await POST(requestWithBody(ERROR_CALLBACK))

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ received: true })
    expect(job()).toEqual(expect.objectContaining({
      status: 'error',
      error_message: "Deepgram couldn't read the sound in this file. Check that it plays, or convert it to MP3 or M4A and upload it again.",
      error_type: 'transcription_error',
    }))
    expect(JSON.parse(String(job().error_detail))).toEqual(ERROR_CALLBACK)
    expect(mockUpload).not.toHaveBeenCalled()
    expect(mockSend).not.toHaveBeenCalled()
  })

  test('one that arrives before its job has the request id is retried, and then fails it', async () => {
    setup({ status: 'queued', engine_request_id: null })
    const before = everyRow()

    const early = await POST(requestWithBody(ERROR_CALLBACK))

    expect(early.status).toBe(503)
    expect(early.headers.get('Retry-After')).toBe('30')
    expect(everyRow()).toBe(before)

    Object.assign(job(), { status: 'processing', engine_request_id: REQUEST_ID })
    expect((await POST(requestWithBody(ERROR_CALLBACK))).status).toBe(200)
    expect(job().status).toBe('error')
  })

  test.each([
    ['a completed job', { status: 'completed' }],
    ['a job that failed already', { status: 'error', error_message: 'first' }],
    ['a job whose result is linked', { result_object_key: RESULT_KEY }],
  ])('one for %s is accepted and changes nothing', async (_label, state) => {
    setup(state)
    const before = everyRow()

    expect((await POST(requestWithBody(ERROR_CALLBACK))).status).toBe(200)
    expect(everyRow()).toBe(before)
  })

  test('one whose write does not go through is a 500, so Deepgram retries', async () => {
    mockAdmin.db.failingUpdates.add('jobs')

    expect((await POST(requestWithBody(ERROR_CALLBACK))).status).toBe(500)
  })

  test('one without a request id names no job and is refused', async () => {
    const { request_id: _requestId, ...withoutRequestId } = ERROR_CALLBACK

    const res = await POST(requestWithBody(withoutRequestId))

    expect(res.status).toBe(400)
    expect(job().status).toBe('processing')
  })

  test('returns 400 for structurally invalid payload (non-object)', async () => {
    const res = await POST(requestWithBody('not an object at all'))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('Invalid payload structure')
    expect(mockSend).not.toHaveBeenCalled()
    expect(mockUpload).not.toHaveBeenCalled()
  })

  test('returns 400 for a body that is not JSON, so Deepgram does not retry it', async () => {
    const res = await POST(requestWithText('{not json'))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('Invalid payload structure')
    expect(mockUpload).not.toHaveBeenCalled()
    expect(mockSend).not.toHaveBeenCalled()
    expect(mockAdmin.db.rows('failed_events')).toHaveLength(1)
  })

  test('returns 500 when the body cannot be read, so Deepgram retries', async () => {
    const request = {
      headers: AUTHORIZED(),
      text: async () => { throw new Error('connection reset') },
    } as any

    const res = await POST(request)
    expect(res.status).toBe(500)
    expect(mockUpload).not.toHaveBeenCalled()
  })
})
