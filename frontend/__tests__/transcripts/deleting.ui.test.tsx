import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DeleteNotices } from '@/components/DeleteNotices'
import { AddTranscriptsDialog } from '@/components/Projects/AddTranscriptsDialog'
import { TranscriptActionDialogs } from '@/components/TranscriptActionDialogs'
import { TranscriptList } from '@/components/TranscriptTable/TranscriptList'
import { __resetToastsForTesting, Toaster } from '@/components/ui/toaster'
import { TooltipProvider } from '@/components/ui/tooltip'
import { fetchTagsSnapshot } from '@/lib/supabase/queries'
import { TagsProvider } from '@/lib/tags/TagsProvider'
import { DeleteTranscriptRequestError } from '@/lib/transcripts/delete-client'
import { deleteQueue, useDeletes } from '@/lib/transcripts/deleteQueue'
import { useTranscriptActions } from '@/lib/transcripts/useTranscriptActions'
import { useTranscriptSelection } from '@/lib/transcripts/useTranscriptSelection'
import { setTestAuth } from '../helpers/auth'
import { makeProject, makeTranscript, projectProviderData, transcriptProviderData } from '../projects/fixtures'

vi.mock('@/lib/auth/AuthProvider', async () => (await import('@/__tests__/helpers/auth')).authProviderMock)
/** The requests sent, newest last, for a test to answer. */
let asked: { id: string; succeed: () => void; fail: (error: Error) => void }[] = []
vi.mock('@/lib/transcripts/delete-client', async (original) => ({
  ...await original<object>(),
  deleteTranscriptRequest: (id: string) => new Promise<void>((succeed, fail) => asked.push({ id, succeed, fail })),
}))

const projects = projectProviderData([makeProject({ id: 'studio', name: 'Studio' })])
let data: ReturnType<typeof transcriptProviderData>
let starting: Set<string>
vi.mock('@/lib/projects/ProjectsProvider', () => ({
  useProjectsData: () => projects,
  useTranscriptsData: () => data,
  useTranscriptStarts: () => ({ starting, startTranscript: vi.fn() }),
}))

const TITLES = ['Kickoff', 'Review', 'Retro', 'Notes']
const ROWS = TITLES.map((title, index) =>
  makeTranscript({ id: title.toLowerCase(), title, meeting_date: `2026-03-0${9 - index}` }))
const COLUMNS = ['date'] as const

function Page() {
  const actions = useTranscriptActions()
  const selection = useTranscriptSelection()
  const { deleted } = useDeletes()
  const rows = data.transcripts.filter(({ id }) => !deleted.has(id))
  return (
    <>
      <TranscriptList transcripts={rows} columns={COLUMNS} actions={actions} selection={selection} name="All Transcripts" />
      <TranscriptActionDialogs actions={actions} />
    </>
  )
}

/** The app around whichever page is open, as the layout has it. */
const App = ({ page = <Page /> }) => (
  <TooltipProvider>
    <TagsProvider>{page}<DeleteNotices /></TagsProvider>
    <Toaster />
  </TooltipProvider>
)

async function show() {
  // The notices take clicks through a class, and there are no styles here.
  const user = userEvent.setup({ pointerEventsCheck: 0 })
  const view = render(<App />)
  await screen.findByRole('table')
  return { user, view }
}
type User = Awaited<ReturnType<typeof show>>['user']

const box = (title: string) => screen.getByRole('checkbox', { name: `Select ${title}` })
const row = (title: string) => screen.getByTestId(`transcript-row-${title.toLowerCase()}`)
const bar = () => screen.queryByRole('region', { name: 'Selected transcripts' })
const notice = () => screen.queryByRole('group', { name: 'Deleting' })
const succeed = () => act(async () => asked.at(-1)!.succeed())
const fail = (error: Error) => act(async () => asked.at(-1)!.fail(error))

async function askToDelete(user: User, ...titles: string[]) {
  for (const title of titles) await user.click(box(title))
  await user.click(within(bar()!).getByRole('button', { name: 'Delete' }))
  return screen.findByRole('alertdialog')
}
async function deleteThem(user: User, ...titles: string[]) {
  const dialog = await askToDelete(user, ...titles)
  await user.click(within(dialog).getByRole('button', { name: 'Delete' }))
  await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
}
/** What the browser is told as the tab is closed: true if it asks first. */
const closingAsks = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))

