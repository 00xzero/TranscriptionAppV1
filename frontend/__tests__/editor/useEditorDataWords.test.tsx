import { afterEach, beforeEach, describe, expect, it, type Mock, type MockInstance, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import * as supabaseQueries from '@/lib/supabase/queries'
import { useEditorData } from '@/app/(app)/editor/[id]/hooks/useEditorData'
import type { EditorTranscript } from '@/contracts/editor'

const mockToast = vi.fn()
vi.mock('@/lib/auth/AuthProvider', async () => (await import('@/__tests__/helpers/auth')).authProviderMock)
vi.mock('@/components/ui/toaster', () => ({
  toast: (...args: unknown[]) => mockToast(...args),
}))

const fetchSegmentWordSets = supabaseQueries.fetchSegmentWordSets as Mock
const fetchTranscriptData = supabaseQueries.fetchTranscriptData as Mock
const fetchTranscriptById = supabaseQueries.fetchTranscriptById as Mock

const SEG = '11111111-1111-4111-8111-111111111111'
const SEG_B = '22222222-2222-4222-8222-222222222222'
const segment = (id: string, revision: number) => ({
  id, transcript_id: 't1', user_id: 'u1', speaker_id: null, diarization_index: null, start_ms: 0, end_ms: 1000, text: 'hello world',
  is_edited: false, is_filler: false, algo_version: 'test', revision,
  created_at: '2026-10-13T00:00:00Z', updated_at: '2026-10-13T00:00:00Z',
})
const word = (order_index: number, text: string, start_ms: number, end_ms: number) => ({
  id: `00000000-0000-4000-8000-${String(order_index + 1).padStart(12, '0')}`,
  start_ms,
  end_ms,
  text,
  punctuated_text: null,
  order_index,
})

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

let reloadContent: Mock
const refreshSpeakers = vi.fn(async () => true)
const render = (id = 't1') => renderHook(({ transcriptId }) => useEditorData(transcriptId, reloadContent, refreshSpeakers), {
  initialProps: { transcriptId: id },
})

beforeEach(() => {
  global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ url: 'https://media.test/a.webm' }) })) as unknown as typeof fetch
  mockToast.mockClear()
  reloadContent = vi.fn()
  fetchSegmentWordSets.mockReset()
  fetchTranscriptData.mockResolvedValue({ items: [segment(SEG, 0)] })
})

it('loads the words grouped per segment', async () => {
  fetchSegmentWordSets.mockResolvedValue([{ id: SEG, revision: 0, words: [word(1, 'world', 300, 600), word(0, 'hello', 0, 300)] }])
  const { result } = render()

  await waitFor(() => expect(result.current.wordsBySegment.get(SEG)).toBeDefined())
  expect(result.current.wordsBySegment.get(SEG)).toEqual([
    { id: word(0, '', 0, 0).id, text: 'hello', startMs: 0, endMs: 300 },
    { id: word(1, '', 0, 0).id, text: 'world', startMs: 300, endMs: 600 },
  ])
  expect(fetchSegmentWordSets).toHaveBeenCalledWith('t1')
  expect(reloadContent).not.toHaveBeenCalled()
})

it('shows a metadata Retry even while initial segments are still loading', async () => {
  const data = deferred<{ items: unknown[] }>()
  fetchTranscriptData.mockReturnValue(data.promise)
  fetchSegmentWordSets.mockResolvedValue([])
  fetchTranscriptById.mockRejectedValueOnce(new Error('metadata read failed'))
    // The text's own check that the transcript is finished.
    .mockResolvedValueOnce({ status: 'completed' })
    .mockResolvedValueOnce({
      title: 'Retried title', waveform_status: 'skipped', status: 'completed',
      project_id: null, created_at: '2024-01-01T00:00:00Z', engine: 'deepgram',
      model: null, engine_model: null, duration_seconds: null,
    })
  const { result } = render()

  await waitFor(() => expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({
    title: "Couldn't load transcript details",
    action: expect.objectContaining({ label: 'Retry' }),
  })))
  expect(result.current.isLoaded()).toBe(false)
  const failure = mockToast.mock.calls.find(([options]) => options.title === "Couldn't load transcript details")
  await act(async () => { failure![0].action.onClick() })
  expect(result.current.transcriptTitle).toBe('Retried title')
})

const seed: EditorTranscript = {
  title: 'Cached title', project_id: null, status: 'completed', waveform_status: 'skipped',
  created_at: '2024-01-01T00:00:00Z', engine: 'deepgram', model: null, engine_model: null, duration_seconds: 60, meeting_date: null,
}

