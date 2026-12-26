import { beforeEach, describe, expect, test, vi } from 'vitest'
import React from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { SearchAnswer, SearchRequest } from '@/contracts/search'
import { SearchProvider, useOpenSearch } from '@/components/Search/SearchProvider'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { markLine } from '@/core/search/marks'
import { setLeaveGuard } from '@/lib/editor/leaveGuard'
import { setOpenTranscript, takeWords } from '@/lib/search/openLine'
import { DateFormatsProvider } from '@/lib/settings/DateFormats'
import { updatePreferences } from '@/lib/settings/preferences'
import { fetchLinesAround, fetchMeetingDays, fetchPeopleDirectory, fetchPersonAppearances, fetchTranscriptOpening, searchTranscripts } from '@/lib/supabase/queries'
import { makeProject, makeTranscript, projectProviderData, transcriptProviderData } from '../projects/fixtures'

const mocks = vi.hoisted(() => ({ pathname: '/', push: vi.fn(), projects: {} as unknown, transcripts: {} as unknown }))
vi.mock('next/navigation', () => ({
  usePathname: () => mocks.pathname,
  useRouter: () => ({ push: mocks.push, replace: vi.fn(), back: vi.fn() }),
}))
vi.mock('@/lib/auth/AuthProvider', () => ({ useAuth: () => ({ userId: 'u1', ready: true }) }))
vi.mock('@/lib/projects/ProjectsProvider', () => ({
  useProjectsData: () => mocks.projects,
  useTranscriptsData: () => mocks.transcripts,
}))
vi.mock('@/core/search/marks', { spy: true })
vi.mock('@/lib/supabase/queries', () => ({
  searchTranscripts: vi.fn(), fetchMeetingDays: vi.fn(), fetchLinesAround: vi.fn(), fetchPeopleDirectory: vi.fn(),
  fetchPersonAppearances: vi.fn(), fetchTranscriptOpening: vi.fn(),
}))

const STAMP = '2026-09-01T12:00:00Z'
const answerWith = (over: Partial<SearchAnswer> = {}): SearchAnswer => ({
  line_count: 0, transcript_count: 0, unnamed_line_count: null, unfiltered: null, titles: [], terms: [], transcripts: [], speakers: [], ...over,
})
const line = (id: string, start_ms: number, text: string) => ({ id, start_ms, speaker_id: null, text })
const meeting = (id: string, lines: ReturnType<typeof line>[], line_count = lines.length) => ({
  id, title: `Meeting ${id}`, meeting_date: '2026-05-06', created_at: STAMP, duration_seconds: 60, line_count, lines,
})
const said = (word: string, transcripts: ReturnType<typeof meeting>[], over: Partial<SearchAnswer> = {}) => answerWith({
  terms: [{ word, found: true, words: [word] }],
  line_count: transcripts.reduce((sum, { line_count }) => sum + line_count, 0),
  transcript_count: transcripts.length, transcripts, ...over,
})
const wordsOf = ({ terms }: SearchRequest) => terms.map((term) => ('word' in term ? term.word : '')).join(' ')

const search = vi.mocked(searchTranscripts)
const requests = () => search.mock.calls.map(([request]) => request)
/** A request answered when the test says so. */
function held() {
  let answer!: (value: SearchAnswer) => void
  let fail!: (error: Error) => void
  const promise = new Promise<SearchAnswer>((resolve, reject) => { answer = resolve; fail = reject })
  return { promise, answer: (value: SearchAnswer) => act(async () => answer(value)), fail: () => act(async () => fail(new Error('offline'))) }
}

function Opener() {
  const open = useOpenSearch()
  return <button type="button" onClick={open}>Open search</button>
}
const app = (extra?: React.ReactNode) => (
  <TooltipProvider><DateFormatsProvider><SearchProvider><Opener />{extra}</SearchProvider></DateFormatsProvider></TooltipProvider>
)
const box = () => screen.getByRole<HTMLInputElement>('combobox', { name: 'Search everything said' })
/** The result the box points a screen reader at. */
const current = () => document.getElementById(box().getAttribute('aria-activedescendant') ?? '')
const results = () => screen.getByRole('listbox', { name: 'Results' })

async function openWith(typed?: string) {
  const user = userEvent.setup()
  const view = render(app())
  await user.click(screen.getByRole('button', { name: 'Open search' }))
  if (typed) await user.type(box(), typed)
  return { user, ...view }
}

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  mocks.pathname = '/'
  mocks.projects = projectProviderData([])
  mocks.transcripts = transcriptProviderData([])
  window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as never
  search.mockReset().mockResolvedValue(answerWith())
  vi.mocked(fetchMeetingDays).mockResolvedValue([])
  vi.mocked(fetchLinesAround).mockImplementation(async (_, { id, start_ms }) => [{ id, start_ms, speaker_id: null, text: 'the line itself' }])
  vi.mocked(fetchPeopleDirectory).mockResolvedValue({ people: [], organisations: [] })
  vi.mocked(fetchPersonAppearances).mockResolvedValue([])
  vi.mocked(fetchTranscriptOpening).mockResolvedValue({ speakers: [], lines: [] })
})

