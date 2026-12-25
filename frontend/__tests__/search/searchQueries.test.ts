/** @vitest-environment node */
import { beforeEach, expect, test, vi } from 'vitest'
import { searchTerms } from '@/core/search/query'

const mockRpc = vi.fn()
vi.mock('@/infra/supabase/client', () => ({ createClient: () => ({ rpc: mockRpc }) }))

// vitest.setup.ts globally mocks this module, so reach past it for the real code.
const { searchTranscripts, fetchMeetingDays } =
  await vi.importActual<typeof import('@/lib/supabase/queries')>('@/lib/supabase/queries')

const id = '11111111-1111-4111-8111-111111111111'
const stamp = '2026-11-01T00:00:00+00:00'
const answer = {
  line_count: 1, transcript_count: 1, unnamed_line_count: null, unfiltered: null, titles: [],
  terms: [{ word: 'sign', found: true, words: ['sign', 'signs'] }],
  transcripts: [{ id, title: null, meeting_date: '2026-05-06', created_at: stamp, duration_seconds: 60, line_count: 1,
    lines: [{ id, start_ms: 0, speaker_id: null, text: 'Please sign.' }] }],
  speakers: [{ id, transcript_id: id, ordinal: 0, custom_label: null, person_id: null, talk_ms: 1000 }],
}

/** Answers as PostgREST's builder does: awaited, or first given a signal. */
const answering = (data: unknown) => {
  const call = { abortSignal: vi.fn(() => call), then: (done: (value: unknown) => unknown) => Promise.resolve({ data, error: null }).then(done) }
  mockRpc.mockReturnValue(call)
  return call
}
beforeEach(() => { mockRpc.mockReset() })

test('a search sends its terms, filters and time zone, and reads the answer', async () => {
  answering(answer)
  await expect(searchTranscripts({ terms: searchTerms('sign '), filters: { tag_ids: [id] }, timeZone: 'Europe/London' })).resolves.toEqual(answer)
  expect(mockRpc.mock.calls).toEqual([['search_transcripts', {
    p_terms: [{ word: 'sign', forms: ['sign', 'signs', 'signed', 'signing'], unfinished: false }],
    p_filters: { tag_ids: [id] }, p_time_zone: 'Europe/London', p_near: false, p_transcript_offset: 0, p_line_offset: 0,
  }]])
})

test('a signal reaches the request, so an old search can be dropped', async () => {
  const { signal } = new AbortController()
  const search = answering(answer)
  await searchTranscripts({ terms: [], filters: {}, timeZone: 'UTC' }, signal)
  expect(search.abortSignal).toHaveBeenCalledWith(signal)
  const days = answering([{ day: '2026-05-06', count: 2 }])
  await expect(fetchMeetingDays({}, 'UTC', signal)).resolves.toEqual([{ day: '2026-05-06', count: 2 }])
  expect(days.abortSignal).toHaveBeenCalledWith(signal)
})

test('a filter that is not one is refused before anything is sent', async () => {
  await expect(searchTranscripts({ terms: [], filters: { from: 'soon' }, timeZone: 'UTC' })).rejects.toMatchObject({ code: 'SP003' })
  await expect(fetchMeetingDays({ tags: [] } as never, 'UTC')).rejects.toMatchObject({ code: 'SP003' })
  expect(mockRpc).not.toHaveBeenCalled()
})
