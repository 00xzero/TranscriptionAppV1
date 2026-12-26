import { beforeEach, describe, expect, test, vi } from 'vitest'
import React from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { SearchAnswer, SearchRequest } from '@/contracts/search'
import { SearchProvider, useOpenSearch } from '@/components/Search/SearchProvider'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { fetchLinesAround, fetchMeetingDays, fetchPeopleDirectory, searchTranscripts } from '@/lib/supabase/queries'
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
vi.mock('@/lib/supabase/queries', () => ({
  searchTranscripts: vi.fn(), fetchMeetingDays: vi.fn(), fetchLinesAround: vi.fn(), fetchPeopleDirectory: vi.fn(),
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
  <TooltipProvider><SearchProvider><Opener />{extra}</SearchProvider></TooltipProvider>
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
  mocks.pathname = '/'
  mocks.projects = projectProviderData([])
  mocks.transcripts = transcriptProviderData([])
  window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as never
  search.mockReset().mockResolvedValue(answerWith())
  vi.mocked(fetchMeetingDays).mockResolvedValue([])
  vi.mocked(fetchLinesAround).mockImplementation(async (_, { id, start_ms }) => [{ id, start_ms, speaker_id: null, text: 'the line itself' }])
  vi.mocked(fetchPeopleDirectory).mockResolvedValue({ people: [], organisations: [] })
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
    expect(mocks.push).toHaveBeenCalledWith('/editor/b')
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
    search.mockRejectedValueOnce(new Error('offline'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await user.type(box(), 's')
    const again = await screen.findByRole('button', { name: 'Try again' })
    await user.dblClick(screen.getByRole('option', { name: /The budget holds/ }))
    expect(mocks.push).not.toHaveBeenCalled()
    // What was typed is private: it goes to no log.
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('budget')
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

  test('the rest of a meeting is read in order, and choosing goes on from the first line it added', async () => {
    const all = Array.from({ length: 5 }, (_, i) => line(`l${i}`, i * 1000, `risk number ${i}`))
    search.mockImplementation(async (request) => said('risk', [meeting('a', request.transcriptId ? all : [all[4], all[0], all[2]], 5)]))
    const { user } = await openWith('risk')
    await user.click(await screen.findByRole('option', { name: '+ 2 more in this meeting' }))
    await waitFor(() => expect(current()).toHaveTextContent('risk number 1'))
    expect(within(results()).getAllByRole('option').map((row) => row.textContent).filter((text) => text?.includes('number')))
      .toEqual(all.map(({ text }) => expect.stringContaining(text)))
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

  test('a held Backspace that empties the box takes off no filter', async () => {
    mocks.pathname = `/projects/${project.id}`
    mocks.projects = projectProviderData([project])
    await openWith()
    fireEvent.keyDown(box(), { key: 'Backspace', repeat: true })
    expect(screen.getByText('In Atlas')).toBeInTheDocument()
  })

  test('projects are offered to jump to only while no filter is on', async () => {
    mocks.projects = projectProviderData([project])
    search.mockResolvedValue(answerWith({ terms: [{ word: 'atlas', found: false }] }))
    const { user } = await openWith('atlas')
    await user.click(await screen.findByRole('option', { name: /Atlas/ }))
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

  test('when the filters leave nothing, it says what there is without them', async () => {
    mocks.pathname = `/projects/${project.id}`
    mocks.projects = projectProviderData([project])
    search.mockImplementation(async ({ filters }) => filters.project_id
      ? answerWith({ terms: [{ word: 'risk', found: true, words: ['risk'] }], unfiltered: { line_count: 3, transcript_count: 2 } })
      : said('risk', [meeting('a', [line('l1', 0, 'the risk')])]))
    const { user } = await openWith('risk')
    expect(await screen.findByText('Without them there are 3 matches in 2 transcripts.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(await screen.findByRole('option', { name: /the risk/ })).toBeInTheDocument()
    expect(box()).toHaveFocus()
  })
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

test('⌘K leaves another dialog alone', async () => {
  const user = userEvent.setup()
  render(app(<Dialog open><DialogContent aria-describedby={undefined}><DialogTitle>Another</DialogTitle></DialogContent></Dialog>))
  await user.keyboard('{Meta>}k{/Meta}')
  expect(screen.queryByRole('dialog', { name: 'Search' })).not.toBeInTheDocument()
})