describe('asking', () => {
  test('waits for a pause in the typing, and asks once', async () => {
    search.mockResolvedValue(said('budget', [meeting('a', [line('l1', 1000, 'The budget holds.')])]))
    await openWith('budget')
    expect(await screen.findByRole('option', { name: /The budget holds/ })).toBeInTheDocument()
    expect(requests().map(wordsOf)).toEqual(['budget'])
    expect(screen.getByRole('status')).toHaveTextContent('1 match in 1 transcript')
  })

  test('Enter asks without waiting, and opens nothing of the earlier search', async () => {
    search.mockResolvedValueOnce(said('budget', [meeting('a', [line('l1', 1000, 'The budget holds.')])]))
    const { user } = await openWith('budget')
    await screen.findByRole('option', { name: /The budget holds/ })
    const next = held()
    search.mockReturnValueOnce(next.promise)
    fireEvent.change(box(), { target: { value: 'risk' } })
    await user.keyboard('{Enter}{Enter}')
    await user.dblClick(screen.getByRole('option', { name: /The budget holds/ }))
    expect(mocks.push).not.toHaveBeenCalled()
    await next.answer(said('risk', [meeting('b', [line('l2', 0, 'The risk log.')])]))
    expect(await screen.findByRole('option', { name: /The risk log/ })).toBeInTheDocument()
    await user.keyboard('{Enter}')
    expect(mocks.push).toHaveBeenCalledWith('/editor/b?line=l2&t=0')
  })

  test('the same search typed again after clearing opens nothing until it is answered', async () => {
    mocks.transcripts = transcriptProviderData([makeTranscript({ id: 'newest', title: 'Newest' })])
    const again = held()
    search.mockResolvedValueOnce(said('budget', [meeting('a', [line('l1', 0, 'The budget holds.')])])).mockReturnValueOnce(again.promise)
    const { user } = await openWith('budget')
    await screen.findByRole('option', { name: /The budget holds/ })
    await user.clear(box())
    await user.click(box())
    await user.paste('budget')
    await user.keyboard('{Enter}')
    expect(mocks.push).not.toHaveBeenCalled()
    await again.answer(said('budget', [meeting('a', [line('l1', 0, 'The budget holds.')])]))
    await user.keyboard('{Enter}')
    expect(mocks.push).toHaveBeenCalledWith('/editor/a?line=l1&t=0')
  })

  test('an answer that comes after the next search is dropped', async () => {
    const [late, next] = [held(), held()]
    search.mockReturnValueOnce(late.promise).mockReturnValueOnce(next.promise)
    const { user } = await openWith('budget')
    await waitFor(() => expect(search).toHaveBeenCalledTimes(1))
    await user.clear(box())
    await user.type(box(), 'risk')
    await waitFor(() => expect(search).toHaveBeenCalledTimes(2))
    expect(search.mock.calls[0][1]?.aborted).toBe(true)
    await next.answer(said('risk', [meeting('b', [line('l2', 0, 'The risk log.')])]))
    await late.answer(said('budget', [meeting('a', [line('l1', 0, 'The budget holds.')])]))
    expect(screen.getByRole('option', { name: /The risk log/ })).toBeInTheDocument()
    expect(screen.queryByText(/budget holds/)).not.toBeInTheDocument()
  })

  test('nothing is asked while an input method is still building a word', async () => {
    await openWith()
    fireEvent.compositionStart(box())
    fireEvent.change(box(), { target: { value: 'よさん' } })
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)))
    expect(search).not.toHaveBeenCalled()
    fireEvent.compositionEnd(box())
    await waitFor(() => expect(search).toHaveBeenCalledTimes(1))
  })

  test('a word nobody said is looked for again by spelling, and is not called missing meanwhile', async () => {
    const spelled = held()
    search.mockResolvedValueOnce(answerWith({ terms: [{ word: 'bugdet', found: false }] })).mockReturnValueOnce(spelled.promise)
    await openWith('bugdet')
    expect(await screen.findByText('Checking spellings…')).toBeInTheDocument()
    expect(screen.queryByText(/Nothing matches/)).not.toBeInTheDocument()
    await waitFor(() => expect(requests().at(-1)?.near).toBe(true))
    await spelled.answer(said('budget', [meeting('a', [line('l1', 0, 'The budget holds.')])]))
    expect(screen.getByRole('option', { name: /The budget holds/ }).querySelector('mark')).toHaveTextContent('budget')
  })

  test('a failure keeps the old results out of reach and offers another try', async () => {
    search.mockResolvedValueOnce(said('budget', [meeting('a', [line('l1', 0, 'The budget holds.')])]))
    const { user } = await openWith('budget')
    await screen.findByRole('option', { name: /The budget holds/ })
    search.mockRejectedValueOnce(Object.assign(new Error('failed on budgets'), { details: 'budgets' }))
    const stored = vi.spyOn(Storage.prototype, 'setItem')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await user.type(box(), 's')
    const again = await screen.findByRole('button', { name: 'Try again' })
    await user.dblClick(screen.getByRole('option', { name: /The budget holds/ }))
    expect(mocks.push).not.toHaveBeenCalled()
    // What was typed is private: it goes to no log, storage or address.
    expect(console.error).toHaveBeenCalled()
    for (const place of [vi.mocked(console.error), stored]) {
      expect(place.mock.calls.flat().map((said) => (said instanceof Error ? said.message : JSON.stringify(said))).join()).not.toContain('budget')
    }
    expect(window.location.href).not.toContain('budget')
    search.mockResolvedValueOnce(said('budgets', [meeting('b', [line('l2', 0, 'Two budgets.')])]))
    await user.click(again)
    expect(await screen.findByRole('option', { name: /Two budgets/ })).toBeInTheDocument()
  })
})

