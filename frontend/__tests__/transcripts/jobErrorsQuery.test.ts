const mockFrom = jest.fn()
jest.mock('@/infra/supabase/client', () => ({ createClient: () => ({ from: mockFrom }) }))

const { fetchJobErrors } = jest.requireActual<typeof import('@/lib/supabase/queries')>('@/lib/supabase/queries')

function mockAnswers(answer: (ids: string[]) => { data: unknown; error: unknown }) {
  const asked: string[][] = []
  mockFrom.mockImplementation(() => {
    const builder = {
      select: () => builder,
      in: (_column: string, ids: string[]) => { asked.push(ids); return builder },
      eq: () => builder,
      order: () => builder,
      limit: async () => answer(asked[asked.length - 1]),
    }
    return builder
  })
  return asked
}

test('asks for up to 100 transcripts at a time and keeps the stored messages', async () => {
  const ids = Array.from({ length: 101 }, (_, index) => `t${index}`)
  const asked = mockAnswers((batch) => ({
    data: batch.map((id) => ({
      id,
      jobs: id === 't0' ? [] : id === 't1' ? [{ error_message: null, error_type: null }]
        : [{ error_message: `${id} broke`, error_type: id === 't2' ? 'keyterm_error' : null }],
    })),
    error: null,
  }))
  const errors = await fetchJobErrors(ids)
  expect(asked.map((batch) => batch.length)).toEqual([100, 1])
  expect(errors.has('t0')).toBe(false)
  expect(errors.has('t1')).toBe(false)
  expect(errors.get('t2')).toEqual({ error: 't2 broke', error_type: 'keyterm_error' })
  expect(errors.get('t100')).toEqual({ error: 't100 broke', error_type: 'transcription_error' })
})

test('a failed query is an error, not "no message"', async () => {
  mockAnswers(() => ({ data: null, error: { code: '', message: 'Failed to fetch' } }))
  await expect(fetchJobErrors(['t0'])).rejects.toMatchObject({ message: 'Failed to fetch' })
})
