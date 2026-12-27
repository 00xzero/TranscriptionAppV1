/** @vitest-environment node */
import { createHmac } from 'crypto'
import { beforeEach, describe, expect, test, vi } from 'vitest'

const mockSend = vi.fn(async () => ({ ids: ['evt'] }))
vi.mock('@/infra/inngest/client', async (original) => ({
  ...(await original<typeof import('@/infra/inngest/client')>()),
  sendInngestEvent: (...a: unknown[]) => mockSend(...(a as [])),
}))

const mockAdmin: { db: FakeAdmin } = { db: new FakeAdmin() }
vi.mock('@/infra/supabase/admin', () => ({ createAdminClient: vi.fn(() => mockAdmin.db.asClient()) }))

import { NextRequest } from 'next/server'
import { createAdminClient } from '@/infra/supabase/admin'
import { FakeAdmin } from './helpers/fakeAdmin'
import { POST } from '../app/api/webhooks/[engine]/route'

const transcriptId = '11111111-1111-4111-8111-111111111111'
const jobId = '33333333-3333-4333-8333-333333333333'
const requestId = 'engine-job-1'
const inAddress = `?transcript_id=${transcriptId}&job_id=${jobId}`
const trouble = () => mockAdmin.db.rows('failed_events')

interface Sent { auth?: string | null; query?: string; body?: unknown }

/** What each engine sends: its body for a status, and the setting that holds its secret. */
const ENGINES = {
  soniox: { secret: 'SONIOX_WEBHOOK_SECRET', body: (status: string) => ({ id: requestId, status }) },
  assemblyai: { secret: 'ASSEMBLYAI_WEBHOOK_SECRET', body: (status: string) => ({ transcript_id: requestId, status }) },
}

function post(engine: string, { auth = 'Bearer test-secret', query = inAddress, body }: Sent = {}) {
  const headers = new Headers({ 'Content-Type': 'application/json' })
  if (auth !== null) headers.set('Authorization', auth)
  const request = new NextRequest(`https://app.test/api/webhooks/${engine}${query}`, {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
  return POST(request, { params: Promise.resolve({ engine }) })
}

beforeEach(() => {
  vi.clearAllMocks()
  mockAdmin.db = new FakeAdmin()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

describe.each(['soniox', 'assemblyai'] as const)('%s webhook', (name) => {
  const engine = ENGINES[name]
  const callback = (sent: Sent = {}) => post(name, { body: engine.body('completed'), ...sent })

  beforeEach(() => { vi.stubEnv(engine.secret, 'test-secret') })

  test('passes a good callback on, named for its job and status so a redelivery collapses', async () => {
    const res = await callback()

    expect(res.status).toBe(200)
    expect(mockSend).toHaveBeenCalledWith({
      name: `${name}/callback`,
      id: `${name}-callback:${requestId}:completed`,
      data: { transcriptId, jobId, requestId, status: 'completed' },
    })
  })

  test.each([
    ['missing', null],
    ['wrong', 'Bearer not-the-secret'],
    ['unprefixed', 'test-secret'],
  ])('refuses a %s secret', async (_label, auth) => {
    expect((await callback({ auth })).status).toBe(401)
    expect(mockSend).not.toHaveBeenCalled()
    // Anyone can send these, so they are not saved.
    expect(trouble()).toEqual([])
  })

  test('without its own secret configured it refuses everything', async () => {
    vi.stubEnv(engine.secret, undefined)
    expect((await callback()).status).toBe(500)
    expect(mockSend).not.toHaveBeenCalled()
  })

  test.each([
    ['a body that is not JSON', { body: 'not json' }, "The callback's body is not JSON"],
    ['an unknown status', { body: engine.body('processing') }, "The callback's address or body is not one we know"],
    ['no job id in the address', { query: `?transcript_id=${transcriptId}` }, "The callback's address or body is not one we know"],
    ['a transcript id that is not one', { query: `?transcript_id=nope&job_id=${jobId}` }, "The callback's address or body is not one we know"],
  ])('answers 400 to %s, since a retry cannot fix it, and saves why', async (_label, sent, why) => {
    expect((await callback(sent)).status).toBe(400)
    expect(mockSend).not.toHaveBeenCalled()
    expect(trouble()).toEqual([expect.objectContaining({ event_name: `${name}/webhook_failure`, error_message: why })])
  })

  test('answers 500 when the callback cannot be passed on, so the engine retries, and saves why', async () => {
    mockSend.mockRejectedValueOnce(new Error('inngest down'))
    expect((await callback()).status).toBe(500)
    expect(trouble()).toEqual([expect.objectContaining({
      event_name: `${name}/webhook_failure`,
      event_data: { transcriptId, jobId, requestId },
      error_message: 'inngest down',
    })])
  })

  test('still answers 500 when why cannot be saved', async () => {
    mockSend.mockRejectedValueOnce(new Error('inngest down'))
    vi.mocked(createAdminClient).mockImplementationOnce(() => { throw new Error('no database') })
    expect((await callback()).status).toBe(500)
  })
})

describe('elevenlabs webhook', () => {
  const metadata = { transcript_id: transcriptId, job_id: jobId }
  const done = { type: 'speech_to_text_transcription', data: { request_id: 'failure-1', webhook_metadata: metadata, transcription: { transcription_id: requestId, text: 'Private words.', words: [] } } }
  const failed = { type: 'webhook_error', request_id: 'failure-1', error_message: 'Unsupported audio.', webhook_metadata: metadata }

  function signed(body: unknown, secret = 'test-secret') {
    const raw = typeof body === 'string' ? body : JSON.stringify(body)
    const t = Math.floor(Date.now() / 1000)
    const request = new NextRequest('https://app.test/api/webhooks/elevenlabs', {
      method: 'POST',
      headers: { 'ElevenLabs-Signature': `t=${t},v0=${createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')}` },
      body: raw,
    })
    return POST(request, { params: Promise.resolve({ engine: 'elevenlabs' }) })
  }

  beforeEach(() => { vi.stubEnv('ELEVENLABS_WEBHOOK_SECRET', 'test-secret') })

  test('passes on whose transcript is done, by the id to fetch it by, and none of the transcript', async () => {
    expect((await signed(done)).status).toBe(200)
    expect(mockSend.mock.calls).toEqual([[{
      name: 'elevenlabs/callback',
      id: `elevenlabs-callback:${requestId}:completed`,
      data: { transcriptId, jobId, requestId, status: 'completed' },
    }]])
  })

  test('passes on a failure with its own id and its reason, which nothing can be asked for later', async () => {
    expect((await signed(failed)).status).toBe(200)
    expect(mockSend).toHaveBeenCalledWith({
      name: 'elevenlabs/callback',
      id: 'elevenlabs-callback:failure-1:error',
      data: { transcriptId, jobId, requestId: 'failure-1', status: 'error', reason: 'Unsupported audio.' },
    })
  })

  test('passes on a reason without the signed link it may repeat', async () => {
    await signed({ ...failed, error_message: 'Could not read https://storage.test/media.m4a?token=signed' })
    expect(mockSend).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ reason: 'Could not read storage.test/…' }) }))
  })

  test('refuses another secret\'s signature, and everything while ours is not set', async () => {
    expect((await signed(done, 'other')).status).toBe(401)
    expect((await post('elevenlabs', { body: done })).status).toBe(401)
    vi.stubEnv('ELEVENLABS_WEBHOOK_SECRET', undefined)
    expect((await signed(done)).status).toBe(500)
    expect(mockSend).not.toHaveBeenCalled()
    expect(trouble()).toEqual([])
  })

  test.each([
    ['another kind of event', { ...done, type: 'post_call_transcription' }],
    ['one that is not ours: it names no job', { ...failed, webhook_metadata: null }],
    ['one whose job is not an id', { ...failed, webhook_metadata: { transcript_id: transcriptId, job_id: 'nope' } }],
  ])('answers 400 to %s', async (_label, body) => {
    expect((await signed(body)).status).toBe(400)
    expect(mockSend).not.toHaveBeenCalled()
    expect(trouble()).toEqual([expect.objectContaining({ event_name: 'elevenlabs/webhook_failure' })])
  })
})