let person = 0
beforeEach(() => {
  asked = []
  starting = new Set()
  setTestAuth({ userId: `deletes-person-${++person}`, ready: true })
  vi.mocked(fetchTagsSnapshot).mockResolvedValue({ tags: [], links: [] })
  data = transcriptProviderData(ROWS)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  act(() => {
    deleteQueue.close()
    __resetToastsForTesting()
  })
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('the question', () => {
  test('gives the number and every title, those out of view first, and is settled as it opens', async () => {
    const { user, view } = await show()
    await user.click(box('Notes'))
    await user.type(screen.getByRole('textbox', { name: 'Search transcripts' }), 're')
    const dialog = await askToDelete(user, 'Review')
    expect(dialog).toHaveAccessibleName('Delete 2 transcripts?')
    expect(dialog).toHaveAccessibleDescription('Their audio goes too. This can’t be undone.')
    const titles = () => within(dialog).getAllByRole('listitem').map((item) => item.textContent)
    expect(titles()).toEqual(['NotesNot shown', 'Review'])
    // Another tab deletes one while it is open.
    data = { ...data, transcripts: ROWS.filter(({ id }) => id !== 'notes') }
    view.rerender(<App />)
    expect(titles()).toEqual(['NotesNot shown', 'Review'])
    expect(asked).toEqual([])
  })

  test('says when the only one isn’t in view', async () => {
    const { user } = await show()
    await user.click(box('Notes'))
    await user.type(screen.getByRole('textbox', { name: 'Search transcripts' }), 're')
    await user.click(within(screen.getByRole('region', { name: 'Selected transcripts' })).getByRole('button', { name: 'Delete' }))
    const dialog = screen.getByRole('alertdialog', { name: 'Delete “Notes”?' })
    expect(dialog).toHaveAccessibleDescription('It isn’t shown in the list at the moment. Its audio goes too. This can’t be undone.')
  })

  test('points out those still being transcribed', async () => {
    data = transcriptProviderData([
      { ...ROWS[0], status: 'processing' }, { ...ROWS[1], status: 'queued' }, { ...ROWS[2], status: 'created' }, ROWS[3],
    ])
    starting = new Set(['retro'])
    const { user } = await show()
    const dialog = await askToDelete(user, ...TITLES)
    expect(within(dialog).getAllByRole('listitem').map((item) => item.textContent))
      .toEqual(['KickoffTranscribing', 'ReviewQueued', 'RetroTranscribing', 'Notes'])
    expect(dialog).toHaveTextContent('3 are still being transcribed, and won’t be finished.')
  })

  test('Cancel deletes nothing and keeps the ticks', async () => {
    const { user } = await show()
    const dialog = await askToDelete(user, 'Kickoff', 'Notes')
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(bar()).toHaveTextContent('2 selected'))
    expect(asked).toEqual([])
  })
})

describe('while they are deleted', () => {
  test('the rows say so and nothing can be done with them, and each goes once it is confirmed', async () => {
    const { user } = await show()
    await deleteThem(user, 'Kickoff', 'Review')
    expect(bar()).not.toBeInTheDocument()
    for (const title of ['Kickoff', 'Review']) {
      expect(row(title)).toHaveTextContent('Deleting…')
      expect(within(row(title)).queryByRole('link', { name: title })).not.toBeInTheDocument()
      expect(box(title)).toBeDisabled()
      expect(screen.getByRole('button', { name: `More options for ${title}` })).toBeDisabled()
    }
    // The box for them all passes over them.
    await user.click(screen.getByRole('checkbox', { name: 'Select all 2 shown' }))
    expect(bar()).toHaveTextContent('2 selected')

    expect(notice()).toHaveTextContent('Deleting 1 of 2')
    expect(asked.map(({ id }) => id)).toEqual(['kickoff'])
    await succeed()
    expect(screen.queryByText('Kickoff', { selector: '[role="row"] *' })).not.toBeInTheDocument()
    expect(notice()).toHaveTextContent('Deleting 2 of 2Review')
    await succeed()
    expect(notice()).not.toBeInTheDocument()
    expect(screen.getByText('Deleted 2 transcripts')).toBeInTheDocument()
  })

  test('Stop gives back those not started, and says how many were kept', async () => {
    const { user } = await show()
    await deleteThem(user, 'Kickoff', 'Review', 'Notes')
    await user.click(within(notice()!).getByRole('button', { name: 'Stop' }))
    expect(notice()).toHaveTextContent('Stopping…')
    expect(row('Review')).not.toHaveTextContent('Deleting…')
    expect(within(row('Review')).getByRole('link', { name: 'Review' })).toBeInTheDocument()
    expect(row('Kickoff')).toHaveTextContent('Deleting…')
    await succeed()
    expect(screen.getByText('Stopped. Deleted 1, kept 2.')).toBeInTheDocument()
    expect(asked).toHaveLength(1)
  })

  test('it carries on over other pages, and closing the tab asks first until it is done', async () => {
    const { user, view } = await show()
    expect(closingAsks()).toBe(false)
    await deleteThem(user, 'Kickoff', 'Review')
    expect(closingAsks()).toBe(true)
    view.rerender(<App page={<p>People</p>} />)
    await succeed()
    expect(notice()).toHaveTextContent('Deleting 2 of 2')
    expect(closingAsks()).toBe(true)
    await succeed()
    expect(closingAsks()).toBe(false)
  })

  test('Add Transcripts doesn’t offer one', async () => {
    const { user, view } = await show()
    await deleteThem(user, 'Kickoff')
    view.rerender(<App page={<AddTranscriptsDialog projectId="studio" onClose={vi.fn()} />} />)
    expect(screen.getAllByRole('checkbox').map((each) => each.closest('label')!.textContent)).toEqual([
      expect.stringContaining('Review'), expect.stringContaining('Retro'), expect.stringContaining('Notes'),
    ])
  })

  test('the account going takes its notices and stops the queue', async () => {
    const { user, view } = await show()
    await deleteThem(user, 'Kickoff', 'Review')
    view.rerender(<Toaster />)
    expect(notice()).not.toBeInTheDocument()
    await succeed()
    expect(asked).toHaveLength(1)
    expect(screen.queryByText(/^Deleted/)).not.toBeInTheDocument()
    expect(closingAsks()).toBe(false)
  })
})

describe('what goes wrong', () => {
  test('one refused comes back, and its reason stays until it is read or tried again', async () => {
    const { user } = await show()
    await deleteThem(user, 'Kickoff', 'Review')
    await fail(new DeleteTranscriptRequestError(502, { error: 'Some files could not be removed.' }))
    const trouble = () => screen.getByRole('group', { name: 'Couldn’t finish deleting “Kickoff”' })
    expect(trouble()).toHaveTextContent('Some files could not be removed.')
    expect(row('Kickoff')).not.toHaveTextContent('Deleting…')
    await succeed()
    expect(screen.getByText('Deleted “Review”')).toBeInTheDocument()

    await user.keyboard('{Escape}')
    await user.click(within(trouble()).getByRole('button', { name: 'Try again' }))
    expect(screen.queryByRole('group', { name: /Couldn’t finish/ })).not.toBeInTheDocument()
    expect(row('Kickoff')).toHaveTextContent('Deleting…')
    expect(asked.at(-1)!.id).toBe('kickoff')
  })

  test('several refused are one notice, each with its own reason', async () => {
    const { user } = await show()
    await deleteThem(user, 'Kickoff', 'Review')
    await fail(new DeleteTranscriptRequestError(502, { error: 'Files remain.' }))
    await fail(new DeleteTranscriptRequestError(409, { error: 'It changed.' }))
    const trouble = screen.getByRole('group', { name: 'Couldn’t finish deleting 2 transcripts' })
    expect(within(trouble).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['KickoffFiles remain.', 'ReviewIt changed.'])
    await user.click(within(trouble).getByRole('button', { name: 'Dismiss' }))
    expect(trouble).not.toBeInTheDocument()
    expect(row('Kickoff')).toBeInTheDocument()
  })

  test('with no answer it pauses as not confirmed, never as deleted or failed', async () => {
    const { user } = await show()
    await deleteThem(user, 'Kickoff', 'Review')
    vi.useFakeTimers()
    for (let i = 0; i < 3; i++) {
      await fail(new TypeError('Failed to fetch'))
      await act(() => vi.advanceTimersByTimeAsync(3_000))
    }
    vi.useRealTimers()
    expect(notice()).toHaveTextContent('Not confirmed')
    expect(notice()).toHaveTextContent('We couldn’t confirm that “Kickoff” was deleted. Check your connection. 1 more is waiting.')
    expect(row('Kickoff')).toHaveTextContent('Deleting…')
    expect(closingAsks()).toBe(true)

    await user.click(within(notice()!).getByRole('button', { name: 'Stop' }))
    expect(await screen.findByRole('group', { name: 'Not confirmed: “Kickoff”' })).toHaveTextContent('it may have been deleted')
    expect(screen.getByText('Stopped. Kept 1.')).toBeInTheDocument()
    expect(row('Kickoff')).not.toHaveTextContent('Deleting…')
    expect(document.body).not.toHaveTextContent(/failed|nothing was deleted/i)
    expect(closingAsks()).toBe(false)
  })
})
