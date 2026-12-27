/** @vitest-environment node */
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

// Deepgram has a route of its own beside this one, and must never be served by it.
test.each(['deepgram', 'whisper', 'constructor'])('%s is no engine this route knows', async (name) => {
  expect((await post(name, { body: {} })).status).toBe(404)
  expect(mockSend).not.toHaveBeenCalled()
})