it('keeps visible seeded details when revalidation fails without offering Retry', async () => {
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const failure = new Error('metadata read failed')
  fetchTranscriptById.mockRejectedValueOnce(failure)
  fetchSegmentWordSets.mockResolvedValue([{ id: SEG, revision: 0, words: [] }])
  try {
    const { result } = renderHook(() => useEditorData('t1', reloadContent, refreshSpeakers, seed))
    await waitFor(() => expect(warning).toHaveBeenCalledWith(
      '[useEditorData] failed to refresh transcript metadata', failure,
    ))
    expect(result.current.transcriptTitle).toBe('Cached title')
    expect(mockToast).not.toHaveBeenCalled()
  } finally {
    warning.mockRestore()
  }
})

it('revalidates seeded details and retains the seed for malformed fields', async () => {
  const metadata = deferred<unknown>()
  fetchTranscriptById.mockReturnValueOnce(metadata.promise)
  fetchSegmentWordSets.mockResolvedValue([{ id: SEG, revision: 0, words: [] }])
  const { result } = renderHook(() => useEditorData('t1', reloadContent, refreshSpeakers, seed))
  expect(result.current.transcriptTitle).toBe('Cached title')
  await act(async () => metadata.resolve({
    ...seed, title: 'Current title', project_id: SEG_B, duration_seconds: 'invalid',
  }))
  expect(result.current.transcriptTitle).toBe('Current title')
  expect(result.current.transcriptProjectId).toBe(SEG_B)
  expect(result.current.transcriptDurationSecs).toBe(60)
  expect(mockToast).not.toHaveBeenCalled()
})

it('keeps a local rename completed while seeded details are revalidating', async () => {
  const metadata = deferred<EditorTranscript>()
  fetchTranscriptById.mockReturnValueOnce(metadata.promise)
  fetchSegmentWordSets.mockResolvedValue([{ id: SEG, revision: 0, words: [] }])
  const { result } = renderHook(() => useEditorData('t1', reloadContent, refreshSpeakers, seed))
  act(() => result.current.setTranscriptTitle('Just renamed'))
  await act(async () => metadata.resolve({ ...seed, title: 'Earlier title' }))
  expect(result.current.transcriptTitle).toBe('Just renamed')
})

// Codex: a split elsewhere between reading the segments and their words must
// not pair a segment with words from another revision.
it('does not use words read at another revision; it reloads segments and words together', async () => {
  // The segment was shown at revision 0; by the time its words were read,
  // another tab had split it (revision 1, a new second half).
  fetchSegmentWordSets.mockResolvedValue([
    { id: SEG, revision: 1, words: [word(0, 'hello', 0, 300)] },
    { id: SEG_B, revision: 0, words: [word(1, 'world', 300, 600)] },
  ])
  const { result } = render()

  await waitFor(() => expect(reloadContent).toHaveBeenCalledTimes(1))
  expect(result.current.wordsBySegment.size).toBe(0)
})

// CodeRabbit: a slow first load must not overwrite newer words a reload stored.
it('keeps words stored while the first load was in flight', async () => {
  const late = deferred<unknown[]>()
  fetchSegmentWordSets.mockReturnValue(late.promise)
  const { result } = render()
  await waitFor(() => expect(result.current.segments).toHaveLength(1))

  // A reload stores the words of a newer shape first.
  const newer = new Map([[SEG, [{ id: word(0, '', 0, 0).id, text: 'newer', startMs: 0, endMs: 300 }]]])
  act(() => result.current.setWordsBySegment(newer))

  // The first load lands later, still in step with the segments it saw.
  await act(async () => { late.resolve([{ id: SEG, revision: 0, words: [word(0, 'older', 0, 300)] }]) })
  expect(result.current.wordsBySegment).toBe(newer)
  expect(reloadContent).not.toHaveBeenCalled()
})

it('waits for the segments before judging words that arrive first', async () => {
  const data = deferred<{ items: unknown[] }>()
  fetchTranscriptData.mockReturnValue(data.promise)
  fetchSegmentWordSets.mockResolvedValue([{ id: SEG, revision: 0, words: [word(0, 'hello', 0, 300)] }])
  const { result } = render()

  await act(async () => { data.resolve({ items: [segment(SEG, 0)] }) })
  await waitFor(() => expect(result.current.wordsBySegment.get(SEG)).toHaveLength(1))
  expect(reloadContent).not.toHaveBeenCalled()
})

// Codex: until init shows its segments, a tab-return refresh must wait, or
// init's older rows land over what it reloaded.
it('counts as loaded once its segments are shown, and starts over for another transcript', async () => {
  const data = deferred<{ items: unknown[] }>()
  fetchTranscriptData.mockReturnValue(data.promise)
  fetchSegmentWordSets.mockResolvedValue([])
  const { result, rerender } = render('t1')
  await act(async () => {})
  expect(result.current.isLoaded()).toBe(false)

  await act(async () => { data.resolve({ items: [segment(SEG, 0)] }) })
  await waitFor(() => expect(result.current.segments).toHaveLength(1))
  expect(result.current.isLoaded()).toBe(true)

  fetchTranscriptData.mockReturnValue(new Promise(() => {}))
  rerender({ transcriptId: 't2' })
  expect(result.current.isLoaded()).toBe(false)
})

