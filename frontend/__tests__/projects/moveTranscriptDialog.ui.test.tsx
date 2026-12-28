import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import React from 'react'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MoveTranscriptDialog } from '@/components/Projects/MoveTranscriptDialog'
import { buildProjectTree } from '@/core/projects/tree'
import { makeProject, makeTranscript } from './fixtures'
import { __resetToastsForTesting, closeActionToasts, Toaster } from '@/components/ui/toaster'
import { RealtimeScopeAbortError } from '@/lib/supabase/realtime'
import type { MoveRequest } from '@/lib/transcripts/useTranscriptActions'

const mockUseProjectsData = vi.fn()
const mockUseTranscriptsData = vi.fn()
vi.mock('@/lib/projects/ProjectsProvider', () => ({
  useProjectsData: () => mockUseProjectsData(),
  useTranscriptsData: () => mockUseTranscriptsData(),
}))

describe('MoveTranscriptDialog', () => {
  const moveTranscripts = vi.fn()
  const ALPHA = { transcripts: [{ id: 't1', title: 'Alpha', project_id: 'current', status: 'completed' as const }] }
  const returnTranscripts = vi.fn()
  const createProject = vi.fn()
  const current = makeProject({ id: 'current', name: 'Current' })
  const destination = makeProject({ id: 'destination', name: 'Destination' })
  const deleting = makeProject({ id: 'deleting', name: 'Deleting', deleting_at: '2026-09-15T00:00:00Z' })

  beforeEach(() => {
    vi.clearAllMocks()
    moveTranscripts.mockImplementation(async (ids: string[]) => ({
      moved: ids.map((id) => ({ id, from_project_id: 'current' })), already_there: [], missing: [],
    }))
    createProject.mockResolvedValue(makeProject({ id: 'created', name: 'Created' }))
    mockUseProjectsData.mockReturnValue({
      tree: buildProjectTree([current, destination, deleting]),
      createProject,
    })
    mockUseTranscriptsData.mockReturnValue({ transcripts: [], moveTranscripts, returnTranscripts })
  })

  test('preselects the current location, disables unchanged moves, and moves to Unfiled', async () => {
    const user = userEvent.setup()
    render(<MoveTranscriptDialog onClose={vi.fn()} request={ALPHA} />)

    expect(screen.getByRole('button', { name: 'Move' })).toBeDisabled()
    expect(screen.queryByRole('treeitem', { name: /Deleting/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole('treeitem', { name: 'Unfiled' }))
    await user.click(screen.getByRole('button', { name: 'Move' }))
    await waitFor(() => expect(moveTranscripts).toHaveBeenCalledWith(['t1'], null))
  })

  test('says when the projects are loading or could not be loaded, rather than offering only Unfiled', async () => {
    const user = userEvent.setup()
    const refetchProjects = vi.fn().mockResolvedValue(undefined)
    const unread = { tree: buildProjectTree([]), createProject, refetchProjects }
    const target = { transcripts: [{ id: 't1', title: 'Alpha', project_id: null, status: 'completed' as const }] }
    mockUseProjectsData.mockReturnValue({ ...unread, projectsLoading: true })
    const view = render(<MoveTranscriptDialog onClose={vi.fn()} request={target} />)
    expect(screen.getByText('Loading projects…')).toBeInTheDocument()
    expect(screen.queryByRole('treeitem')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New Project' })).toBeDisabled()

    mockUseProjectsData.mockReturnValue({ ...unread, projectError: new Error('offline') })
    view.rerender(<MoveTranscriptDialog onClose={vi.fn()} request={target} />)
    expect(screen.getByRole('alert')).toHaveTextContent('We couldn\'t load your projects.')
    expect(screen.queryByRole('treeitem')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New Project' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(refetchProjects).toHaveBeenCalledTimes(1)

    // With a list to show, an error doesn't replace it.
    mockUseProjectsData.mockReturnValue({ ...unread, tree: buildProjectTree([destination]), projectError: new Error('offline') })
    view.rerender(<MoveTranscriptDialog onClose={vi.fn()} request={target} />)
    expect(screen.getByRole('treeitem', { name: /Destination/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New Project' })).toBeEnabled()
  })

  test('creates under the selected node and selects the new project', async () => {
    const user = userEvent.setup()
    render(<MoveTranscriptDialog onClose={vi.fn()} request={ALPHA} />)
    await user.click(screen.getByRole('treeitem', { name: /Destination/ }))
    await user.click(screen.getByRole('button', { name: 'New Project' }))
    await user.type(await screen.findByLabelText('Project name'), 'Created')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    await waitFor(() => expect(createProject).toHaveBeenCalledWith({ name: 'Created', parent_id: 'destination' }))
    expect(screen.getByRole('button', { name: 'Move' })).toBeEnabled()
  })

  test('follows a live move made elsewhere while the selection is untouched', () => {
    const data = mockUseTranscriptsData()
    const target = { transcripts: [{ id: 't1', title: 'Alpha', project_id: 'current', status: 'completed' as const }] }
    mockUseTranscriptsData.mockReturnValue({ ...data, transcripts: [makeTranscript({ id: 't1', project_id: 'current' })] })
    const view = render(<MoveTranscriptDialog onClose={vi.fn()} request={target} />)
    expect(screen.getByRole('treeitem', { name: /Current/ })).toHaveAttribute('aria-selected', 'true')

    mockUseTranscriptsData.mockReturnValue({ ...data, transcripts: [makeTranscript({ id: 't1', project_id: 'destination' })] })
    view.rerender(<MoveTranscriptDialog onClose={vi.fn()} request={target} />)

    expect(screen.getByRole('treeitem', { name: /Destination/ })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('button', { name: 'Move' })).toBeDisabled()
  })

  test('keeps a destination the user picked when the transcript moves elsewhere', async () => {
    const user = userEvent.setup()
    const data = mockUseTranscriptsData()
    const target = { transcripts: [{ id: 't1', title: 'Alpha', project_id: 'current', status: 'completed' as const }] }
    mockUseTranscriptsData.mockReturnValue({ ...data, transcripts: [makeTranscript({ id: 't1', project_id: 'current' })] })
    const view = render(<MoveTranscriptDialog onClose={vi.fn()} request={target} />)
    await user.click(screen.getByRole('treeitem', { name: 'Unfiled' }))

    mockUseTranscriptsData.mockReturnValue({ ...data, transcripts: [makeTranscript({ id: 't1', project_id: 'destination' })] })
    view.rerender(<MoveTranscriptDialog onClose={vi.fn()} request={target} />)

    expect(screen.getByRole('treeitem', { name: 'Unfiled' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('button', { name: 'Move' })).toBeEnabled()
  })

  test('closes quietly when a move is cancelled by a scope change', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    moveTranscripts.mockRejectedValueOnce(new RealtimeScopeAbortError())
    render(<MoveTranscriptDialog onClose={onClose} request={ALPHA} />)

    await user.click(screen.getByRole('treeitem', { name: /Destination/ }))
    await user.click(screen.getByRole('button', { name: 'Move' }))

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  test('does not select a project whose creation was cancelled by a scope change', async () => {
    const user = userEvent.setup()
    createProject.mockRejectedValueOnce(new RealtimeScopeAbortError())
    render(<MoveTranscriptDialog onClose={vi.fn()} request={ALPHA} />)

    await user.click(screen.getByRole('treeitem', { name: /Destination/ }))
    await user.click(screen.getByRole('button', { name: 'New Project' }))
    await user.type(await screen.findByLabelText('Project name'), 'Cancelled')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    await waitFor(() => expect(createProject).toHaveBeenCalledTimes(1))
    expect(screen.getByRole('treeitem', { name: /Destination/ })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('button', { name: 'Move' })).toBeEnabled()
  })

  test('says when the only one isn’t in the list behind', () => {
    const view = render(<MoveTranscriptDialog onClose={vi.fn()} request={ALPHA} />)
    expect(screen.getByRole('dialog')).toHaveAccessibleDescription('Choose a new project or move it to Unfiled.')
    view.rerender(<MoveTranscriptDialog onClose={vi.fn()} request={{ ...ALPHA, notShown: new Set([ALPHA.transcripts[0].id]) }} />)
    expect(screen.getByRole('dialog')).toHaveAccessibleDescription('It isn’t shown in the list at the moment. Choose a new project or move it to Unfiled.')
  })

  describe('several at once', () => {
    const MANY = {
      transcripts: [
        { id: 't1', title: 'Alpha', project_id: 'current', status: 'completed' as const },
        { id: 't2', title: 'Beta', project_id: null, status: 'completed' as const },
        { id: 't3', title: 'Gamma', project_id: 'current', status: 'completed' as const },
      ],
      notShown: new Set(['t2']),
    }
    const LOST = { message: 'Failed to fetch', code: '' }
    afterEach(() => { act(() => __resetToastsForTesting()) })

    /** Opens the dialog, picks Destination and presses Move. */
    const moveThem = async (request: MoveRequest = MANY) => {
      const user = userEvent.setup()
      const onClose = vi.fn()
      render(<><MoveTranscriptDialog request={request} onClose={onClose} /><Toaster /></>)
      await user.click(screen.getByRole('treeitem', { name: 'Destination' }))
      await user.click(screen.getByRole('button', { name: 'Move' }))
      return { user, onClose }
    }
    // The dialog here stays open, which hides the toasts beside it.
    const press = (user: ReturnType<typeof userEvent.setup>, name: string) => user.click(screen.getByRole('button', { name, hidden: true }))

    test('names every one and which are out of view, and waits for a place to be chosen', async () => {
      const user = userEvent.setup()
      render(<MoveTranscriptDialog request={MANY} onClose={vi.fn()} />)
      const dialog = screen.getByRole('dialog', { name: 'Move 3 transcripts' })
      expect(within(dialog).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Alpha', 'BetaNot shown', 'Gamma'])
      expect(dialog).toHaveTextContent('1 of them isn’t shown in the list at the moment.')
      expect(screen.queryByRole('treeitem', { selected: true })).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Move' })).toBeDisabled()
      // Two are there already, and one isn't.
      await user.click(screen.getByRole('treeitem', { name: 'Current' }))
      expect(screen.getByRole('button', { name: 'Move' })).toBeEnabled()
    })

    test('Undo sends each back to where the database says it came from, not to where the page had it', async () => {
      moveTranscripts.mockResolvedValueOnce({
        // Another tab had moved Alpha to Unfiled first.
        moved: [{ id: 't1', from_project_id: null }, { id: 't3', from_project_id: 'current' }],
        already_there: ['t2'],
        missing: [],
      })
      returnTranscripts.mockImplementation(async (ids: string[]) => ({ returned: ids, elsewhere: [], missing: [] }))
      const onMoved = vi.fn()
      const { user, onClose } = await moveThem({ ...MANY, onMoved })
      expect(await screen.findByText('Moved 2 transcripts to Destination')).toBeInTheDocument()
      expect(screen.getByText('1 was already there.')).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Open Destination', hidden: true })).toHaveAttribute('href', '/projects/destination')
      expect(onMoved).toHaveBeenCalledTimes(1)
      expect(onClose).toHaveBeenCalledTimes(1)

      await press(user, 'Undo')
      expect(await screen.findByText('Moved 2 transcripts back')).toBeInTheDocument()
      expect(returnTranscripts.mock.calls).toEqual([[['t1'], 'destination', null], [['t3'], 'destination', 'current']])
    })

    test('an Undo says what stayed behind, and why', async () => {
      moveTranscripts.mockResolvedValueOnce({
        moved: [{ id: 't1', from_project_id: 'deleted-since' }, { id: 't2', from_project_id: null }, { id: 't3', from_project_id: null }],
        already_there: [], missing: [],
      })
      returnTranscripts
        .mockRejectedValueOnce({ code: 'PJ001', message: 'gone' })
        .mockResolvedValueOnce({ returned: [], elsewhere: ['t2'], missing: ['t3'] })
      const { user } = await moveThem()
      await screen.findByText('Moved 3 transcripts to Destination')
      await press(user, 'Undo')
      expect(await screen.findByText('Couldn’t undo the move')).toBeInTheDocument()
      expect(screen.getByText(
        '1 has been moved somewhere else since, so it stayed there. 1 couldn’t go back, because a project was deleted. 1 no longer exists.'
      )).toBeInTheDocument()
    })

    test('an Undo whose answer is lost is tried again only for what wasn’t confirmed', async () => {
      moveTranscripts.mockResolvedValueOnce({
        moved: [{ id: 't1', from_project_id: 'current' }, { id: 't3', from_project_id: 'current' }, { id: 't2', from_project_id: null }],
        already_there: [], missing: [],
      })
      returnTranscripts
        .mockResolvedValueOnce({ returned: ['t1', 't3'], elsewhere: [], missing: [] })
        .mockRejectedValueOnce(LOST)
        .mockResolvedValueOnce({ returned: ['t2'], elsewhere: [], missing: [] })
      const { user } = await moveThem()
      await screen.findByText('Moved 3 transcripts to Destination')
      await press(user, 'Undo')
      expect(await screen.findByText('Couldn’t confirm the undo')).toBeInTheDocument()
      expect(screen.getByText('2 transcripts went back. 1 transcript may still be in Destination.')).toBeInTheDocument()
      await press(user, 'Try again')
      expect(await screen.findByText('Moved 3 transcripts back')).toBeInTheDocument()
      expect(returnTranscripts.mock.calls.slice(1)).toEqual([[['t2'], 'destination', null], [['t2'], 'destination', null]])
    })

    test('a move whose answer is lost says so and can be sent again, though they turn out to be there', async () => {
      moveTranscripts
        .mockRejectedValueOnce(LOST)
        .mockResolvedValueOnce({ moved: [], already_there: ['t1', 't2', 't3'], missing: [] })
      const { user, onClose } = await moveThem()
      expect(await screen.findByRole('alert')).toHaveTextContent('it may have gone through')
      expect(onClose).not.toHaveBeenCalled()
      await user.click(screen.getByRole('button', { name: 'Move' }))
      expect(await screen.findByText('Those transcripts were already in Destination')).toBeInTheDocument()
      // Nothing says where they came from, so there is nothing to undo.
      expect(screen.queryByRole('button', { name: 'Undo', hidden: true })).not.toBeInTheDocument()
    })

    test('says in the dialog when none of them is left', async () => {
      moveTranscripts.mockResolvedValueOnce({ moved: [], already_there: [], missing: ['t1', 't2', 't3'] })
      const { onClose } = await moveThem()
      expect(await screen.findByRole('alert')).toHaveTextContent('Those transcripts no longer exist.')
      expect(onClose).not.toHaveBeenCalled()
    })

    test('says how many were gone when the rest moved, and names one that moved alone', async () => {
      moveTranscripts.mockResolvedValueOnce({ moved: [{ id: 't3', from_project_id: null }], already_there: [], missing: ['t1', 't2'] })
      await moveThem()
      expect(await screen.findByText('Moved “Gamma” to Destination')).toBeInTheDocument()
      expect(screen.getByText('2 no longer exist.')).toBeInTheDocument()
    })

    test('the offer to undo goes when the account changes', async () => {
      await moveThem()
      await screen.findByText('Moved 3 transcripts to Destination')
      act(() => closeActionToasts())
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Undo', hidden: true })).not.toBeInTheDocument())
    })
  })
})
