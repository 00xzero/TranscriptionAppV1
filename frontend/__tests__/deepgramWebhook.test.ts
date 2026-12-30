/** @vitest-environment node */
import { beforeEach, describe, expect, type Mock, test, vi } from 'vitest'

/**
 * The Deepgram route takes the notes of the function that receives the results
 * (infra/supabase/functions/deepgram-results) and passes them to Inngest. What
 * happens to them there is tested in deepgramCallbackHandler.test.ts.
 */

const mockAdmin: { db: FakeAdmin } = { db: new FakeAdmin() }

vi.mock('@/infra/supabase/admin', () => ({ createAdminClient: () => mockAdmin.db.asClient() }))
vi.mock('@/infra/inngest/client', () => {
  const sendInngestEvent = vi.fn(async () => undefined)
  return { sendInngestEvent, inngest: { send: sendInngestEvent } }
})

import { GET, POST } from '../app/api/webhooks/deepgram/route'
import { NextRequest } from 'next/server'
import { sendInngestEvent } from '@/infra/inngest/client'
import { FakeAdmin } from './helpers/fakeAdmin'

const mockSend = sendInngestEvent as unknown as Mock

const transcriptId = '00000000-0000-4000-8000-000000000456'
const userId = '00000000-0000-4000-8000-000000000789'
const jobId = '00000000-0000-4000-8000-0000000000a1'
const STORED = { transcriptId, jobId, userId, outcome: 'stored' }

// Our own hex secret; Deepgram sends it to the function, and the function to us.
const SECRET = 'a'.repeat(64)
const basic = (credentials: string, scheme = 'Basic') => `${scheme} ${Buffer.from(credentials).toString('base64')}`

const ADDRESS = 'https://app.test/api/webhooks/deepgram'
const post = (body: unknown, authorization: string | null = basic(`deepgram:${SECRET}`)) => POST(new NextRequest(ADDRESS, {
  method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: authorization ? { authorization } : {},
}))
const troubles = () => mockAdmin.db.rows('failed_events')

beforeEach(() => {
  vi.clearAllMocks()
  mockSend.mockReset()
  mockSend.mockResolvedValue(undefined)
  mockAdmin.db = new FakeAdmin()
  vi.stubEnv('DEEPGRAM_WEBHOOK_SECRET', SECRET)
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => undefined)
})

describe('a note', () => {
  test.each([
    ['of a stored result', STORED, 'stored'],
    ['of a failure', { ...STORED, outcome: 'failed', requestId: 'req-1', reason: 'corrupt', code: 'Bad Request' }, 'failed:req-1'],
    ['of a result too large to keep', { ...STORED, outcome: 'too_large', requestId: 'req-1' }, 'too_large:req-1'],
  ])('%s is passed on whole, and a repeat is the same event', async (_what, note, about) => {
    expect((await post(note)).status).toBe(200)
    expect((await post(note)).status).toBe(200)

    const event = { name: 'deepgram/callback', id: `deepgram-callback:${jobId}:${about}`, data: note }
    expect(mockSend.mock.calls).toEqual([[event], [event]])
  })

  test('that can\'t be passed on is a 500, so Deepgram is asked for the result again, and is recorded', async () => {
    mockSend.mockRejectedValueOnce(new Error('Inngest down'))

    expect((await post(STORED)).status).toBe(500)

    expect(troubles()).toEqual([expect.objectContaining({
      event_name: 'deepgram/webhook_failure', event_data: { transcriptId, jobId }, error_message: 'Inngest down',
    })])
  })

  test('a database that never answers does not hold up the 500', async () => {
    vi.useFakeTimers()
    try {
      mockSend.mockRejectedValueOnce(new Error('Inngest down'))
      mockAdmin.db.from = (() => ({ insert: () => new Promise(() => undefined) })) as unknown as typeof mockAdmin.db.from
      const answer = post(STORED)
      await vi.advanceTimersByTimeAsync(3_000)
      expect((await answer).status).toBe(500)
    } finally {
      vi.useRealTimers()
    }
  })

  test('about a callback nobody could read is recorded, and fails nothing', async () => {
    expect((await post({ ...STORED, outcome: 'unreadable' })).status).toBe(200)
    expect(mockSend).not.toHaveBeenCalled()
    expect(troubles()).toEqual([expect.objectContaining({ event_data: { transcriptId, jobId } })])
  })

  test.each([
    ['no JSON', '{not json'],
    ['no object', '"text"'],
    ['Deepgram\'s own result, which no longer comes here', { metadata: { request_id: 'req-1' }, results: { channels: [] } }],
    ['a job that is no id', { ...STORED, jobId: '../other' }],
    ['a failure of no request', { ...STORED, outcome: 'failed', reason: 'corrupt' }],
  ])('that is %s is refused and recorded', async (_what, body) => {
    expect((await post(body)).status).toBe(400)
    expect(mockSend).not.toHaveBeenCalled()
    expect(troubles()).toHaveLength(1)
  })
})

describe('credentials', () => {
  const refused: [string, string | null][] = [
    ['none', null],
    ['a wrong secret', basic(`deepgram:${'b'.repeat(64)}`)],
    ['a wrong user', basic(`someone:${SECRET}`)],
    ['a secret one character short', basic(`deepgram:${SECRET.slice(1)}`)],
    ['another scheme', basic(`deepgram:${SECRET}`, 'Bearer')],
    ['the secret unencoded', `Basic deepgram:${SECRET}`],
    // Buffer.from would decode this to the right credentials by skipping the "*".
    ['base64 with a character Node would skip', `Basic *${Buffer.from(`deepgram:${SECRET}`).toString('base64')}`],
  ]
  test.each(refused)('%s: refused, sending and recording nothing', async (_label, authorization) => {
    expect((await post(STORED, authorization)).status).toBe(401)
    expect((await GET(new NextRequest(ADDRESS, { headers: authorization ? { authorization } : {} }))).status).toBe(401)
    expect(mockSend).not.toHaveBeenCalled()
    expect(troubles()).toEqual([])
  })

  test('takes the Basic scheme in any case', async () => {
    expect((await post(STORED, basic(`deepgram:${SECRET}`, 'basic'))).status).toBe(200)
  })

  test('the right ones are told that a note would be taken, without sending one', async () => {
    expect((await GET(new NextRequest(ADDRESS, { headers: { authorization: basic(`deepgram:${SECRET}`) } }))).status).toBe(200)
    expect(mockSend).not.toHaveBeenCalled()
  })

  test('without its own secret configured it refuses everything', async () => {
    vi.stubEnv('DEEPGRAM_WEBHOOK_SECRET', undefined)
    expect((await post(STORED)).status).toBe(500)
    expect(mockSend).not.toHaveBeenCalled()
  })
})
