import { beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ManageTagsProvider } from '@/components/Tags/ManageTags'
import { TranscriptList } from '@/components/TranscriptTable/TranscriptList'
import { TooltipProvider } from '@/components/ui/tooltip'
import { toast } from '@/components/ui/toaster'
import type { Tag } from '@/contracts/db'
import { readPreferences } from '@/lib/settings/preferences'
import { deleteTag, fetchTagsSnapshot, mergeTags, renameTag, setTagColor } from '@/lib/supabase/queries'
import { TagsProvider } from '@/lib/tags/TagsProvider'
import type { TranscriptActions } from '@/lib/transcripts/useTranscriptActions'
import { setTestAuth } from '../helpers/auth'
import { pointer } from '../helpers/scrubPointer'
import { makeProject, makeTranscript, NOTHING_STARTING, projectProviderData, transcriptProviderData } from '../projects/fixtures'

vi.mock('@/lib/auth/AuthProvider', async () => (await import('@/__tests__/helpers/auth')).authProviderMock)
vi.mock('@/components/ui/toaster', () => ({ toast: vi.fn() }))

const tag = (id: string, name: string, color = '#4F638C'): Tag => ({
  id, user_id: 'u1', name, color, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z',
})
const INTERVIEW = tag('g1', 'Interview')
const RESEARCH = tag('g2', 'Research', '#7C3AED')
const ROWS = [
  makeTranscript({ id: 't1', title: 'Kickoff', project_id: 'studio', meeting_date: '2026-03-04' }),
  makeTranscript({ id: 't2', title: 'Review', project_id: 'mixes', meeting_date: '2026-03-03', status: 'error' }),
  makeTranscript({ id: 't3', title: 'Retro', meeting_date: '2026-03-02' }),
  makeTranscript({ id: 't4', title: 'Notes', meeting_date: '2026-03-01' }),
]
const projects = projectProviderData([
  makeProject({ id: 'studio', name: 'Studio' }), makeProject({ id: 'mixes', name: 'Mixes', parent_id: 'studio' }),
])
const transcripts = transcriptProviderData(ROWS)
vi.mock('@/lib/projects/ProjectsProvider', () => ({
  useProjectsData: () => projects,
  useTranscriptsData: () => transcripts,
  useTranscriptStarts: () => NOTHING_STARTING,
}))

const COLUMNS = ['date', 'project', 'duration', 'tags', 'added'] as const
const selection = { ticked: new Set<string>(), tick: vi.fn(), keep: vi.fn(), clear: vi.fn(), only: null, showOnly: vi.fn(), showAll: vi.fn() }
const actions = { openMove: vi.fn(), openDelete: vi.fn() } as unknown as TranscriptActions
let person = 0
let me = ''

async function show(columns: readonly (typeof COLUMNS)[number][] = COLUMNS) {
  const user = userEvent.setup()
  const view = render(
    <TooltipProvider delayDuration={0}>
      <TagsProvider><ManageTagsProvider>
        <TranscriptList transcripts={ROWS} columns={columns} actions={actions} selection={selection} name="All Transcripts" />
      </ManageTagsProvider></TagsProvider>
    </TooltipProvider>
  )
  await waitFor(() => expect(fetchTagsSnapshot).toHaveBeenCalled())
  await screen.findByRole('table')
  await act(async () => {})
  return { user, ...view }
}
type User = Awaited<ReturnType<typeof show>>['user']

// An open menu hides the page behind it, so what is there is asked for as hidden.
const titles = () => screen.getAllByTestId(/^transcript-row-/).map((row) => row.querySelector('[title]')?.textContent)
// Between the tick box for all and the menus.
const headings = () => screen.getAllByRole('columnheader', { hidden: true }).slice(1, -1).map((cell) => cell.textContent)
const filterButton = () => screen.getByRole('button', { name: /^Filter/ })

