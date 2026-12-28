import { beforeEach, describe, expect, test, vi } from 'vitest'
import React from 'react'
import { publishUndoControls, type UndoControls } from '@/lib/editor/undoControls'
import { act } from '@testing-library/react'
import { render, screen, waitFor } from '@testing-library/react'
import userEventLib from '@testing-library/user-event'
import ContextualHeader from '../components/ContextualHeader'
import { TooltipProvider } from '../components/ui/tooltip'
import { buildProjectTree } from '@/core/projects/tree'
import {
  makeProject,
  makeTranscript,
  projectProviderData,
  transcriptProviderData,
} from './projects/fixtures'
import { setTestAuth } from '@/__tests__/helpers/auth'

const usePathnameMock = vi.fn()
const openCaptureModalMock = vi.fn()
const useProjectsDataMock = vi.fn()
const useTranscriptsDataMock = vi.fn()

vi.mock('next/navigation', () => ({
  usePathname: () => usePathnameMock(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}))

vi.mock('../lib/ModalContext', () => ({
  useModal: () => ({
    openCaptureModal: openCaptureModalMock,
  }),
}))

vi.mock('@/lib/auth/AuthProvider', async () => (await import('@/__tests__/helpers/auth')).authProviderMock)

vi.mock('@/lib/projects/ProjectsProvider', () => ({
  useProjectsData: () => useProjectsDataMock(),
  useTranscriptsData: () => useTranscriptsDataMock(),
}))

/** An open editor's undo controls: nothing to undo or redo unless a test says so. */
const controls = (overrides: Partial<UndoControls> = {}): UndoControls => ({
  canUndo: false, canRedo: false, version: 0, undo: vi.fn(), redo: vi.fn(), undoNames: () => [], undoMany: vi.fn(),
  reconnecting: false, ...overrides,
})

describe('ContextualHeader', () => {
  const renderHeader = () =>
    render(
      <TooltipProvider delayDuration={0}>
        <ContextualHeader />
      </TooltipProvider>
    )

  beforeEach(() => {
    vi.clearAllMocks()
    publishUndoControls(null)
    usePathnameMock.mockReturnValue('/editor/p1')
    setTestAuth({ userId: 'u1', ready: true })
    useProjectsDataMock.mockReturnValue(projectProviderData([]))
    useTranscriptsDataMock.mockReturnValue(transcriptProviderData([]))
  })

  test('undo and redo precede Export, reflect labels and invoke the active editor', async () => {
    const user = userEventLib.setup(); const undo = vi.fn(); const redo = vi.fn()
    publishUndoControls(controls({ canUndo: true, canRedo: false, undoLabel: 'typing', undo, redo, reconnecting: false }))
    renderHeader()
    const back = screen.getByRole('button', { name: /^Undo typing/ })
    const forward = screen.getByRole('button', { name: /^Redo/ })
    expect(forward).toBeDisabled()
    expect(back.compareDocumentPosition(screen.getByRole('button', { name: 'Export' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await user.click(back); expect(undo).toHaveBeenCalledTimes(1)
    act(() => publishUndoControls(controls({ canUndo: false, canRedo: true, redoLabel: 'split', undo, redo, reconnecting: false })))
    await user.click(screen.getByRole('button', { name: /^Redo split/ })); expect(redo).toHaveBeenCalledTimes(1)
    act(() => publishUndoControls(null))
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Undo list' })).toBeDisabled()
    expect(screen.queryByRole('status')).toBeNull()
  })

  test.each([['MacIntel', '⌘F'], ['Win32', 'Ctrl+F']])('names the find shortcut for %s', (platform, shortcut) => {
    const platformSpy = vi.spyOn(window.navigator, 'platform', 'get').mockReturnValue(platform)
    renderHeader()
    expect(screen.getByRole('button', { name: 'Open find and replace' })).toHaveTextContent(shortcut)
    platformSpy.mockRestore()
  })

  test('the undo list names the steps newest first and undoes up to the one chosen', async () => {
    const user = userEventLib.setup(); const undoMany = vi.fn()
    publishUndoControls(controls({ canUndo: true, undoLabel: 'title', undoNames: () => ['Title', 'Split', 'Typing "sno"'], undoMany }))
    renderHeader()
    await user.click(screen.getByRole('button', { name: 'Undo list' }))
    const items = screen.getAllByRole('menuitem')
    expect(items.map((item) => item.textContent)).toEqual(['Title', 'Split', 'Typing "sno"'])
    await user.hover(items[1])
    expect(screen.getByText('Undo 2 Actions')).toBeInTheDocument()
    await user.click(items[1])
    expect(undoMany).toHaveBeenCalledWith(2)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  test('the undo list closes when the history changes while it is open, so a row never undoes another step', async () => {
    const user = userEventLib.setup(); const undoMany = vi.fn()
    publishUndoControls(controls({ canUndo: true, version: 1, undoNames: () => ['Replace All', 'Split', 'Typing'], undoMany }))
    renderHeader()
    await user.click(screen.getByRole('button', { name: 'Undo list' }))
    expect(screen.getAllByRole('menuitem')).toHaveLength(3)
    // Cmd+Z, a replace or a save lands while the list is open.
    act(() => publishUndoControls(controls({ canUndo: true, version: 2, undoNames: () => ['Split', 'Typing'], undoMany })))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(undoMany).not.toHaveBeenCalled()
  })

  test('the undo list stays closed after undoing everything from it, when Redo makes undo available again', async () => {
    const user = userEventLib.setup()
    publishUndoControls(controls({ canUndo: true, version: 1, undoNames: () => ['Split', 'Typing'] }))
    renderHeader()
    await user.click(screen.getByRole('button', { name: 'Undo list' }))
    // Choosing the oldest row undoes everything: undo is unavailable at once.
    act(() => publishUndoControls(controls({ canUndo: false, canRedo: true, version: 3 })))
    // Redo.
    act(() => publishUndoControls(controls({ canUndo: true, canRedo: true, version: 4, undoNames: () => ['Typing'] })))
    expect(screen.queryByRole('menu')).toBeNull()
  })

  test('the undo list stays closed once reconnecting has closed it, though the history has not changed', async () => {
    const user = userEventLib.setup(); const undoMany = vi.fn()
    publishUndoControls(controls({ canUndo: true, version: 1, undoNames: () => ['Typing'], undoMany }))
    renderHeader()
    await user.click(screen.getByRole('button', { name: 'Undo list' }))
    expect(screen.getByRole('menu')).toBeInTheDocument()
    // A write goes unanswered: undo pauses, the list closes.
    act(() => publishUndoControls(controls({ canUndo: false, version: 1, reconnecting: true, undoNames: () => ['Typing'], undoMany })))
    expect(screen.queryByRole('menu')).toBeNull()
    // The answer comes: undo is back, at the same version.
    act(() => publishUndoControls(controls({ canUndo: true, version: 1, undoNames: () => ['Typing'], undoMany })))
    expect(screen.queryByRole('menu')).toBeNull()
    await user.keyboard('{Enter}')
    expect(undoMany).not.toHaveBeenCalled()
  })

  test('says Reconnecting while an edit waits for the connection, with undo and redo paused', () => {
    publishUndoControls(controls({ canUndo: false, canRedo: false, undoLabel: 'typing', undo: vi.fn(), redo: vi.fn(), reconnecting: true }))
    renderHeader()
    const pill = screen.getByRole('status')
    expect(pill).toHaveTextContent('Reconnecting…')
    const back = screen.getByRole('button', { name: /^Undo typing/ })
    expect(back).toBeDisabled()
    // Left of the undo buttons.
    expect(pill.compareDocumentPosition(back) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    act(() => publishUndoControls(controls({ canUndo: true, canRedo: false, undoLabel: 'typing', undo: vi.fn(), redo: vi.fn(), reconnecting: false })))
    expect(screen.queryByRole('status')).toBeNull()
  })

  test('dispatches editor-scroll-to-top when the transcript breadcrumb is activated', async () => {
    const user = userEventLib.setup()
    const dispatchSpy = vi.spyOn(window, 'dispatchEvent')
    useTranscriptsDataMock.mockReturnValue({
      ...transcriptProviderData([]),
      transcriptsLoading: true,
    })

    renderHeader()

    const button = await waitFor(() =>
      screen.getByRole('button', { name: 'Transcript, scroll to top' })
    )

    await user.click(button)

    expect(dispatchSpy).toHaveBeenCalledWith(expect.objectContaining({
      type: 'editor-scroll-to-top',
    }))
    expect(button).toHaveTextContent('Transcript')
    expect(screen.getByRole('navigation', { name: 'Editor breadcrumbs' })).toBeInTheDocument()
    expect(screen.queryByText('Library')).not.toBeInTheDocument()
  })

  test('renders a filed transcript through its nested project hierarchy', async () => {
    const root = makeProject({ id: 'root', name: 'Root' })
    const child = makeProject({ id: 'child', name: 'Child', parent_id: root.id })
    useProjectsDataMock.mockReturnValue(projectProviderData([root, child]))
    useTranscriptsDataMock.mockReturnValue(transcriptProviderData([
      makeTranscript({ id: 'p1', title: 'Planning call', project_id: child.id }),
    ]))

    renderHeader()

    expect(await screen.findByRole('navigation', { name: 'Editor breadcrumbs' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Projects' })).toHaveAttribute('href', '/projects')
    expect(screen.getByRole('link', { name: 'Root' })).toHaveAttribute('href', '/projects/root')
    expect(screen.getByRole('link', { name: 'Child' })).toHaveAttribute('href', '/projects/child')
    expect(screen.getByRole('button', { name: 'Planning call, scroll to top' }))
      .toHaveTextContent('Planning call')
  })

  test('links an unfiled transcript to the Unfiled page', async () => {
    useTranscriptsDataMock.mockReturnValue(
      transcriptProviderData([makeTranscript({ id: 'p1', title: 'Loose note' })])
    )

    renderHeader()

    expect(await screen.findByRole('link', { name: 'Unfiled' })).toHaveAttribute(
      'href',
      '/unfiled'
    )
    expect(screen.getByRole('button', { name: 'Loose note, scroll to top' }))
      .toHaveTextContent('Loose note')
  })

  test('uses the transcript fallback label for an untitled provider row', async () => {
    useTranscriptsDataMock.mockReturnValue(
      transcriptProviderData([makeTranscript({ id: 'p1', title: null })])
    )

    renderHeader()

    expect(await screen.findByRole('button', { name: 'Transcript, scroll to top' }))
      .toHaveTextContent('Transcript')
  })

  test('does not misclassify a transcript whose project is missing as Unfiled', async () => {
    useTranscriptsDataMock.mockReturnValue(transcriptProviderData([
      makeTranscript({ id: 'p1', title: 'Dangling note', project_id: 'missing-project' }),
    ]))

    renderHeader()

    expect(await screen.findByRole('button', { name: 'Dangling note, scroll to top' }))
      .toHaveTextContent('Dangling note')
    expect(screen.queryByRole('link', { name: 'Unfiled' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Projects' })).toBeInTheDocument()
  })

  test('keeps a deleting project in the truthful editor breadcrumb path', async () => {
    const deleting = makeProject({
      id: 'deleting',
      name: 'Deleting project',
      deleting_at: '2026-09-15T00:00:00Z',
    })
    useProjectsDataMock.mockReturnValue(projectProviderData([deleting]))
    useTranscriptsDataMock.mockReturnValue(transcriptProviderData([
      makeTranscript({ id: 'p1', project_id: deleting.id }),
    ]))

    renderHeader()

    expect(await screen.findByRole('link', { name: 'Deleting project' })).toHaveAttribute(
      'href',
      '/projects/deleting'
    )
  })

  test('updates the editor trail when provider project data changes', async () => {
    const projectA = makeProject({ id: 'project-a', name: 'Project A' })
    const projectB = makeProject({ id: 'project-b', name: 'Project B' })
    let projectData = projectProviderData([projectA, projectB])
    let transcriptData = transcriptProviderData([
      makeTranscript({ id: 'p1', title: 'Call', project_id: projectA.id }),
    ])
    useProjectsDataMock.mockImplementation(() => projectData)
    useTranscriptsDataMock.mockImplementation(() => transcriptData)
    const view = renderHeader()

    expect(await screen.findByRole('link', { name: 'Project A' })).toBeInTheDocument()

    projectData = projectProviderData([projectA, { ...projectB, name: 'Renamed B' }])
    transcriptData = transcriptProviderData([
      makeTranscript({ id: 'p1', title: 'Renamed call', project_id: projectB.id }),
    ])
    view.rerender(
      <TooltipProvider delayDuration={0}>
        <ContextualHeader />
      </TooltipProvider>
    )

    expect(screen.getByRole('link', { name: 'Renamed B' })).toHaveAttribute(
      'href',
      '/projects/project-b'
    )
    expect(screen.queryByRole('link', { name: 'Project A' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Renamed call, scroll to top' }))
      .toHaveTextContent('Renamed call')
  })

  test('hides Capture while the viewed project is marked for deletion', async () => {
    usePathnameMock.mockReturnValue('/projects/deleting')
    useProjectsDataMock.mockReturnValue({
      tree: buildProjectTree([
        makeProject({ id: 'deleting', deleting_at: '2026-09-15T00:00:00Z' }),
      ]),
      projectsLoading: false,
    })

    renderHeader()
    await waitFor(() => expect(screen.getByText('Project A')).toBeInTheDocument())
    expect(screen.queryByRole('button', { name: 'Open capture modal' })).not.toBeInTheDocument()
  })

  test.each([
    ['project data is loading', true],
    ['the viewed project is absent', false],
  ])('hides Capture while %s', async (_description, projectsLoading) => {
    usePathnameMock.mockReturnValue('/projects/missing')
    useProjectsDataMock.mockReturnValue({ tree: buildProjectTree([]), projectsLoading })

    renderHeader()
    await screen.findByRole('button', { name: 'Search' })
    expect(screen.queryByRole('button', { name: 'Open capture modal' })).not.toBeInTheDocument()
  })

  test.each(['/people', '/people/11111111-1111-4111-8111-111111111111'])('titles %s as People', async (pathname) => {
    usePathnameMock.mockReturnValue(pathname)

    renderHeader()
    expect(await screen.findByRole('link', { name: 'People' })).toHaveAttribute('href', '/people')
    expect(screen.queryByText('Library')).not.toBeInTheDocument()
  })

  test('titles /transcripts as All Transcripts, a page of its own', async () => {
    usePathnameMock.mockReturnValue('/transcripts')

    renderHeader()
    expect(await screen.findByText('All Transcripts')).toBeInTheDocument()
    expect(screen.queryByText('Library')).not.toBeInTheDocument()
  })

  test('titles /unfiled as a step below Projects, where a capture belongs to no project', async () => {
    const user = userEventLib.setup()
    usePathnameMock.mockReturnValue('/unfiled')

    renderHeader()
    const trail = await screen.findByRole('navigation', { name: 'Breadcrumb' })
    expect(trail).toHaveTextContent('Projects/Unfiled')
    expect(screen.getByRole('link', { name: 'Projects' })).toHaveAttribute('href', '/projects')
    expect(screen.getByText('Unfiled')).toHaveAttribute('aria-current', 'page')
    await user.click(screen.getByRole('button', { name: 'Open capture modal' }))
    expect(openCaptureModalMock).toHaveBeenCalledWith(undefined)
  })

  test('renders only the placeholder while identity is unresolved', () => {
    usePathnameMock.mockReturnValue('/')
    setTestAuth({ userId: null, ready: false })

    renderHeader()

    expect(screen.queryByText('olivetti')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Open capture modal' })).not.toBeInTheDocument()
  })

  test('renders authenticated chrome from a cached user id before verification', () => {
    usePathnameMock.mockReturnValue('/')
    setTestAuth({ userId: 'u1', ready: false })

    renderHeader()

    expect(screen.queryByText('olivetti')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open capture modal' })).toBeInTheDocument()
  })

  test('renders the logo once identity settles as signed out', () => {
    usePathnameMock.mockReturnValue('/')
    setTestAuth({ userId: null, ready: true })

    renderHeader()

    expect(screen.getByText('olivetti')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Open capture modal' })).not.toBeInTheDocument()
  })

  test('renders project breadcrumbs instead of the Library title', async () => {
    usePathnameMock.mockReturnValue('/projects/child')
    useProjectsDataMock.mockReturnValue({
      tree: buildProjectTree([
        makeProject({ id: 'root', name: 'Root' }),
        makeProject({ id: 'child', name: 'Child', parent_id: 'root' }),
      ]),
      projectsLoading: false,
    })

    renderHeader()

    expect(await screen.findByRole('link', { name: 'Child' })).toHaveAttribute(
      'aria-current',
      'page'
    )
    expect(screen.getByRole('link', { name: 'Projects' })).toHaveAttribute('href', '/projects')
    expect(screen.getByRole('navigation', { name: 'Project breadcrumbs' })).toBeInTheDocument()
    expect(screen.queryByText('Library')).not.toBeInTheDocument()
  })

  test('opens Capture with the current project id on a project detail route', async () => {
    const user = userEventLib.setup()
    usePathnameMock.mockReturnValue('/projects/child')
    useProjectsDataMock.mockReturnValue({
      tree: buildProjectTree([makeProject({ id: 'child', name: 'Child' })]),
      projectsLoading: false,
    })

    renderHeader()
    await user.click(await screen.findByRole('button', { name: 'Open capture modal' }))

    expect(openCaptureModalMock).toHaveBeenCalledWith({ projectId: 'child' })
  })

  test('opens Capture without project intent outside a project detail route', async () => {
    const user = userEventLib.setup()
    usePathnameMock.mockReturnValue('/')

    renderHeader()
    await user.click(await screen.findByRole('button', { name: 'Open capture modal' }))

    expect(openCaptureModalMock).toHaveBeenCalledWith(undefined)
  })
})
