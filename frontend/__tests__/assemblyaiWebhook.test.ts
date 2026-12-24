/** @vitest-environment node */
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'

const mockSend = vi.fn(async () => ({ ids: ['evt'] }))
vi.mock('@/infra/inngest/client', () => ({
  sendInngestEvent: (...a: unknown[]) => mockSend(...(a as [])),
}))

const mockAdmin: { db: FakeAdmin } = { db: new FakeAdmin() }
vi.mock('@/infra/supabase/admin', () => ({ createAdminClient: vi.fn(() => mockAdmin.db.asClient()) }))

import { NextRequest } from 'next/server'
import { createAdminClient } from '@/infra/supabase/admin'
import { FakeAdmin } from './helpers/fakeAdmin'
import { POST } from '../app/api/webhooks/assemblyai/route'

const transcriptId = '11111111-1111-4111-8111-111111111111'
const jobId = '33333333-3333-4333-8333-333333333333'
const ENV = { ...process.env }

const trouble = () => mockAdmin.db.rows('failed_events')

function callback(opts: { auth?: string | null; query?: string; body?: unknown } = {}) {
  const headers = new Headers({ 'Content-Type': 'application/json' })
  const auth = opts.auth === undefined ? 'Bearer test-secret' : opts.auth
  if (auth !== null) headers.set('Authorization', auth)
  return new NextRequest(
    `https://app.test/api/webhooks/assemblyai?${opts.query ?? `transcript_id=${transcriptId}&job_id=${jobId}`}`,
    {
      method: 'POST',
      headers,
      body: typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body ?? { transcript_id: 'aai-transcript-1', status: 'completed' }),
    }
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mockAdmin.db = new FakeAdmin()
  process.env = { ...ENV, ASSEMBLYAI_WEBHOOK_SECRET: 'test-secret' }
})

afterAll(() => {
  process.env = ENV
})

describe('AssemblyAI webhook route', () => {
  test('passes a good callback on, named for its job and status so a redelivery collapses', async () => {
    const res = await POST(callback())

    expect(res.status).toBe(200)
    expect(mockSend).toHaveBeenCalledWith({
      name: 'assemblyai/callback',
      id: 'assemblyai-callback:aai-transcript-1:completed',
      data: { transcriptId, jobId, requestId: 'aai-transcript-1', status: 'completed' },
    })
  })

  test.each([
    ['missing', null],
    ['wrong', 'Bearer not-the-secret'],
    ['unprefixed', 'test-secret'],
  ])('refuses a %s secret', async (_label, auth) => {
    const res = await POST(callback({ auth }))
    expect(res.status).toBe(401)
    expect(mockSend).not.toHaveBeenCalled()
    // Anyone can send these, so they are not saved.
    expect(trouble()).toEqual([])
  })

  test('without its own secret configured it refuses everything', async () => {
    delete process.env.ASSEMBLYAI_WEBHOOK_SECRET
    expect((await POST(callback())).status).toBe(500)
    expect(mockSend).not.toHaveBeenCalled()
  })

  test.each([
    ['a body that is not JSON', { body: 'not json' }],
    ['an unknown status', { body: { transcript_id: 'aai-transcript-1', status: 'processing' } }],
    ['no job id in the address', { query: `transcript_id=${transcriptId}` }],
    ['a transcript id that is not one', { query: `transcript_id=nope&job_id=${jobId}` }],
  ])('answers 400 to %s, since a retry cannot fix it', async (_label, opts) => {
    expect((await POST(callback(opts))).status).toBe(400)
    expect(mockSend).not.toHaveBeenCalled()
    expect(trouble()).toEqual([expect.objectContaining({ event_name: 'assemblyai/webhook_failure' })])
  })

  test('answers 500 when the callback cannot be passed on, so AssemblyAI retries, and saves why', async () => {
    mockSend.mockRejectedValueOnce(new Error('inngest down'))
    expect((await POST(callback())).status).toBe(500)
    expect(trouble()).toEqual([expect.objectContaining({
      event_name: 'assemblyai/webhook_failure',
      event_data: { transcriptId, jobId, requestId: 'aai-transcript-1' },
      error_message: 'inngest down',
    })])
  })

  test('still answers 500 when why cannot be saved', async () => {
    mockSend.mockRejectedValueOnce(new Error('inngest down'))
    vi.mocked(createAdminClient).mockImplementationOnce(() => { throw new Error('no database') })
    expect((await POST(callback())).status).toBe(500)
  })
})