// Everything it says is in the address: its body is empty and has no type.
describe('speechmatics webhook', () => {
  const called = (query: string, auth = 'Bearer test-secret') => POST(
    new NextRequest(`https://app.test/api/webhooks/speechmatics${inAddress}${query}`, { method: 'POST', headers: { Authorization: auth } }),
    { params: Promise.resolve({ engine: 'speechmatics' }) },
  )

  beforeEach(() => { vi.stubEnv('SPEECHMATICS_WEBHOOK_SECRET', 'test-secret') })

  test.each([
    ['success', 'completed'], ['error', 'error'], ['fetch_error', 'error'], ['trim_error', 'error'],
  ])('passes on %s as %s', async (theirs, status) => {
    expect((await called(`&id=${requestId}&status=${theirs}`)).status).toBe(200)
    expect(mockSend.mock.calls).toEqual([[{
      name: 'speechmatics/callback',
      id: `speechmatics-callback:${requestId}:${status}`,
      data: { transcriptId, jobId, requestId, status },
    }]])
  })

  test.each([['no id', '&status=success'], ['a status we don\'t know', `&id=${requestId}&status=paused`]])('answers 400 to %s, and doesn\'t blame the empty body', async (_label, query) => {
    expect((await called(query)).status).toBe(400)
    expect(mockSend).not.toHaveBeenCalled()
    expect(trouble()).toEqual([expect.objectContaining({
      event_name: 'speechmatics/webhook_failure', error_message: "The callback's address or body is not one we know",
    })])
  })

  test('refuses a wrong secret', async () => {
    expect((await called(`&id=${requestId}&status=success`, 'Bearer wrong')).status).toBe(401)
    expect(mockSend).not.toHaveBeenCalled()
  })
})

// Deepgram has a route of its own beside this one, and must never be served by it.
test.each(['deepgram', 'whisper', 'constructor'])('%s is no engine this route knows', async (name) => {
  expect((await post(name, { body: {} })).status).toBe(404)
  expect(mockSend).not.toHaveBeenCalled()
})
