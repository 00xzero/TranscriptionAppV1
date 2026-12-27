import { beforeEach, describe, expect, test, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { TranscriptActionDialogs } from '@/components/TranscriptActionDialogs'
import { TranscriptList } from '@/components/TranscriptTable/TranscriptList'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { TranscriptSummary } from '@/contracts/db'
import { downloadFile } from '@/lib/downloadFile'
import { fetchTagsSnapshot } from '@/lib/supabase/queries'
import { TagsProvider } from '@/lib/tags/TagsProvider'
import { useTranscriptActions } from '@/lib/transcripts/useTranscriptActions'
import { useTranscriptSelection } from '@/lib/transcripts/useTranscriptSelection'
import { setTestAuth } from '../helpers/auth'
import { makeProject, makeTranscript, NOTHING_STARTING, projectProviderData, transcriptProviderData } from '../projects/fixtures'

vi.mock('@/lib/auth/AuthProvider', async () => (await import('@/__tests__/helpers/auth')).authProviderMock)
vi.mock('@/components/ui/toaster', () => ({ toast: vi.fn() }))
vi.mock('@/lib/downloadFile', () => ({ downloadFile: vi.fn() }))

const projects = projectProviderData([makeProject({ id: 'studio', name: 'Studio' }), makeProject({ id: 'mixes', name: 'Mixes' })])
let data: ReturnType<typeof transcriptProviderData>
vi.mock('@/lib/projects/ProjectsProvider', () => ({
  useProjectsData: () => projects,
  useTranscriptsData: () => data,
  useTranscriptStarts: () => NOTHING_STARTING,
}))

// Newest meeting first, as the table opens: Kickoff, Review, Retro, Notes, Outro.
const ROWS = ['Kickoff', 'Review', 'Retro', 'Notes', 'Outro'].map((title, index) =>
  makeTranscript({ id: title.toLowerCase(), title, meeting_date: `2026-03-0${9 - index}`, project_id: index < 2 ? 'studio' : null }))
const COLUMNS = ['date', 'project'] as const

/** A page: its list goes with the last transcript in it, once none is ticked. `inPlace` says which are its own. */
function Page({ inPlace }: { inPlace: (row: TranscriptSummary) => boolean }) {
  const actions = useTranscriptActions()
  const selection = useTranscriptSelection()
  const rows = data.transcripts.filter(inPlace)
  return (
    <main>
      {(rows.length > 0 || selection.ticked.size > 0) && (
        <TranscriptList transcripts={rows} columns={COLUMNS} actions={actions} selection={selection} name="All Transcripts" />
      )}
      <TranscriptActionDialogs actions={actions} />
    </main>
  )
}

async function show(inPlace: (row: TranscriptSummary) => boolean = () => true) {
  const user = userEvent.setup()
  const page = () => (
    <TooltipProvider><TagsProvider><Page inPlace={inPlace} /></TagsProvider></TooltipProvider>
  )
  const view = render(page())
  await screen.findByRole('table')
  /** The list as another tab, or the server, now has it. */
  const listIs = (rows: TranscriptSummary[]) => {
    data = { ...data, transcripts: rows }
    view.rerender(page())
  }
  return { user, listIs }
}
type User = Awaited<ReturnType<typeof show>>['user']

const box = (title: string) => screen.getByRole('checkbox', { name: `Select ${title}` })
const all = () => screen.getByRole('checkbox', { name: /^Select all/ })
const bar = () => screen.queryByRole('region', { name: 'Selected transcripts' })
const tickedTitles = () => screen.getAllByRole('checkbox', { name: /^Select (?!all)/, checked: true }).map((each) => each.getAttribute('aria-label')!.slice(7))
const titles = () => screen.getAllByTestId(/^transcript-row-/).map((row) => row.querySelector('[title]')?.textContent)
const search = (user: User, text: string) => user.type(screen.getByRole('textbox', { name: 'Search transcripts' }), text)

let person = 0
beforeEach(() => {
  vi.clearAllMocks()
  setTestAuth({ userId: `ticks-person-${++person}`, ready: true })
  vi.mocked(fetchTagsSnapshot).mockResolvedValue({ tags: [], links: [] })
  data = transcriptProviderData(ROWS)
})

describe('ticking', () => {
  test('shift ticks everything from the last one, in the order on screen, and unticks the same way', async () => {
    const { user } = await show()
    await user.click(screen.getByRole('button', { name: 'Transcript' }))
    expect(titles()).toEqual(['Kickoff', 'Notes', 'Outro', 'Retro', 'Review'])
    await user.click(box('Notes'))
    await user.keyboard('{Shift>}')
    await user.click(box('Retro'))
    expect(tickedTitles()).toEqual(['Notes', 'Outro', 'Retro'])

    await user.keyboard('{/Shift}')
    await user.click(box('Outro'))
    await user.keyboard('{Shift>}')
    await user.click(box('Retro'))
    expect(tickedTitles()).toEqual(['Notes'])
  })

  test('shift after clearing starts afresh, not from what was ticked before', async () => {
    const { user } = await show()
    await user.click(box('Kickoff'))
    await user.click(screen.getByRole('button', { name: 'Clear selection' }))
    await user.keyboard('{Shift>}')
    await user.click(box('Notes'))
    expect(tickedTitles()).toEqual(['Notes'])
  })

  test('the box in the headings ticks what matches, and says when only some are', async () => {
    const { user } = await show()
    await user.click(box('Kickoff'))
    expect(all()).toBePartiallyChecked()
    await search(user, 're')
    expect(titles()).toEqual(['Review', 'Retro'])
    expect(all()).not.toBePartiallyChecked()
    await user.click(all())
    expect(all()).toBeChecked()
    expect(bar()).toHaveTextContent('3 selected')
    expect(bar()).toHaveTextContent('1 not shown')
    await user.click(all())
    expect(bar()).toHaveTextContent('1 selected')
  })

  test('Escape clears, but not from the search field', async () => {
    const { user } = await show()
    await user.click(box('Kickoff'))
    await user.click(screen.getByRole('textbox', { name: 'Search transcripts' }))
    await user.keyboard('{Escape}')
    expect(bar()).toBeInTheDocument()
    box('Review').focus()
    await user.keyboard('{Escape}')
    expect(bar()).not.toBeInTheDocument()
    expect(all()).toHaveFocus()
  })

  test('Escape that closes a menu leaves the ticks', async () => {
    const { user } = await show()
    await user.click(box('Kickoff'))
    await user.click(screen.getByRole('button', { name: 'More options for Review' }))
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
    expect(bar()).toHaveTextContent('1 selected')
  })

  test('by keyboard: Space ticks, and Enter goes to the bar', async () => {
    const { user } = await show()
    box('Review').focus()
    await user.keyboard(' {Enter}')
    expect(within(bar()!).getByRole('button', { name: 'Move' })).toHaveFocus()
  })
})

describe('what is ticked stays ticked', () => {
  test('through a search, and those out of view can be shown alone and unticked there', async () => {
    const { user } = await show()
    await user.click(box('Kickoff'))
    await user.click(box('Notes'))
    await search(user, 'notes')
    expect(titles()).toEqual(['Notes'])

    await user.click(screen.getByRole('button', { name: '1 not shown' }))
    expect(titles()).toEqual(['Kickoff', 'Notes'])
    expect(screen.getByText('Showing only the 2 transcripts you selected')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Back to All Transcripts' })).toHaveFocus()
    await user.click(box('Kickoff'))
    expect(titles()).toEqual(['Kickoff', 'Notes'])
    expect(bar()).toHaveTextContent('1 selected')

    await user.click(screen.getByRole('button', { name: 'Back to All Transcripts' }))
    // The search is as it was left.
    expect(titles()).toEqual(['Notes'])
    expect(all()).toHaveFocus()
  })

  test('when another tab moves it out of this place, and drops out only once it is gone', async () => {
    const { user, listIs } = await show((row) => row.project_id === null)
    await user.click(box('Retro'))
    await user.click(box('Notes'))
    const movedAway = ROWS.map((row) => (row.id === 'retro' ? { ...row, project_id: 'mixes' } : row))
    listIs(movedAway)
    expect(bar()).toHaveTextContent('2 selected')
    expect(bar()).toHaveTextContent('1 not shown')
    listIs(movedAway.filter((row) => row.id !== 'retro'))
    expect(bar()).toHaveTextContent('1 selected')
    expect(bar()).not.toHaveTextContent('not shown')
    // A delete that failed brings its row back, and its tick.
    listIs(movedAway)
    expect(bar()).toHaveTextContent('2 selected')
  })

  test('when all of them leave this place, and when they come back', async () => {
    const { user, listIs } = await show((row) => row.project_id === null)
    await user.click(all())
    listIs(ROWS.map((row) => ({ ...row, project_id: 'mixes' })))
    expect(bar()).toHaveTextContent('3 not shown')
    expect(screen.getByText('The transcripts you selected are no longer here.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Clear search and filters' })).not.toBeInTheDocument()
    listIs(ROWS)
    expect(tickedTitles()).toEqual(['Retro', 'Notes', 'Outro'])
  })
})

describe('Move from the bar', () => {
  const openMove = async (user: User) => {
    await user.click(within(bar()!).getByRole('button', { name: 'Move' }))
    return screen.findByRole('dialog')
  }

  test('names those out of view first, moves them all, and clears the ticks', async () => {
    const { user } = await show()
    await user.click(box('Kickoff'))
    await user.click(box('Notes'))
    await search(user, 'notes')
    const dialog = await openMove(user)
    expect(within(dialog).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['KickoffNot shown', 'Notes'])
    data.moveTranscripts.mockResolvedValue({
      moved: [{ id: 'kickoff', from_project_id: 'studio' }, { id: 'notes', from_project_id: null }], already_there: [], missing: [],
    })
    await user.click(within(dialog).getByRole('treeitem', { name: 'Mixes' }))
    await user.click(within(dialog).getByRole('button', { name: 'Move' }))
    expect(data.moveTranscripts).toHaveBeenCalledWith(['kickoff', 'notes'], 'mixes')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(bar()).not.toBeInTheDocument()
    // The Move button went with the bar.
    await waitFor(() => expect(all()).toHaveFocus())
  })

  test('what it moves is settled as it opens', async () => {
    const { user, listIs } = await show()
    await user.click(box('Kickoff'))
    await user.click(box('Notes'))
    const dialog = await openMove(user)
    listIs(ROWS.filter((row) => row.id !== 'notes'))
    expect(within(dialog).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Kickoff', 'Notes'])
  })

  test('a refused move keeps the ticks and the place chosen', async () => {
    const { user } = await show()
    await user.click(box('Kickoff'))
    await user.click(box('Notes'))
    const dialog = await openMove(user)
    data.moveTranscripts.mockRejectedValue({ code: 'PJ002', message: 'deleting' })
    await user.click(within(dialog).getByRole('treeitem', { name: 'Mixes' }))
    await user.click(within(dialog).getByRole('button', { name: 'Move' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('That project is being deleted.')
    expect(within(dialog).getByRole('treeitem', { name: 'Mixes' })).toHaveAttribute('aria-selected', 'true')
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(tickedTitles()).toEqual(['Kickoff', 'Notes']))
  })
})

describe('Export', () => {
  /** Answers every file but these, which fail. */
  const failing = (...ids: string[]) => vi.stubGlobal('fetch', vi.fn(async (url: string) =>
    ids.some((id) => url.includes(`/${id}/`)) ? new Response('{}', { status: 500 }) : new Response('text')))

  test('from the bar takes all that are ticked, settled as it opens, and unticks them', async () => {
    failing()
    const { user, listIs } = await show()
    await user.click(box('Kickoff'))
    await user.click(box('Notes'))
    await search(user, 'notes')
    await user.click(within(bar()!).getByRole('button', { name: 'Export' }))
    const dialog = await screen.findByRole('dialog', { name: 'Export 2 transcripts' })
    listIs(ROWS.map((row) => (row.id === 'notes' ? { ...row, status: 'processing' } : row)))
    expect(dialog).toHaveTextContent('One ZIP with 2 separate files.')
    await user.click(within(dialog).getByRole('button', { name: 'Export' }))
    await waitFor(() => expect(downloadFile).toHaveBeenCalledTimes(1))
    expect(bar()).not.toBeInTheDocument()
    await waitFor(() => expect(dialog).not.toBeInTheDocument(), { timeout: 2500 })
    // The Export button went with the bar.
    await waitFor(() => expect(all()).toHaveFocus())
  })

  test('leaves only what failed ticked, not what was skipped', async () => {
    failing('notes')
    data = transcriptProviderData(ROWS.map((row) => (row.id === 'retro' ? { ...row, status: 'queued' } : row)))
    const { user } = await show()
    for (const title of ['Kickoff', 'Retro', 'Notes']) await user.click(box(title))
    await user.click(within(bar()!).getByRole('button', { name: 'Export' }))
    const dialog = await screen.findByRole('dialog', { name: '2 of 3 ready to export' })
    await user.click(within(dialog).getByRole('button', { name: 'Export' }))
    await within(dialog).findByRole('alert')
    await user.click(within(dialog).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(tickedTitles()).toEqual(['Notes']))
  })

  test('closed before it is done, it leaves the ticks', async () => {
    const { user } = await show()
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
    await user.click(box('Kickoff'))
    await user.click(box('Notes'))
    await user.click(within(bar()!).getByRole('button', { name: 'Export' }))
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Export' }))
    await user.keyboard('{Escape}')
    await waitFor(() => expect(tickedTitles()).toEqual(['Kickoff', 'Notes']))
  })

  test('from a row’s menu is for a finished one', async () => {
    data = transcriptProviderData(ROWS.map((row) => (row.id === 'retro' ? { ...row, status: 'processing' } : row)))
    const { user } = await show()
    await user.click(screen.getByRole('button', { name: 'More options for Retro' }))
    expect(screen.getByRole('menuitem', { name: /^Export…/ })).toHaveAttribute('aria-disabled', 'true')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'More options for Notes' }))
    await user.click(screen.getByRole('menuitem', { name: 'Export…' }))
    expect(await screen.findByRole('dialog', { name: 'Export Transcript' })).toHaveTextContent('“Notes”')
  })

  test.each(['Export…', 'Move to Project…', 'Delete'])('%s closed from a row’s menu leaves the keyboard on that row', async (item) => {
    const { user } = await show()
    await user.click(screen.getByRole('button', { name: 'More options for Notes' }))
    await user.click(screen.getByRole('menuitem', { name: item }))
    await screen.findByRole(item === 'Delete' ? 'alertdialog' : 'dialog')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.getByRole('button', { name: 'More options for Notes' })).toHaveFocus())
  })
})

test('a press with shift held is kept from the browser, which would select text with it', async () => {
  await show()
  expect(fireEvent.mouseDown(box('Notes'), { shiftKey: true })).toBe(false)
  expect(fireEvent.mouseDown(box('Notes'))).toBe(true)
})
