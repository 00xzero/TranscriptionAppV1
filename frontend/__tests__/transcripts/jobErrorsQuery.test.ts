import { expect, test, vi } from 'vitest'
const mockFrom = vi.fn()
vi.mock('@/infra/supabase/client', () => ({ createClient: () => ({ from: mockFrom }) }))

const { fetchJobErrors } = await vi.importActual<typeof import('@/lib/supabase/queries')>('@/lib/supabase/queries')

function mockAnswer(answer: { data: unknown; error: unknown }) {
  mockFrom.mockImplementation(() => {
    const builder = {
      select: () => builder,
      in: () => builder,
      eq: () => builder,
      order: () => builder,
      limit: async () => answer,
    }
    return builder
  })
}

test('keeps the stored messages and leaves out a transcript without one', async () => {
  mockAnswer({
    data: [
      { id: 't0', jobs: [] },
      { id: 't1', jobs: [{ error_message: null, error_type: null }] },
      { id: 't2', jobs: [{ error_message: 't2 broke', error_type: 'keyterm_error' }] },
      { id: 't3', jobs: [{ error_message: 't3 broke', error_type: null }] },
    ],
    error: null,
  })
  expect(await fetchJobErrors(['t0', 't1', 't2', 't3'])).toEqual(new Map([
    ['t2', { error: 't2 broke', error_type: 'keyterm_error' }],
    ['t3', { error: 't3 broke', error_type: 'transcription_error' }],
  ]))
})

test('a failed query is an error, not "no message"', async () => {
  mockAnswer({ data: null, error: { code: '', message: 'Failed to fetch' } })
  await expect(fetchJobErrors(['t0'])).rejects.toMatchObject({ message: 'Failed to fetch' })
})