beforeEach(() => {
  vi.clearAllMocks()
  me = `list-person-${++person}`
  setTestAuth({ userId: me, ready: true })
  vi.mocked(fetchTagsSnapshot).mockResolvedValue({
    tags: [INTERVIEW, RESEARCH],
    links: [
      { transcript_id: 't1', tag_id: 'g1' }, { transcript_id: 't2', tag_id: 'g2' },
      { transcript_id: 't3', tag_id: 'g1' }, { transcript_id: 't3', tag_id: 'g2' },
    ],
  })
})

describe('Filter', () => {
  const openKind = async (user: User, kind: string) => {
    await user.click(filterButton())
    await user.click(await screen.findByRole('menuitem', { name: new RegExp(`^${kind}`) }))
  }

  test('any of several tags is enough, and a second kind narrows further', async () => {
    const { user } = await show()
    await openKind(user, 'Tag')
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Interview 2' }))
    expect(titles()).toEqual(['Kickoff', 'Retro'])
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Research 2' }))
    expect(titles()).toEqual(['Kickoff', 'Review', 'Retro'])

    await user.click(screen.getByRole('menuitem', { name: 'Back from Tag' }))
    await user.click(screen.getByRole('menuitem', { name: /^Project/ }))
    // A project counts and lists those inside it.
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Studio 2' }))
    expect(titles()).toEqual(['Kickoff', 'Review'])

    await user.keyboard('{Escape}')
    expect(filterButton()).toHaveAccessibleName('Filter, 2 on')
    expect(filterButton()).toHaveFocus()
    expect(screen.getByRole('status')).toHaveTextContent('2 of 4 transcripts')
    expect(screen.getByRole('button', { name: 'Tag: Interview or Research. Change' })).toBeInTheDocument()
  })

  test('one date at a time; pressing it again takes it off', async () => {
    const { user } = await show()
    await openKind(user, 'Date')
    await user.click(screen.getByRole('menuitemradio', { name: /^Last year/ }))
    await user.click(screen.getByRole('menuitemradio', { name: /^Today/ }))
    expect(screen.getAllByRole('menuitemradio').filter((item) => item.ariaChecked === 'true')).toHaveLength(1)
    await user.click(screen.getByRole('menuitemradio', { name: /^Today/ }))
    expect(titles()).toHaveLength(4)
  })

  test('works by keyboard alone, the arrows going in and out of a kind', async () => {
    const { user } = await show()
    filterButton().focus()
    await user.keyboard('{Enter}')
    await waitFor(() => expect(screen.getByRole('menuitem', { name: /^Tag/ })).toHaveFocus())
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowRight}')
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Back from Status' })).toBeInTheDocument())
    await user.keyboard('{End}{ArrowUp}{Enter}')
    expect(titles()).toEqual(['Review'])
    expect(screen.getByRole('menuitemcheckbox', { name: 'Failed 1' })).toHaveFocus()
    await user.keyboard('{ArrowLeft}')
    await waitFor(() => expect(screen.getByRole('menuitem', { name: /^Status/ })).toHaveFocus())
  })

  test('a label changes its filter, stays while its menu is open, and gives focus on when it goes', async () => {
    const { user } = await show()
    await openKind(user, 'Status')
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Failed 1' }))
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'Status: Failed. Change' }))
    await user.click(await screen.findByRole('menuitemcheckbox', { name: 'Failed 1' }))
    expect(titles()).toHaveLength(4)
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Completed 3' }))
    expect(titles()).toEqual(['Kickoff', 'Retro', 'Notes'])
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Completed 3' }))
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Filters on' })).not.toBeInTheDocument())
    await waitFor(() => expect(filterButton()).toHaveFocus())
  })

  test('a label’s cross, Clear all and the empty table each take filters off', async () => {
    const { user } = await show()
    await openKind(user, 'Status')
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Not started 0' }))
    await user.keyboard('{Escape}')
    expect(screen.getByText('No transcripts match.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Clear search and filters' }))
    expect(titles()).toHaveLength(4)

    await openKind(user, 'Status')
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Failed 1' }))
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'Remove status filter' }))
    expect(titles()).toHaveLength(4)
    expect(filterButton()).toHaveFocus()

    await openKind(user, 'Status')
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Completed 3' }))
    await user.keyboard('{Escape}')
    await openKind(user, 'Tag')
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Interview 2' }))
    await user.keyboard('{Escape}')
    expect(titles()).toEqual(['Kickoff', 'Retro'])
    await user.click(screen.getByRole('button', { name: 'Clear all' }))
    expect(titles()).toHaveLength(4)
    expect(screen.queryByRole('group', { name: 'Filters on' })).not.toBeInTheDocument()
    expect(filterButton()).toHaveFocus()
  })

  test('two projects with one name are told apart by where they are', async () => {
    const before = projects.tree
    onTestFinished(() => { projects.tree = before })
    projects.tree = projectProviderData([
      makeProject({ id: 'studio', name: 'Studio' }), makeProject({ id: 'mixes', name: 'Mixes', parent_id: 'studio' }),
      makeProject({ id: 'old', name: 'Mixes' }),
    ]).tree
    const { user } = await show()
    await openKind(user, 'Project')
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Mixes (Studio / Mixes) 1' }))
    await user.keyboard('{Escape}')
    expect(screen.getByRole('button', { name: 'Project: Studio / Mixes. Change' })).toBeInTheDocument()
  })
})