it('shows segments without waiting for the words', async () => {
  fetchSegmentWordSets.mockReturnValue(new Promise(() => {}))
  const { result } = render()

  await waitFor(() => expect(result.current.segments).toHaveLength(1))
  expect(result.current.wordsBySegment.size).toBe(0)
})

it('reports a failed load, keeps the even-spacing fallback, and retries with a reload of both', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  fetchSegmentWordSets.mockRejectedValueOnce(new Error('permission denied for table words'))
  const { result } = render()

  await waitFor(() => expect(mockToast).toHaveBeenCalled())
  const toast = mockToast.mock.calls[0][0]
  expect(toast).toMatchObject({ title: "Couldn't load word timings", variant: 'error' })
  expect(result.current.wordsBySegment.size).toBe(0)
  await waitFor(() => expect(result.current.segments).toHaveLength(1))

  act(() => toast.action.onClick())
  expect(reloadContent).toHaveBeenCalledTimes(1)
  error.mockRestore()
})

it('turns a synchronous throw into the same reported failure', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  fetchSegmentWordSets.mockImplementationOnce(() => { throw new Error('boom') })
  const { result } = render()

  await waitFor(() => expect(mockToast).toHaveBeenCalled())
  await waitFor(() => expect(result.current.segments).toHaveLength(1))
  expect(result.current.textState).toBe('shown')
  error.mockRestore()
})

it('discards words that arrive after the transcript changed', async () => {
  const first = deferred<unknown[]>()
  const second = deferred<unknown[]>()
  fetchSegmentWordSets.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)

  const { result, rerender } = render('t1')
  await waitFor(() => expect(fetchSegmentWordSets).toHaveBeenCalledWith('t1'))
  rerender({ transcriptId: 't2' })
  await waitFor(() => expect(fetchSegmentWordSets).toHaveBeenCalledWith('t2'))

  await act(async () => { first.resolve([{ id: SEG, revision: 0, words: [word(0, 'stale', 0, 100)] }]) })
  expect(result.current.wordsBySegment.size).toBe(0)

  await act(async () => { second.resolve([{ id: SEG, revision: 0, words: [word(0, 'fresh', 0, 100)] }]) })
  await waitFor(() => expect(result.current.wordsBySegment.get(SEG)).toMatchObject([{ text: 'fresh', startMs: 0, endMs: 100 }]))
})