describe('the list', () => {
  const two = said('risk', [
    meeting('a', [line('l3', 3000, 'third risk'), line('l1', 1000, 'first risk')]),
    meeting('b', [line('l9', 0, 'other risk')]),
  ])

  test('the arrow keys move through it while the box keeps the focus', async () => {
    search.mockResolvedValue(two)
    const { user } = await openWith('risk')
    await waitFor(() => expect(current()).toHaveTextContent('first risk'))
    await user.keyboard('{ArrowDown}')
    expect(current()).toHaveTextContent('third risk')
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}')
    expect(current()).toHaveTextContent('other risk')
    expect(box()).toHaveFocus()
    expect(within(results()).getAllByRole('option', { selected: true })).toHaveLength(1)
  })

  test('the arrow buttons move through it too, stop at its ends, and light up with the keys', async () => {
    search.mockResolvedValue(two)
    const { user } = await openWith('risk')
    await waitFor(() => expect(current()).toHaveTextContent('first risk'))
    const up = screen.getByRole('button', { name: 'Previous result' })
    const down = screen.getByRole('button', { name: 'Next result' })
    await user.click(down)
    expect(current()).toHaveTextContent('third risk')
    expect(box()).toHaveFocus()
    await user.click(up)
    expect(current()).toHaveTextContent('first risk')

    const atRest = down.className
    await user.keyboard('{ArrowDown}')
    expect(down.className).not.toBe(atRest)
    await waitFor(() => expect(down.className).toBe(atRest))

    for (let i = 0; i < 6; i++) await user.click(down)
    expect(current()).toHaveTextContent('other risk')
    expect(down).toHaveAttribute('aria-disabled', 'true')
    expect(up).not.toHaveAttribute('aria-disabled')
  })

  test('the rest of a meeting is read in order, and choosing goes on from the first line it added', async () => {
    const all = Array.from({ length: 5 }, (_, i) => line(`l${i}`, i * 1000, `risk number ${i}`))
    search.mockImplementation(async (request) => said('risk', [meeting('a', request.transcriptId ? all : [all[4], all[0], all[2]], 5)]))
    const { user } = await openWith('risk')
    await user.click(await screen.findByRole('option', { name: '+ 2 more in this meeting' }))
    await waitFor(() => expect(current()).toHaveTextContent('risk number 1'))
    expect(within(results()).getAllByRole('option').map((row) => row.textContent).filter((text) => text?.includes('number')))
      .toEqual(all.map(({ text }) => expect.stringContaining(text)))
  })

  test('a meeting with many matches opens up ten at a time, reading on when it must', async () => {
    const all = Array.from({ length: 28 }, (_, i) => line(`l${i}`, i * 1000, `risk number ${i};`))
    // Its best lines come late; the rest arrives twenty at a time.
    search.mockImplementation(async ({ transcriptId, lineOffset = 0 }) =>
      said('risk', [meeting('a', transcriptId ? all.slice(lineOffset, lineOffset + 20) : [all[4], all[26]], 28)]))
    const { user } = await openWith('risk')
    const listed = () => within(results()).getAllByRole('option', { name: /risk number/ }).map((row) => Number(/number (\d+)/.exec(row.textContent!)![1]))
    const upTo = (end: number) => [...Array(end).keys()]
    await user.click(await screen.findByRole('option', { name: '+ 26 more in this meeting' }))
    await user.click(await screen.findByRole('option', { name: '+ 16 more in this meeting' }))
    expect(await screen.findByRole('option', { name: '+ 6 more in this meeting' })).toBeInTheDocument()
    expect(listed()).toEqual([...upTo(21), 26])
    expect(current()).toHaveTextContent('risk number 11;')
    await user.click(screen.getByRole('option', { name: '+ 6 more in this meeting' }))
    await waitFor(() => expect(listed()).toEqual(upTo(28)))
    expect(screen.queryByRole('option', { name: /more in this meeting/ })).not.toBeInTheDocument()
  })

  test('a match picked in the preview is listed, with those before it and no more', async () => {
    const all = Array.from({ length: 28 }, (_, i) => line(`l${i}`, i * 1000, `risk number ${i};`))
    search.mockImplementation(async ({ transcriptId }) => said('risk', [meeting('a', transcriptId ? all : all.slice(0, 3), 28)]))
    const { user } = await openWith('risk')
    await user.click(await screen.findByRole('option', { name: /Meeting a/ }))
    await user.click(await screen.findByRole('button', { name: /risk number 14;/ }))
    expect(current()).toHaveTextContent('risk number 14;')
    expect(within(results()).getAllByRole('option', { name: /risk number/ })).toHaveLength(15)
    expect(screen.getByRole('option', { name: '+ 13 more in this meeting' })).toBeInTheDocument()
  })

  test('the chosen match stays chosen when lines before it match since', async () => {
    const all = Array.from({ length: 30 }, (_, i) => line(`l${i}`, i * 1000, `risk number ${i};`))
    let matching = all.filter((_, i) => i !== 5)
    search.mockImplementation(async ({ transcriptId }) => said('risk', [meeting('a', transcriptId ? matching : all.slice(0, 3), matching.length)]))
    const { user } = await openWith('risk')
    await user.click(await screen.findByRole('option', { name: /Meeting a/ }))
    await user.click(await screen.findByRole('button', { name: /risk number 14;/ }))
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    matching = all
    await user.click(screen.getByRole('button', { name: 'Open search' }))
    expect(await screen.findByRole('option', { name: /risk number 5;/ })).toBeInTheDocument()
    expect(current()).toHaveTextContent('risk number 14;')
    // Moving off it takes nothing away.
    await user.keyboard('{ArrowUp}')
    expect(current()).toHaveTextContent('risk number 13;')
    expect(within(results()).getByRole('option', { name: /risk number 14;/ })).toBeInTheDocument()
  })

  test('the chosen match is kept when it has moved to a page not read yet', async () => {
    const all = Array.from({ length: 105 }, (_, i) => line(`l${i}`, i * 1000, `risk number ${i};`))
    let matching = all.filter((_, i) => i !== 5)
    search.mockImplementation(async ({ transcriptId, lineOffset = 0 }) =>
      said('risk', [meeting('a', transcriptId ? matching.slice(lineOffset, lineOffset + 100) : all.slice(0, 3), matching.length)]))
    const { user } = await openWith('risk')
    await user.click(await screen.findByRole('option', { name: /Meeting a/ }))
    fireEvent.click(await screen.findByText(/number 100;/))
    expect(current()).toHaveTextContent('risk number 100;')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    matching = all
    await user.click(screen.getByRole('button', { name: 'Open search' }))
    await waitFor(() => expect(within(results()).getByText(/number 5;/)).toBeInTheDocument())
    expect(current()).toHaveTextContent('risk number 100;')
  })

  test('a click chooses a result and one on the chosen opens it, picked in the preview or not', async () => {
    const all = Array.from({ length: 28 }, (_, i) => line(`l${i}`, i * 1000, `risk number ${i};`))
    search.mockImplementation(async ({ transcriptId }) => said('risk', [meeting('a', transcriptId ? all : all.slice(0, 3), 28)]))
    const { user } = await openWith('risk')
    await user.click(await screen.findByRole('option', { name: /risk number 2;/ }))
    expect(mocks.push).not.toHaveBeenCalled()
    await user.click(screen.getByRole('option', { name: /Meeting a/ }))
    await user.click(await screen.findByRole('button', { name: /risk number 14;/ }))
    expect(mocks.push).not.toHaveBeenCalled()
    await user.click(screen.getByRole('option', { name: /risk number 14;/ }))
    expect(mocks.push.mock.calls).toEqual([['/editor/a?line=l14&t=14000']])
  })

  test('a double-click on the button that lists more opens none of what it lists', async () => {
    const all = Array.from({ length: 5 }, (_, i) => line(`l${i}`, i * 1000, `risk number ${i};`))
    search.mockImplementation(async ({ transcriptId }) => said('risk', [meeting('a', transcriptId ? all : all.slice(0, 3), 5)]))
    await openWith('risk')
    fireEvent.click(await screen.findByRole('option', { name: '+ 2 more in this meeting' }), { detail: 1 })
    // Where the button was, by the time of the second click.
    fireEvent.click(await screen.findByRole('option', { name: /risk number 3;/ }), { detail: 2 })
    expect(current()).toHaveTextContent('risk number 3;')
    expect(mocks.push).not.toHaveBeenCalled()
  })

  test('lines that arrive late open up nothing in the next search', async () => {
    const all = Array.from({ length: 28 }, (_, i) => line(`l${i}`, i * 1000, `risk and budget ${i};`))
    const late = held()
    const page = (word: string, lines: typeof all) => said(word, [meeting('a', lines, 28)])
    search.mockImplementation((request) => {
      const word = wordsOf(request)
      if (request.transcriptId && word === 'risk') return late.promise
      return Promise.resolve(page(word, request.transcriptId ? all : all.slice(0, 3)))
    })
    const { user } = await openWith('risk')
    await user.click(await screen.findByRole('option', { name: '+ 25 more in this meeting' }))
    fireEvent.change(box(), { target: { value: 'budget' } })
    await late.answer(page('risk', all))
    await screen.findByText('Match 1 of 28 in this meeting')
    await waitFor(() => expect(requests().some((request) => request.transcriptId && wordsOf(request) === 'budget')).toBe(true))
    expect(await screen.findByRole('option', { name: '+ 25 more in this meeting' })).toBeInTheDocument()
  })

  test('the next transcripts are added below, without any twice', async () => {
    const page = (from: number, count: number) => Array.from({ length: count }, (_, i) => meeting(`t${from + i}`, [line(`l${from + i}`, 0, `risk in ${from + i}`)]))
    search.mockImplementation(async ({ transcriptOffset = 0 }) => said('risk', transcriptOffset ? page(19, 3) : page(0, 20), { transcript_count: 22 }))
    const { user } = await openWith('risk')
    await user.click(await screen.findByRole('option', { name: 'Show more' }))
    expect(await screen.findByRole('option', { name: /risk in 21/ })).toBeInTheDocument()
    expect(screen.getAllByRole('option', { name: /risk in 19/ })).toHaveLength(1)
    expect(screen.queryByRole('option', { name: 'Show more' })).not.toBeInTheDocument()
    expect(requests().at(-1)?.transcriptOffset).toBe(20)
  })

  test('stepping in the preview reaches lines the list did not show', async () => {
    const all = Array.from({ length: 4 }, (_, i) => line(`l${i}`, i * 1000, `risk number ${i}`))
    search.mockImplementation(async (request) => said('risk', [meeting('a', request.transcriptId ? all : all.slice(0, 3), 4)]))
    const { user } = await openWith('risk')
    expect(await screen.findByText('Match 1 of 4 in this meeting')).toBeInTheDocument()
    for (let i = 0; i < 3; i++) await user.click(screen.getByRole('button', { name: 'Next match' }))
    expect(screen.getByText('Match 4 of 4 in this meeting')).toBeInTheDocument()
    expect(current()).toHaveTextContent('risk number 3')
    expect(screen.getByRole('button', { name: 'Next match' })).toHaveAttribute('aria-disabled', 'true')
  })

  test('the button that steps keeps the keyboard’s place', async () => {
    const all = Array.from({ length: 4 }, (_, i) => line(`l${i}`, i * 1000, `risk number ${i}`))
    search.mockImplementation(async (request) => said('risk', [meeting('a', request.transcriptId ? all : all.slice(0, 3), 4)]))
    const { user } = await openWith('risk')
    await screen.findByText('Match 1 of 4 in this meeting')
    screen.getByRole('button', { name: 'Next match' }).focus()
    await user.keyboard('{Enter}{Enter}')
    expect(screen.getByText('Match 3 of 4 in this meeting')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Next match' })).toHaveFocus()
  })

  test('a next match that comes late leaves a newer choice alone', async () => {
    const all = Array.from({ length: 4 }, (_, i) => line(`l${i}`, i * 1000, `risk number ${i}`))
    const other = meeting('b', [line('other', 0, 'other risk')])
    const page = held()
    search.mockImplementation(async ({ transcriptId, lineOffset }) => !transcriptId ? said('risk', [meeting('a', [all[1]], 4), other])
      : lineOffset ? page.promise : said('risk', [meeting('a', all.slice(0, 2), 4)]))
    const { user } = await openWith('risk')
    expect(await screen.findByText('Match 2 of 4 in this meeting')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Next match' }))
    await user.click(screen.getByRole('option', { name: /other risk/ }))
    await page.answer(said('risk', [meeting('a', all.slice(2), 4)]))
    expect(current()).toHaveTextContent('other risk')
  })

  test('a next match still comes when names or projects changed while it was read', async () => {
    const all = Array.from({ length: 4 }, (_, i) => line(`l${i}`, i * 1000, `risk number ${i}`))
    const page = held()
    search.mockImplementation(async ({ transcriptId, lineOffset }) => !transcriptId ? said('risk', [meeting('a', [all[1]], 4)])
      : lineOffset ? page.promise : said('risk', [meeting('a', all.slice(0, 2), 4)]))
    const { user, rerender } = await openWith('risk')
    expect(await screen.findByText('Match 2 of 4 in this meeting')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Next match' }))
    mocks.projects = projectProviderData([makeProject({ id: '31111111-1111-4111-8111-111111111111', name: 'Renamed' })])
    rerender(app())
    await page.answer(said('risk', [meeting('a', all.slice(2), 4)]))
    expect(await screen.findByText('Match 3 of 4 in this meeting')).toBeInTheDocument()
  })

  test('the preview knows every match once the list shows them all', async () => {
    const all = Array.from({ length: 4 }, (_, i) => line(`l${i}`, i * 1000, `risk number ${i}`))
    search.mockImplementation(async ({ transcriptId }) => said('risk', [meeting('a', transcriptId ? all.slice(0, 2) : all.slice(2), 4)]))
    const { user } = await openWith('risk')
    await user.click(await screen.findByRole('option', { name: '+ 2 more in this meeting' }))
    await user.click(await screen.findByRole('option', { name: /Meeting a/ }))
    expect(screen.queryByText(/more, which the list on the left can show/)).not.toBeInTheDocument()
    await user.click(within(results()).getByRole('option', { name: /risk number 3/ }))
    expect(screen.getByText('Match 4 of 4 in this meeting')).toBeInTheDocument()
  })

  test('a title found by name says how long someone spoke once a later page tells', async () => {
    const personId = '21111111-1111-4111-8111-111111111111'
    vi.mocked(fetchPeopleDirectory).mockResolvedValue({ organisations: [], people: [{
      id: personId, name: 'Hana Adler', organisation_id: null, organisation_name: null, preferred_color: '#C73E1D', hidden: false, transcript_count: 1, last_meeting_date: null, last_undated_at: null,
    }] } as never)
    const titled = { id: 'b', title: 'Risk review', meeting_date: '2026-05-06', created_at: STAMP, duration_seconds: 60 }
    const voice = { id: 'v1', transcript_id: 'b', ordinal: 1, person_id: personId, custom_label: null, talk_ms: 60_000 }
    search.mockImplementation(async ({ transcriptOffset = 0 }) => said('risk',
      [transcriptOffset ? meeting('b', [line('l2', 0, 'second risk')]) : meeting('a', [line('l1', 0, 'first risk')])],
      { transcript_count: 2, titles: [titled], speakers: (transcriptOffset ? [voice] : []) as never }))
    const { user } = await openWith('risk')
    await user.click(screen.getByRole('button', { name: 'Person or organisation' }))
    await user.click(await screen.findByRole('option', { name: 'Hana Adler' }))
    await user.keyboard('{Escape}')
    await user.click(await screen.findByRole('option', { name: /first risk/ }))
    await user.click(screen.getByRole('option', { name: 'Show more' }))
    expect(await screen.findByRole('option', { name: /Risk review.*spoke 1 min/ })).toBeInTheDocument()
  })

  test('opening up a meeting keeps its best lines, though they come later than those read', async () => {
    const all = Array.from({ length: 6 }, (_, i) => line(`l${i}`, i * 1000, `risk number ${i}`))
    search.mockImplementation(async ({ transcriptId }) => said('risk', [meeting('a', transcriptId ? all.slice(0, 2) : [all[5]], 6)]))
    const { user } = await openWith('risk')
    await user.click(await screen.findByRole('option', { name: '+ 5 more in this meeting' }))
    expect(await screen.findByRole('option', { name: '+ 3 more in this meeting' })).toBeInTheDocument()
    expect(within(results()).getAllByRole('option', { name: /risk number/ }).map((row) => row.textContent?.slice(-1))).toEqual(['0', '1', '5'])
  })

  test('another page draws none of the lines already there again', async () => {
    search.mockImplementation(async ({ transcriptOffset = 0 }) => said('risk',
      transcriptOffset ? [meeting('c', [line('l3', 0, 'third risk')])] : [meeting('a', [line('l1', 0, 'first risk')]), meeting('b', [line('l2', 0, 'second risk')])],
      { transcript_count: 3 }))
    const { user } = await openWith('risk')
    await screen.findByRole('option', { name: /second risk/ })
    vi.mocked(markLine).mockClear()
    await user.click(screen.getByRole('option', { name: 'Show more' }))
    await screen.findByRole('option', { name: /third risk/ })
    const drawn = vi.mocked(markLine).mock.calls.map(([text]) => text)
    expect(drawn).toContain('third risk')
    expect(drawn).not.toContain('second risk')
  })

  test('matches that couldn’t be read can be tried again from the preview', async () => {
    const all = Array.from({ length: 4 }, (_, i) => line(`l${i}`, i * 1000, `risk number ${i}`))
    let reads = 0
    search.mockImplementation(async ({ transcriptId }) => {
      if (transcriptId && !reads++) throw new Error('offline')
      return said('risk', [meeting('a', transcriptId ? all : [all[2]], 4)])
    })
    const { user } = await openWith('risk')
    expect(await screen.findByText(/The other matches couldn’t be loaded/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Match 3 of 4 in this meeting')).toBeInTheDocument()
  })

  test('says so when the line has changed since', async () => {
    vi.mocked(fetchLinesAround).mockResolvedValue(null)
    search.mockResolvedValue(two)
    await openWith('risk')
    expect(await screen.findByText(/This line has changed since the search/)).toBeInTheDocument()
  })
})

describe('coming back', () => {
  test('the words, the pages loaded and the chosen row are still there, read afresh', async () => {
    const page = (from: number, count: number) => Array.from({ length: count }, (_, i) => meeting(`t${from + i}`, [line(`l${from + i}`, 0, `risk in ${from + i}`)]))
    search.mockImplementation(async ({ transcriptOffset = 0 }) => said('risk', transcriptOffset ? page(20, 2) : page(0, 20), { transcript_count: 22 }))
    const { user } = await openWith('risk')
    await user.click(await screen.findByRole('option', { name: 'Show more' }))
    await user.click(await screen.findByRole('option', { name: /risk in 21/ }))
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    search.mockClear()
    await user.keyboard('{Meta>}k{/Meta}')
    expect(box()).toHaveValue('risk')
    await waitFor(() => expect(results()).not.toHaveAttribute('aria-busy'))
    expect(requests().map(({ transcriptOffset = 0 }) => transcriptOffset)).toEqual([0, 20])
    expect(current()).toHaveTextContent('risk in 21')
  })

  test('a page that was still being read on closing is read again', async () => {
    const all = Array.from({ length: 4 }, (_, i) => line(`l${i}`, i * 1000, `risk number ${i}`))
    const never = held()
    let reads = 0
    search.mockImplementation(async ({ transcriptId }) => !transcriptId ? said('risk', [meeting('a', [all[3]], 4)])
      : reads++ ? said('risk', [meeting('a', all, 4)]) : never.promise)
    const { user } = await openWith('risk')
    await waitFor(() => expect(reads).toBe(1))
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Open search' }))
    expect(await screen.findByText('Match 4 of 4 in this meeting')).toBeInTheDocument()
  })

  test('the list is where it was left, even away from the chosen row', async () => {
    search.mockResolvedValue(said('risk', [meeting('a', [line('l1', 0, 'first risk')]), meeting('b', [line('l2', 0, 'second risk')])]))
    const { user } = await openWith('risk')
    await screen.findByRole('option', { name: /second risk/ })
    results().scrollTop = 300
    fireEvent.scroll(results())
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    const scrolled = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
    await user.click(screen.getByRole('button', { name: 'Open search' }))
    await waitFor(() => expect(results()).not.toHaveAttribute('aria-busy'))
    expect(results().scrollTop).toBe(300)
    expect(scrolled.mock.contexts.filter((row) => results().contains(row as Element))).toEqual([])
    await user.keyboard('{ArrowDown}')
    expect(scrolled.mock.contexts).toContain(current())
  })

  test('closing gives the focus back to what had it', async () => {
    const user = userEvent.setup()
    render(app(<textarea aria-label="A line of the transcript" />))
    const text = screen.getByRole('textbox', { name: 'A line of the transcript' })
    await user.click(text)
    await user.keyboard('{Meta>}k{/Meta}')
    expect(box()).toHaveFocus()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(text).toHaveFocus())
  })

  test('a search that led somewhere is offered again, and one that did not is not', async () => {
    search.mockImplementation(async (request) => said(wordsOf(request), [meeting('a', [line('l1', 0, `the ${wordsOf(request)}`)])]))
    const { user } = await openWith('risk')
    await screen.findByRole('option', { name: /the risk/ })
    await user.clear(box())
    await user.type(box(), 'budget')
    await screen.findByRole('option', { name: /the budget/ })
    await user.keyboard('{Enter}')
    await user.click(screen.getByRole('button', { name: 'Open search' }))
    await user.clear(box())
    expect(screen.getByRole('option', { name: 'budget' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'risk' })).not.toBeInTheDocument()
  })
})

describe('filters', () => {
  const project = makeProject({ id: '11111111-1111-4111-8111-111111111111', name: 'Atlas' })

  test('a project page searches that project, until it is taken off there', async () => {
    mocks.pathname = `/projects/${project.id}`
    mocks.projects = projectProviderData([project])
    const { user, rerender } = await openWith()
    await waitFor(() => expect(requests().at(-1)?.filters).toEqual({ project_id: project.id }))
    // Backspace in the empty box takes off the last filter.
    await user.keyboard('{Backspace}')
    expect(screen.queryByText('In Atlas')).not.toBeInTheDocument()
    const reopen = async () => {
      await user.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      await user.click(screen.getByRole('button', { name: 'Open search' }))
    }
    await reopen()
    expect(screen.queryByText('In Atlas')).not.toBeInTheDocument()
    // Another visit to the page sets it again.
    mocks.pathname = '/'
    rerender(app())
    mocks.pathname = `/projects/${project.id}`
    rerender(app())
    await reopen()
    expect(screen.getByText('In Atlas')).toBeInTheDocument()
  })

  test('opened before the projects are in, it still takes the page’s project', async () => {
    mocks.pathname = `/projects/${project.id}`
    mocks.projects = { ...projectProviderData([]), projectsLoading: true }
    const { rerender } = await openWith()
    expect(screen.queryByText('In Atlas')).not.toBeInTheDocument()
    mocks.projects = projectProviderData([project])
    rerender(app())
    expect(screen.getByText('In Atlas')).toBeInTheDocument()
  })

  test('all projects chosen while they load is not undone when they are in', async () => {
    mocks.pathname = `/projects/${project.id}`
    mocks.projects = { ...projectProviderData([]), projectsLoading: true }
    const { user, rerender } = await openWith()
    await user.click(screen.getByRole('button', { name: 'Project' }))
    await user.click(await screen.findByRole('treeitem', { name: 'All projects' }))
    mocks.projects = projectProviderData([project])
    rerender(app())
    expect(screen.queryByText('In Atlas')).not.toBeInTheDocument()
  })

  test('Clear while they load is not undone when they are in', async () => {
    mocks.pathname = `/projects/${project.id}`
    mocks.projects = { ...projectProviderData([]), projectsLoading: true }
    const { user, rerender } = await openWith('risk')
    await user.click(screen.getByRole('button', { name: 'Clear' }))
    mocks.projects = projectProviderData([project])
    rerender(app())
    expect(screen.queryByText('In Atlas')).not.toBeInTheDocument()
  })

  test('choosing all projects again keeps the place in the list', async () => {
    search.mockResolvedValue(said('risk', [meeting('a', [line('l1', 0, 'first risk'), line('l2', 1000, 'second risk')])]))
    const { user } = await openWith('risk')
    await user.click(await screen.findByRole('option', { name: /second risk/ }))
    await user.click(screen.getByRole('button', { name: 'Project' }))
    await user.click(await screen.findByRole('treeitem', { name: 'All projects' }))
    expect(current()).toHaveTextContent('second risk')
  })

  test('the arrow keys bring the person they reach into view', async () => {
    vi.mocked(fetchPeopleDirectory).mockResolvedValue({ people: [], organisations: ['Halden', 'Kestrel'].map((name, i) => ({
      id: `${i}1111111-1111-4111-8111-111111111111`, name, person_count: 1,
    })) } as never)
    const { user } = await openWith()
    await user.click(screen.getByRole('button', { name: 'Person or organisation' }))
    const second = await screen.findByRole('option', { name: 'Kestrel' })
    const scrolled = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
    await user.keyboard('{ArrowDown}')
    expect(scrolled.mock.contexts).toContain(second)
  })

  test('the unnamed voices are pointed at when they are all there is, and shown as asked for once chosen', async () => {
    const personId = '21111111-1111-4111-8111-111111111111'
    vi.mocked(fetchPeopleDirectory).mockResolvedValue({ organisations: [], people: [{
      id: personId, name: 'Hana Adler', organisation_id: null, organisation_name: null, preferred_color: '#C73E1D', hidden: false, transcript_count: 1, last_meeting_date: null, last_undated_at: null,
    }] } as never)
    const voice = { id: 'v1', transcript_id: 'a', ordinal: 1, person_id: null, custom_label: null, talk_ms: 60_000 }
    search.mockImplementation(async ({ filters, terms }) => !filters.include_unnamed ? answerWith({ unnamed_line_count: 2 })
      : terms.length ? said('risk', []) : answerWith({ transcript_count: 1, transcripts: [meeting('a', [], 0)], speakers: [voice] as never }))
    const { user } = await openWith('risk')
    await user.click(screen.getByRole('button', { name: 'Person or organisation' }))
    await user.click(await screen.findByRole('option', { name: 'Hana Adler' }))
    await user.keyboard('{Escape}')
    await waitFor(() => expect(current()).toHaveTextContent(/2 matches from unnamed voices/))
    await user.click(box())
    await user.keyboard('{Enter}')
    await user.clear(box())
    expect(await screen.findByRole('option', { name: /Meeting a.*spoke 1 min/ })).toBeInTheDocument()
  })

  test('a held Backspace that empties the box takes off no filter', async () => {
    mocks.pathname = `/projects/${project.id}`
    mocks.projects = projectProviderData([project])
    await openWith()
    fireEvent.keyDown(box(), { key: 'Backspace', repeat: true })
    expect(screen.getByText('In Atlas')).toBeInTheDocument()
  })

  test('Clear starts over: no words, no filters, and the box ready for the next search', async () => {
    mocks.pathname = '/projects/p1'
    mocks.projects = projectProviderData([makeProject({ id: 'p1', name: 'Offsite' })])
    search.mockResolvedValue(said('budget', [meeting('a', [line('l1', 0, 'The budget holds.')])]))
    const { user } = await openWith('budget')
    await screen.findByRole('option', { name: /The budget holds/ })
    expect(screen.getByRole('button', { name: /^Remove filter: .*Offsite/ })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Clear' }))
    expect(box()).toHaveValue('')
    expect(box()).toHaveFocus()
    expect(screen.queryByRole('button', { name: /^Remove filter/ })).toBeNull()
    expect(screen.queryByRole('option', { name: /The budget holds/ })).toBeNull()
    // Nothing left to clear.
    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull()
  })

  test('projects are offered to jump to only while no filter is on', async () => {
    mocks.projects = projectProviderData([project])
    search.mockResolvedValue(answerWith({ terms: [{ word: 'atlas', found: false }] }))
    const { user } = await openWith('atlas')
    await screen.findByRole('option', { name: /Atlas/ })
    await user.keyboard('{Backspace}s')
    await screen.findByRole('option', { name: /Atlas/ })
    await user.click(screen.getByRole('button', { name: 'Date' }))
    await user.click(await screen.findByRole('button', { name: 'Last 7 days' }))
    await user.click(screen.getByRole('button', { name: 'Apply' }))
    expect(await screen.findByText(/Nothing matches “atlas” with these filters/)).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Atlas/ })).not.toBeInTheDocument()
  })

  test('two months picked are asked for only once applied, whichever was picked first', async () => {
    const { user } = await openWith()
    await user.click(screen.getByRole('button', { name: 'Date' }))
    await user.click(await screen.findByRole('button', { name: 'months' }))
    await user.click(screen.getByRole('button', { name: 'Previous year' }))
    const year = Number(new Date().getFullYear()) - 1
    await user.click(screen.getByRole('button', { name: `April ${year}` }))
    await user.click(screen.getByRole('button', { name: `March ${year}` }))
    expect(search).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Apply' }))
    await waitFor(() => expect(requests().at(-1)?.filters).toEqual({ from: `${year}-03-01`, to: `${year}-04-30` }))
  })

  test('the calendar says how many meetings a day has, and which days are chosen', async () => {
    const year = new Date().getFullYear() - 1
    vi.mocked(fetchMeetingDays).mockResolvedValue([{ day: `${year}-04-03`, count: 2 }])
    const { user } = await openWith()
    await user.click(screen.getByRole('button', { name: 'Date' }))
    await user.click(await screen.findByRole('button', { name: 'months' }))
    await user.click(screen.getByRole('button', { name: 'Previous year' }))
    await user.click(await screen.findByRole('button', { name: `April ${year}, 2 meetings` }))
    await user.click(screen.getByRole('button', { name: 'days' }))
    const day = screen.getByRole('button', { name: new RegExp(`April 3, ${year}, 2 meetings`) })
    expect(day.closest('[role=gridcell]')).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText('2 meetings')).toBeInTheDocument()
  })

  test('dates are written as chosen in Settings, in the results and the filter', async () => {
    updatePreferences('u1', { dateFormat: 'day-first' })
    search.mockResolvedValue(said('risk', [meeting('a', [line('l1', 0, 'the risk')])]))
    const { user } = await openWith('risk')
    expect((await screen.findAllByText(/06\/05\/2026 · 1 min/)).length).toBeGreaterThan(0)
    expect(screen.queryByText(/May 6, 2026/)).not.toBeInTheDocument()
    const year = new Date().getFullYear() - 1
    await user.click(screen.getByRole('button', { name: 'Date' }))
    await user.click(await screen.findByRole('button', { name: 'months' }))
    await user.click(screen.getByRole('button', { name: 'Previous year' }))
    await user.click(screen.getByRole('button', { name: `April ${year}` }))
    await user.click(screen.getByRole('switch', { name: 'Give or take two weeks' }))
    expect(screen.getByRole('button', { name: `From: 01/04/${year}` })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Apply' }))
    expect(await screen.findByText(`Around April ${year}`)).toBeInTheDocument()
    expect(screen.getByText(`18/03/${year} – 14/05/${year}`)).toBeInTheDocument()
  })

  test('when the filters leave nothing, it says what there is without them', async () => {
    mocks.pathname = `/projects/${project.id}`
    mocks.projects = projectProviderData([project])
    search.mockImplementation(async ({ filters }) => filters.project_id
      ? answerWith({ terms: [{ word: 'risk', found: true, words: ['risk'] }], unfiltered: { line_count: 3, transcript_count: 2, title_match: true } })
      : said('risk', [meeting('a', [line('l1', 0, 'the risk')])]))
    const { user } = await openWith('risk')
    expect(await screen.findByText('Without them there are 3 matches in 2 transcripts.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(await screen.findByRole('option', { name: /the risk/ })).toBeInTheDocument()
    expect(box()).toHaveFocus()
  })

  test.each([
    ['a title', true, 'Launch', 'Without them, it matches a title or a name.'],
    ['a name', false, 'Zeppelin works', 'Without them, it matches a title or a name.'],
    ['nothing', false, 'Launch', 'Nothing matches without them either.'],
  ])('when they hide a match that nobody said, it says so: %s', async (_, title_match, name, shown) => {
    mocks.pathname = `/projects/${project.id}`
    mocks.projects = projectProviderData([project, makeProject({ id: 'p2', name })])
    search.mockResolvedValue(answerWith({ terms: [{ word: 'zeppelin', found: false }], unfiltered: { line_count: 0, transcript_count: 0, title_match } }))
    await openWith('zeppelin')
    expect(await screen.findByText(shown)).toBeInTheDocument()
  })
})

test('says so when a search has more words than are looked for, whether it found something or not', async () => {
  const twelve = Array.from({ length: 12 }, (_, i) => `word${i}`).join(' ')
  const note = /Only the first 12 search terms were used\./
  search.mockImplementation(async ({ terms }) => 'word' in terms[0] && terms[0].word === 'word0'
    ? said('word0', [meeting('a', [line('l1', 0, 'word0 and the rest')])]) : answerWith())
  const { user } = await openWith()
  await user.click(box())
  await user.paste(`${twelve} `)
  await screen.findByRole('option', { name: /and the rest/ })
  expect(screen.queryByText(note)).not.toBeInTheDocument()
  // The first twelve are what they were, so nothing new is asked.
  await user.paste('extra')
  expect(await screen.findByText(note, { selector: 'span' })).toBeInTheDocument()
  expect(screen.getByRole('status')).toHaveTextContent(note)
  expect(search).toHaveBeenCalledTimes(1)
  await user.clear(box())
  await user.paste(`nobody ${twelve}`)
  expect(await screen.findByText(/^Only the first 12.*Check the spelling/)).toBeInTheDocument()
})

test('before typing it lists the newest finished transcripts', async () => {
  mocks.transcripts = transcriptProviderData([
    makeTranscript({ id: 'a', title: 'Still going', status: 'processing' }), makeTranscript({ id: 'b', title: 'Done' }),
  ])
  await openWith()
  expect(within(results()).getAllByRole('option')).toHaveLength(1)
  expect(current()).toHaveTextContent('Done')
  expect(screen.queryByText('Recent searches')).not.toBeInTheDocument()
  expect(search).not.toHaveBeenCalled()
})

describe('the preview of a transcript', () => {
  const personId = '21111111-1111-4111-8111-111111111111'
  const voice = (id: string, over: object) => ({ id, transcript_id: 'b', ordinal: 1, person_id: null, custom_label: null, talk_ms: 60_000, ...over })
  const opening = {
    speakers: [voice('v1', { person_id: personId, ordinal: 0 }), voice('v2', { talk_ms: 300_000 })],
    lines: [{ id: 'l1', start_ms: 0, speaker_id: 'v1', text: 'Good morning all.' }],
  }
  beforeEach(() => {
    mocks.transcripts = transcriptProviderData([makeTranscript({ id: 'b', title: 'Done' })])
    vi.mocked(fetchPeopleDirectory).mockResolvedValue({ organisations: [], people: [{
      id: personId, name: 'Hana Adler', organisation_id: null, organisation_name: null, preferred_color: '#C73E1D', hidden: false, transcript_count: 1, last_meeting_date: null, last_undated_at: null,
    }] } as never)
  })

  test('says each speaker’s share, longest first, and how it starts, before anything is searched', async () => {
    vi.mocked(fetchTranscriptOpening).mockResolvedValue({
      ...opening, speakers: [...opening.speakers, voice('v3', { ordinal: 2, talk_ms: 1_000 })],
    } as never)
    await openWith()
    expect(await screen.findByText('Good morning all.')).toBeInTheDocument()
    expect(screen.getByText('Speakers')).toBeInTheDocument()
    expect(screen.getByText('Transcript intro')).toBeInTheDocument()
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      expect.stringMatching(/Speaker 1.*83%$/), expect.stringMatching(/Hana Adler.*17%$/), expect.stringMatching(/Speaker 2.*<1%$/),
    ])
  })

  test('offers another try when that could not be read', async () => {
    vi.mocked(fetchTranscriptOpening).mockRejectedValueOnce(new Error('offline')).mockResolvedValue(opening as never)
    const { user } = await openWith()
    await user.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Good morning all.')).toBeInTheDocument()
  })

  test('shows its matching lines when it was found by its title and by what was said', async () => {
    const found = meeting('b', [line('l1', 0, 'first risk'), line('l2', 9000, 'second risk')])
    search.mockResolvedValue(said('risk', [found], { titles: [{ ...found, title: 'Risk review' }] }))
    await openWith('risk')
    expect(await screen.findByText('2 matches, in order')).toBeInTheDocument()
    expect(current()).toHaveTextContent('Risk review')
  })
})

test('a transcript opened from a person’s preview closes search', async () => {
  const id = '21111111-1111-4111-8111-111111111111'
  vi.mocked(fetchPeopleDirectory).mockResolvedValue({ organisations: [], people: [{
    id, name: 'Hana Adler', organisation_id: null, organisation_name: 'Halden', preferred_color: '#C73E1D', hidden: false, transcript_count: 1, last_meeting_date: null, last_undated_at: null,
  }] } as never)
  vi.mocked(fetchPersonAppearances).mockResolvedValue([{ transcript_id: 'a', title: 'Kick-off', project_id: null, meeting_date: null, created_at: STAMP, talk_ms: 60_000, transcript_talk_ms: 120_000 }])
  search.mockResolvedValue(answerWith({ terms: [{ word: 'hana', found: false }] }))
  const { user } = await openWith('hana')
  const link = await screen.findByRole('link', { name: /Kick-off/ })
  expect(screen.getByText(/^1 transcript · 1 min speaking/)).toBeInTheDocument()
  await user.click(link)
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
})

describe('Back to the page it was left from', () => {
  // What the router does with a push, and the browser with Back.
  const goBack = () => act(async () => {
    const back = new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }))
    window.history.back()
    await back
  })
  beforeEach(() => {
    window.history.replaceState(null, '', '/')
    mocks.push.mockImplementation((href: string) => window.history.pushState(null, '', href))
    search.mockResolvedValue(said('budget', [meeting('a', [line('l1', 0, 'The budget holds.'), line('l2', 9000, 'Another budget.')])]))
  })

  test('opens it again as it was, and closed there it stays closed', async () => {
    const { user } = await openWith('budget')
    await screen.findByRole('option', { name: /Another budget/ })
    await user.keyboard('{ArrowDown}{Enter}')
    expect(window.location.pathname).toBe('/editor/a')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await goBack()
    expect(box()).toHaveValue('budget')
    await waitFor(() => expect(current()).toHaveTextContent('Another budget.'))
    await user.keyboard('{Escape}')
    window.history.pushState(null, '', '/elsewhere')
    await goBack()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test.each(['before', 'after'])('leaves off a project filter that was taken off, the page changing %s it opens', async (order) => {
    const project = makeProject({ id: '31111111-1111-4111-8111-111111111111', name: 'Atlas' })
    mocks.projects = projectProviderData([project])
    mocks.pathname = `/projects/${project.id}`
    const { user, rerender } = await openWith('budget')
    await user.click(screen.getByRole('button', { name: 'Remove filter: In Atlas' }))
    await screen.findByRole('option', { name: /The budget holds/ })
    await waitFor(() => expect(screen.getByRole('link', { name: /^Open at/ })).toBeInTheDocument())
    await user.keyboard('{Enter}')
    mocks.pathname = '/editor/a'
    rerender(app())
    const changePage = () => {
      mocks.pathname = `/projects/${project.id}`
      rerender(app())
    }
    if (order === 'before') changePage()
    await goBack()
    if (order === 'after') changePage()
    expect(box()).toHaveValue('budget')
    expect(screen.queryByText('In Atlas')).not.toBeInTheDocument()
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'Open search' }))
    expect(screen.queryByText('In Atlas')).not.toBeInTheDocument()
  })
})