describe('Manage tags', () => {
  const manage = async (user: User) => {
    await user.click(filterButton())
    await user.click(await screen.findByRole('menuitem', { name: /^Tag/ }))
    await user.click(screen.getByRole('menuitem', { name: 'Manage tags…' }))
    return screen.findByRole('dialog', { name: 'Manage tags' })
  }

  test('opens from the tag filter, says how many carry each tag, and gives focus back', async () => {
    const { user } = await show()
    const dialog = await manage(user)
    expect(within(dialog).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Interview2 transcripts', 'Research2 transcripts'])
    await user.keyboard('{Escape}')
    await waitFor(() => expect(filterButton()).toHaveFocus())
  })

  test('opens from a row’s tag box, and gives focus back to its ⋯ button', async () => {
    const { user } = await show()
    const more = screen.getByRole('button', { name: 'More options for Notes' })
    await user.click(more)
    await user.click(await screen.findByRole('menuitem', { name: 'Tags…' }))
    await user.click(await screen.findByRole('button', { name: 'Manage tags…' }))
    await screen.findByRole('dialog', { name: 'Manage tags' })
    expect(screen.queryByRole('combobox', { hidden: true })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(more).toHaveFocus())
  })

  test('renames, and Escape leaves the name before it leaves the dialog', async () => {
    const { user } = await show()
    vi.mocked(renameTag).mockResolvedValue({ ...RESEARCH, name: 'Discovery' })
    await manage(user)
    await user.click(screen.getByRole('button', { name: 'Rename Research' }))
    await user.keyboard('Nope{Escape}')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Rename Research' })).toHaveFocus())
    expect(renameTag).not.toHaveBeenCalled()

    await user.keyboard('{Enter}')
    await user.clear(screen.getByRole('textbox', { name: 'New name for Research' }))
    await user.keyboard('{Enter}')
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a name.')
    await user.keyboard('Discovery{Enter}')
    expect(renameTag).toHaveBeenCalledWith('g2', 'Research', 'Discovery')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Rename Discovery' })).toHaveFocus())
  })

  test('a name that is taken offers to merge, and a filter on the old tag follows', async () => {
    const { user } = await show()
    vi.mocked(mergeTags).mockResolvedValue({ tag: INTERVIEW, merged: true })
    await user.click(filterButton())
    await user.click(await screen.findByRole('menuitem', { name: /^Tag/ }))
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Research 2' }))
    expect(titles()).toEqual(['Review', 'Retro'])
    await user.click(screen.getByRole('menuitem', { name: 'Manage tags…' }))

    await user.click(await screen.findByRole('button', { name: 'Rename Research' }))
    await user.clear(screen.getByRole('textbox', { name: 'New name for Research' }))
    await user.keyboard('interview')
    expect(screen.getByText(/“Interview” already exists/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Merge…' }))
    const ask = await screen.findByRole('alertdialog', { name: 'Merge Research into Interview?' })
    expect(ask).toHaveTextContent('The 2 transcripts tagged Research')
    await user.click(within(ask).getByRole('button', { name: 'Merge' }))
    expect(mergeTags).toHaveBeenCalledWith('g2', 'g1')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Rename Interview' })).toHaveFocus())
    await user.keyboard('{Escape}')
    expect(await screen.findByRole('button', { name: 'Tag: Interview. Change' })).toBeInTheDocument()
    expect(titles()).toEqual(['Kickoff', 'Review', 'Retro'])
  })

  test('a merge that fails leaves the filter as it was', async () => {
    const { user } = await show()
    vi.mocked(mergeTags).mockRejectedValue(Object.assign(new Error('no'), { code: '42501' }))
    await user.click(filterButton())
    await user.click(await screen.findByRole('menuitem', { name: /^Tag/ }))
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Research 2' }))
    await user.click(screen.getByRole('menuitem', { name: 'Manage tags…' }))
    await user.click(await screen.findByRole('button', { name: 'Rename Research' }))
    await user.clear(screen.getByRole('textbox', { name: 'New name for Research' }))
    await user.keyboard('Interview{Enter}')
    await user.click(await screen.findByRole('button', { name: 'Merge' }))
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await user.keyboard('{Escape}')
    expect(await screen.findByRole('button', { name: 'Tag: Research. Change' })).toBeInTheDocument()
    expect(titles()).toEqual(['Review', 'Retro'])
  })

  test('merging a tag that was already deleted elsewhere takes its filter off, and no other goes on', async () => {
    const { user } = await show()
    vi.mocked(mergeTags).mockResolvedValue({ tag: INTERVIEW, merged: false })
    await user.click(filterButton())
    await user.click(await screen.findByRole('menuitem', { name: /^Tag/ }))
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Research 2' }))
    await user.click(screen.getByRole('menuitem', { name: 'Manage tags…' }))
    await user.click(await screen.findByRole('button', { name: 'Rename Research' }))
    await user.clear(screen.getByRole('textbox', { name: 'New name for Research' }))
    await user.keyboard('Interview{Enter}')
    vi.mocked(fetchTagsSnapshot).mockResolvedValue({ tags: [INTERVIEW], links: [{ transcript_id: 't1', tag_id: 'g1' }] })
    await user.click(await screen.findByRole('button', { name: 'Merge' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    await user.keyboard('{Escape}')
    await waitFor(() => expect(filterButton()).toHaveFocus())
    expect(filterButton()).toHaveAccessibleName('Filter')
    expect(titles()).toHaveLength(4)
  })

  test('a name given in another tab while this one is typed is not written over', async () => {
    const { user } = await show()
    vi.mocked(renameTag).mockResolvedValue({ ...RESEARCH, name: 'Mine' })
    await manage(user)
    await user.click(screen.getByRole('button', { name: 'Rename Research' }))
    vi.mocked(fetchTagsSnapshot).mockResolvedValue({ tags: [INTERVIEW, { ...RESEARCH, name: 'Theirs' }], links: [] })
    await act(async () => { window.dispatchEvent(new Event('focus')) })
    await user.clear(screen.getByRole('textbox', { name: 'New name for Research' }))
    await user.keyboard('Mine{Enter}')
    expect(renameTag).toHaveBeenCalledWith('g2', 'Research', 'Mine')
  })

  test('a slow rename leaves alone the tag being changed after it, and still says if it failed', async () => {
    const { user } = await show()
    let fail = (_: Error) => {}
    vi.mocked(renameTag).mockReturnValue(new Promise((_, reject) => { fail = reject }))
    await manage(user)
    await user.click(screen.getByRole('button', { name: 'Rename Research' }))
    await user.keyboard('Slow{Enter}')
    await user.click(screen.getByRole('button', { name: 'Rename Interview' }))
    await act(async () => fail(Object.assign(new Error('no'), { code: '42501' })))
    expect(screen.getByRole('textbox', { name: 'New name for Interview' })).toHaveFocus()
    expect(toast).toHaveBeenCalledTimes(1)
  })

  test('from a row that its deleted tag takes out of the list, focus goes to Filter', async () => {
    const { user } = await show()
    await user.click(filterButton())
    await user.click(await screen.findByRole('menuitem', { name: /^Tag/ }))
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Interview 2' }))
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Research 2' }))
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'More options for Kickoff' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Tags…' }))
    await user.click(await screen.findByRole('button', { name: 'Manage tags…' }))
    await user.click(await screen.findByRole('button', { name: 'Delete Interview' }))
    await user.click(await screen.findByRole('button', { name: 'Delete tag' }))
    await waitFor(() => expect(screen.queryByText('Kickoff')).not.toBeInTheDocument())
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    await user.keyboard('{Escape}')
    await waitFor(() => expect(filterButton()).toHaveFocus())
  })

  test('says how many lose a tag before deleting it', async () => {
    const { user } = await show()
    await manage(user)
    await user.click(screen.getByRole('button', { name: 'Delete Interview' }))
    const ask = await screen.findByRole('alertdialog', { name: 'Delete Interview?' })
    expect(ask).toHaveTextContent('It comes off 2 transcripts. No transcript is deleted.')
    expect(deleteTag).not.toHaveBeenCalled()
    await user.click(within(ask).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Delete Interview' })).toHaveFocus())
    await user.keyboard('{Enter}')
    await user.click(await screen.findByRole('button', { name: 'Delete tag' }))
    expect(deleteTag).toHaveBeenCalledWith('g1')
    await waitFor(() => expect(screen.queryByText('Interview')).not.toBeInTheDocument())
  })

  test('changes a colour', async () => {
    const { user } = await show()
    vi.mocked(setTagColor).mockResolvedValue({ ...INTERVIEW, color: '#C73E1D' })
    await manage(user)
    await user.click(screen.getByRole('button', { name: 'Change colour of Interview' }))
    const other = screen.getAllByRole('radio').find((swatch) => swatch.getAttribute('value') === '#C73E1D')!
    await user.click(other)
    expect(setTagColor).toHaveBeenCalledWith('g1', '#4F638C', '#C73E1D')
  })
})

describe('Columns', () => {
  const START = ['Transcript', 'Date', 'Project', 'Duration', 'Tags']
  const open = async (user: User) => {
    await user.click(screen.getByRole('button', { name: 'Columns' }))
    return screen.findByRole('menu')
  }
  const item = (name: string) => screen.getByRole('menuitemcheckbox', { name: new RegExp(`^${name}`) })

  test('shows and hides, keeping the choice for this account alone', async () => {
    const { user, unmount } = await show()
    expect(headings()).toEqual(START)
    await open(user)
    await user.click(item('Date added'))
    await user.click(item('Project'))
    expect(headings()).toEqual(['Transcript', 'Date', 'Duration', 'Tags', 'Date added'])
    unmount()
    const again = await show()
    expect(headings()).toEqual(['Transcript', 'Date', 'Duration', 'Tags', 'Date added'])
    again.unmount()
    setTestAuth({ userId: 'someone-else', ready: true })
    await show()
    expect(headings()).toEqual(START)
  })

  test('Alt and an arrow move a column and keep the focus on it; Reset puts all back', async () => {
    const { user } = await show()
    await open(user)
    item('Tags').focus()
    await user.keyboard('{Alt>}{ArrowUp}{ArrowUp}{ArrowUp}{ArrowUp}{/Alt}')
    expect(headings()).toEqual(['Transcript', 'Tags', 'Date', 'Project', 'Duration'])
    expect(item('Tags')).toHaveFocus()
    expect(within(screen.getByRole('menu')).getByRole('status')).toHaveTextContent('Tags, 2 of 6')
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}')
    expect(headings()).toEqual(['Transcript', 'Date', 'Tags', 'Project', 'Duration'])
    expect(item('Tags')).toHaveFocus()
    await user.click(screen.getByRole('menuitem', { name: 'Reset columns' }))
    expect(headings()).toEqual(START)
  })

  test('says so when the browser can’t keep the choice', async () => {
    const { user } = await show()
    await open(user)
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full') })
    onTestFinished(() => full.mockRestore())
    await user.click(item('Tags'))
    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t save this in your browser.')
  })

  test('dragging the grip moves a column when it is let go, and never ticks it', async () => {
    const { user } = await show()
    const menu = await open(user)
    const list = within(menu).getByRole('group', { name: 'Columns' })
    list.getBoundingClientRect = () => ({ top: 100, height: 200 }) as DOMRect
    const grip = menu.querySelector<HTMLElement>('[data-grip="tags"]')!
    pointer.down(grip, { clientY: 240 })
    pointer.move(grip, { clientY: 150 })
    expect(headings()).toEqual(START)
    expect(item('Tags').style.order).toBe('1')
    pointer.move(grip, { clientY: 20 })
    pointer.up(grip)
    fireEvent.click(grip)
    expect(headings()).toEqual(['Transcript', 'Tags', 'Date', 'Project', 'Duration'])
    expect(readPreferences(me).transcriptColumns[0]).toEqual({ id: 'tags', shown: true })
    // The next press outside still closes the menu.
    pointer.down(document.body)
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
  })

  test('hiding the column sorted by goes back to the newest first, for good', async () => {
    const { user } = await show()
    await user.click(screen.getByRole('button', { name: 'Project' }))
    expect(titles()).toEqual(['Review', 'Kickoff', 'Retro', 'Notes'])
    await open(user)
    await user.click(item('Project'))
    expect(titles()).toEqual(['Kickoff', 'Review', 'Retro', 'Notes'])
    await user.click(item('Project'))
    expect(titles()).toEqual(['Kickoff', 'Review', 'Retro', 'Notes'])
  })

  test('the press that closes a menu presses nothing under it, and the next one does', async () => {
    const { user } = await show()
    const pressed = vi.fn((event: Event) => event.preventDefault())
    const link = screen.getByRole('link', { name: 'Notes' })
    link.addEventListener('click', pressed)
    await open(user)
    pointer.down(document.body)
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
    fireEvent.click(link)
    expect(pressed).not.toHaveBeenCalled()
    fireEvent.click(link)
    expect(pressed).toHaveBeenCalledTimes(1)
  })

  test('says where a column is that the table is too narrow for', async () => {
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(300)
    onTestFinished(() => width.mockRestore())
    const { user } = await show()
    expect(headings()[0]).toBe('TranscriptDate')
    await open(user)
    // On a phone these are written under the title.
    expect(item('Duration')).toHaveTextContent('Under the title')
    expect(item('Tags')).toHaveTextContent('No room')
  })

  test('says which columns this page has no use for', async () => {
    const { user } = await show(['date', 'duration', 'tags', 'added'])
    expect(headings()).toEqual(['Transcript', 'Date', 'Duration', 'Tags'])
    await open(user)
    expect(item('Project')).toHaveTextContent('Not used here')
    expect(item('Duration')).not.toHaveTextContent('Not used here')
  })
})