describe('loading the text and the audio separately', () => {
  let consoleError: MockInstance
  beforeEach(() => { consoleError = vi.spyOn(console, 'error').mockImplementation(() => {}) })
  afterEach(() => { consoleError.mockRestore(); vi.useRealTimers() })
  const answerWith = (...answers: (() => Promise<unknown>)[]) => {
    const fetchMock = vi.fn()
    for (const answer of answers) fetchMock.mockImplementationOnce(answer)
    global.fetch = fetchMock as unknown as typeof fetch
    return fetchMock
  }
  const url = (value: unknown) => async () => ({ ok: true, json: async () => ({ url: value }) })
  const words = [{ id: SEG, revision: 0, words: [word(0, 'hello', 0, 300)] }]

  it('shows the text while the audio link is stalled', async () => {
    answerWith(() => new Promise(() => {}))
    fetchSegmentWordSets.mockResolvedValue(words)
    const { result } = render()
    await waitFor(() => expect(result.current.textState).toBe('shown'))
    expect(result.current.audioSrc).toBeNull()
    expect(result.current.audioFailed).toBe(false)
  })

  it.each([['no url', url(undefined)], ['an empty url', url('')], ['an error', async () => ({ ok: false, status: 500 })]])(
    'reports a link answer with %s, and Retry loads the audio', async (_case, bad) => {
      const fetchMock = answerWith(bad, url('https://media.test/b.webm'))
      fetchSegmentWordSets.mockResolvedValue(words)
      const { result } = render()
      await waitFor(() => expect(result.current.audioFailed).toBe(true))
      expect(result.current.audioSrc).toBeNull()

      await act(async () => { result.current.retryAudio(); result.current.retryAudio() })
      expect(result.current.audioSrc).toBe('https://media.test/b.webm')
      expect(result.current.audioFailed).toBe(false)
      expect(fetchMock).toHaveBeenCalledTimes(2)
    })

  it('gives up on a hung link after 15 seconds', async () => {
    vi.useFakeTimers()
    answerWith(() => new Promise(() => {}))
    fetchSegmentWordSets.mockResolvedValue(words)
    const { result } = render()
    await act(async () => { await vi.advanceTimersByTimeAsync(14_999) })
    expect(result.current.audioFailed).toBe(false)
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    expect(result.current.audioFailed).toBe(true)
  })

  it('takes its failure toast away once the audio loads, and a late press on it does nothing', async () => {
    const dismiss = vi.fn()
    mockToast.mockReturnValueOnce(dismiss)
    const fetchMock = answerWith(url(''), url('https://media.test/b.webm'))
    fetchSegmentWordSets.mockResolvedValue(words)
    const { result } = render()
    await waitFor(() => expect(result.current.audioFailed).toBe(true))
    const { action } = mockToast.mock.calls[0][0]

    await act(async () => { result.current.retryAudio() })
    expect(dismiss).toHaveBeenCalled()
    await act(async () => { action.onClick() })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(result.current.audioSrc).toBe('https://media.test/b.webm')
  })

  it('aborts the link request on leaving, without reporting it', async () => {
    const fetchMock = answerWith(() => new Promise(() => {}))
    fetchSegmentWordSets.mockResolvedValue(words)
    const { result, unmount } = render()
    await waitFor(() => expect(result.current.textState).toBe('shown'))
    unmount()
    await act(async () => {})
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true)
    expect(mockToast).not.toHaveBeenCalled()
  })

  it('asks for nothing when a failure is retried after leaving', async () => {
    const fetchMock = answerWith(url(''))
    fetchTranscriptData.mockRejectedValueOnce(new Error('DB timeout'))
    fetchSegmentWordSets.mockResolvedValue(words)
    const { result, unmount } = render()
    await waitFor(() => expect(result.current.audioFailed && result.current.textState === 'failed').toBe(true))
    const textReads = fetchTranscriptData.mock.calls.length
    unmount()
    await act(async () => { result.current.retryAudio(); result.current.retryText() })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchTranscriptData).toHaveBeenCalledTimes(textReads)
  })

  it('retries the text as a whole, and a late answer from the first attempt changes nothing', async () => {
    const lateWords = deferred<unknown[]>()
    fetchTranscriptData.mockRejectedValueOnce(new Error('DB timeout'))
    fetchSegmentWordSets.mockReturnValueOnce(lateWords.promise).mockResolvedValueOnce(words)
    const { result } = render()
    await waitFor(() => expect(result.current.textState).toBe('failed'))
    expect(result.current.isLoaded()).toBe(false)

    await act(async () => { result.current.retryText() })
    await waitFor(() => expect(result.current.wordsBySegment.get(SEG)).toHaveLength(1))
    expect(result.current.textState).toBe('shown')
    expect(result.current.isLoaded()).toBe(true)

    await act(async () => { lateWords.resolve([{ id: SEG, revision: 4, words: [] }]) })
    expect(reloadContent).not.toHaveBeenCalled()
    expect(result.current.wordsBySegment.get(SEG)).toHaveLength(1)
    // Shown text can't be loaded over by a late press.
    act(() => result.current.retryText())
    expect(fetchSegmentWordSets).toHaveBeenCalledTimes(2)
  })

  it('keeps the text of an unfinished transcript closed when the page could not check it, until Retry finds it finished', async () => {
    fetchTranscriptById.mockResolvedValueOnce({ status: 'processing' }).mockResolvedValueOnce({ status: 'processing' })
    fetchSegmentWordSets.mockResolvedValue(words)
    const { result } = render()
    await waitFor(() => expect(result.current.textState).toBe('failed'))
    expect(result.current.segments).toHaveLength(0)
    await act(async () => { result.current.retryText() })
    expect(result.current.textState).toBe('shown')
  })

  it('says nothing about word timings when the text itself failed', async () => {
    fetchTranscriptData.mockRejectedValueOnce(new Error('DB timeout'))
    fetchSegmentWordSets.mockRejectedValueOnce(new Error('DB timeout'))
    const { result } = render()
    await waitFor(() => expect(result.current.textState).toBe('failed'))
    await act(async () => {})
    expect(mockToast).not.toHaveBeenCalled()
  })

  it('shows text that is ready without its speakers once they have stalled for 10 seconds', async () => {
    vi.useFakeTimers()
    fetchSegmentWordSets.mockResolvedValue(words)
    ;(supabaseQueries.fetchSpeakers as Mock).mockReturnValueOnce(new Promise(() => {}))
    const { result } = render()
    await act(async () => { await vi.advanceTimersByTimeAsync(9_999) })
    expect(result.current.textState).toBe('loading')
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    expect(result.current.textState).toBe('shown')
    expect(result.current.segments).toHaveLength(1)
    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Couldn't load speakers" }))
  })
})
