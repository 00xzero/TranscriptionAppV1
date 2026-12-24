/** @vitest-environment node */
import { beforeEach, describe, expect, test, vi } from 'vitest'

const getCurrentUserMock = vi.fn()
const fromMock = vi.fn()

vi.mock('@/lib/auth/current-user.server', () => ({
  getCurrentUser: () => getCurrentUserMock(),
}))

vi.mock('@/infra/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    [Symbol.asyncDispose]: async () => {},
    from: fromMock,
  })),
}))

import { POST } from '../app/api/transcripts/route'
import { EXPECTED_USER_HEADER } from '@/lib/auth/account-boundary'

const USER_ID = '00000000-0000-0000-0000-000000000001'
const INTENT = 'intent-abc'

interface QueryResult {
  data: unknown
  error: unknown
}

// A single shared `transcripts` builder. The dedup pre-check and the 23505 re-read
// both use `.select(cols).eq().eq().maybeSingle()`, so maybeSingle results are
// drained from a queue; the insert path uses `.insert().select().single()`.
function makeTranscriptsBuilder(opts: {
  maybeSingleQueue: QueryResult[]
  insertResult: QueryResult
}) {
  const maybeSingle = vi.fn(
    async () => opts.maybeSingleQueue.shift() ?? { data: null, error: null }
  )
  const select = vi.fn(() => ({
    eq: vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle })) })),
  }))
  const single = vi.fn(async () => opts.insertResult)
  const insert = vi.fn(() => ({ select: vi.fn(() => ({ single })) }))
  return { select, insert, spies: { select, insert, single, maybeSingle } }
}

const canonicalRow = {
  id: '00000000-0000-0000-0000-0000000000aa',
  status: 'created',
  title: 'audio.webm',
  source_object_key: null,
  created_at: '2026-06-15T00:00:00Z',
  updated_at: '2026-06-15T00:00:00Z',
}

function installTranscripts(builder: { select: unknown; insert: unknown }) {
  fromMock.mockImplementation((table: string) => {
    if (table === 'transcripts') return builder
    return {}
  })
}

describe('POST /api/transcripts upload-intent idempotency', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getCurrentUserMock.mockResolvedValue({ id: USER_ID, email: '' })
  })

  test('pre-check hit returns the canonical transcript without inserting', async () => {
    const builder = makeTranscriptsBuilder({
      maybeSingleQueue: [{ data: canonicalRow, error: null }],
      insertResult: { data: null, error: null },
    })
    installTranscripts(builder)

    const req = {
      headers: new Headers({ [EXPECTED_USER_HEADER]: '00000000-0000-0000-0000-000000000001' }),
      json: async () => ({ filename: 'audio.webm', upload_intent_id: INTENT }),
    } as any

    const res = await POST(req)
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.transcript.id).toBe(canonicalRow.id)
    expect(json.deduped).toBe(true)
    expect(builder.spies.insert).not.toHaveBeenCalled()
  })

  test('fresh create inserts with the intent id and is not deduped', async () => {
    const builder = makeTranscriptsBuilder({
      maybeSingleQueue: [{ data: null, error: null }],
      insertResult: { data: canonicalRow, error: null },
    })
    installTranscripts(builder)

    const req = {
      headers: new Headers({ [EXPECTED_USER_HEADER]: '00000000-0000-0000-0000-000000000001' }),
      json: async () => ({ filename: 'audio.webm', upload_intent_id: INTENT }),
    } as any

    const res = await POST(req)
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.deduped).toBe(false)
    expect(json.transcript.id).toBe(canonicalRow.id)
    expect(builder.spies.insert).toHaveBeenCalledTimes(1)
  })

  test('a 23505 race re-reads and returns the canonical transcript', async () => {
    const builder = makeTranscriptsBuilder({
      // pre-check miss, then the post-23505 re-read hits the canonical row.
      maybeSingleQueue: [
        { data: null, error: null },
        { data: canonicalRow, error: null },
      ],
      insertResult: { data: null, error: { code: '23505', message: 'duplicate key' } },
    })
    installTranscripts(builder)

    const req = {
      headers: new Headers({ [EXPECTED_USER_HEADER]: '00000000-0000-0000-0000-000000000001' }),
      json: async () => ({ filename: 'audio.webm', upload_intent_id: INTENT }),
    } as any

    const res = await POST(req)
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.deduped).toBe(true)
    expect(json.transcript.id).toBe(canonicalRow.id)
  })

  test('a 23505 with no canonical row surfaces the original error (500)', async () => {
    const builder = makeTranscriptsBuilder({
      maybeSingleQueue: [
        { data: null, error: null }, // pre-check miss
        { data: null, error: null }, // re-read finds nothing → rethrow
      ],
      insertResult: { data: null, error: { code: '23505', message: 'some other unique' } },
    })
    installTranscripts(builder)

    const req = {
      headers: new Headers({ [EXPECTED_USER_HEADER]: '00000000-0000-0000-0000-000000000001' }),
      json: async () => ({ filename: 'audio.webm', upload_intent_id: INTENT }),
    } as any

    const res = await POST(req)
    expect(res.status).toBe(500)
  })
})