test('a preview’s link to the transcript already open only closes search', async () => {
  const project = makeProject({ id: '31111111-1111-4111-8111-111111111111', name: 'Atlas' })
  mocks.projects = projectProviderData([project])
  mocks.transcripts = transcriptProviderData([makeTranscript({ id: 'a', title: 'Kick-off', project_id: project.id })])
  search.mockResolvedValue(answerWith({ terms: [{ word: 'atlas', found: false }] }))
  const close = setOpenTranscript({ transcriptId: 'a', goTo: vi.fn() })
  try {
    const { user } = await openWith('atlas')
    const link = await screen.findByRole('link', { name: /Kick-off/ })
    let followed = true
    link.addEventListener('click', (event) => { followed = !event.defaultPrevented })
    await user.click(link)
    expect(followed).toBe(false)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  } finally {
    close()
  }
})

test('a preview’s links open nothing while another search is on its way', async () => {
  const project = makeProject({ id: '31111111-1111-4111-8111-111111111111', name: 'Atlas' })
  mocks.projects = projectProviderData([project])
  mocks.transcripts = transcriptProviderData([makeTranscript({ id: 'a', title: 'Kick-off', project_id: project.id })])
  search.mockResolvedValueOnce(answerWith({ terms: [{ word: 'atlas', found: false }] }))
  const { user } = await openWith('atlas')
  const link = await screen.findByRole('link', { name: /Kick-off/ })
  expect(link.closest('[inert]')).toBeNull()
  search.mockReturnValueOnce(held().promise)
  fireEvent.change(box(), { target: { value: 'risk' } })
  // Nor in a new tab, by any button: a browser follows and focuses nothing in here.
  expect(link.closest('[inert]')).not.toBeNull()
  // The footer's buttons would take the place of what was just typed.
  expect(screen.getByRole('button', { name: 'Search in this project' })).toBeDisabled()
})

test('⌘K leaves another dialog alone', async () => {
  const user = userEvent.setup()
  render(app(<Dialog open><DialogContent aria-describedby={undefined}><DialogTitle>Another</DialogTitle></DialogContent></Dialog>))
  await user.keyboard('{Meta>}k{/Meta}')
  expect(screen.queryByRole('dialog', { name: 'Search' })).not.toBeInTheDocument()
})

describe('opening a line', () => {
  const found = said('budget', [meeting('a', [line('l1', 61_000, 'The budget holds.')])])

  test('names the line in the address, never the words, which it hands to the editor', async () => {
    search.mockResolvedValue(found)
    const { user } = await openWith('budget')
    await screen.findByRole('option', { name: /The budget holds/ })
    expect(screen.getByRole('link', { name: 'Open at 01:01' })).toHaveAttribute('href', '/editor/a?line=l1&t=61000')
    await user.keyboard('{Enter}')
    expect(mocks.push).toHaveBeenCalledWith('/editor/a?line=l1&t=61000')
    expect(takeWords('l1')).toEqual({ lineId: 'l1', text: 'The budget holds.', place: { start: 4, end: 10 } })
  })

  test('staying to save what is typed cancels it, words included', async () => {
    search.mockResolvedValue(found)
    const leave = vi.fn()
    const remove = setLeaveGuard({ pending: () => true, leave, unsavedTexts: () => [] })
    try {
      const { user } = await openWith('budget')
      await screen.findByRole('option', { name: /The budget holds/ })
      await user.keyboard('{Enter}')
      expect(mocks.push).not.toHaveBeenCalled()
      expect(takeWords('l1')).toBeNull()
      leave.mock.calls[0][0]()
      expect(mocks.push).toHaveBeenCalledWith('/editor/a?line=l1&t=61000')
      expect(takeWords('l1')).not.toBeNull()
    } finally {
      remove()
    }
  })

  test('in the transcript already open, it goes there without leaving the page', async () => {
    search.mockResolvedValue(found)
    const goTo = vi.fn()
    const close = setOpenTranscript({ transcriptId: 'a', goTo })
    try {
      const { user } = await openWith('budget')
      await screen.findByRole('option', { name: /The budget holds/ })
      await user.keyboard('{Enter}')
      expect(goTo).toHaveBeenCalledWith({ lineId: 'l1', startMs: 61_000 }, expect.objectContaining({ place: { start: 4, end: 10 } }))
      expect(mocks.push).not.toHaveBeenCalled()
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    } finally {
      close()
    }
  })
})
