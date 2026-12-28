import { beforeEach, describe, expect, test, vi } from 'vitest'
import React from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ProjectPage from '@/app/(app)/projects/[projectId]/page'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { Project } from '@/contracts/db'
import { setTestAuth } from '../helpers/auth'
import {
  makeProject,
  makeTranscript,
  NOTHING_STARTING,
  projectProviderData,
  rowTestIds,
  transcriptProviderData,
} from './fixtures'

const mockFetchSpeakerSummaries = vi.fn()
const mockFetchProjectPeople = vi.fn()

vi.mock('@/lib/auth/AuthProvider', async () => (await import('@/__tests__/helpers/auth')).authProviderMock)

vi.mock('@/lib/supabase/queries', () => ({
  fetchProjectSpeakerSummaries: (...args: unknown[]) => mockFetchSpeakerSummaries(...args),
  fetchProjectPeople: (...args: unknown[]) => mockFetchProjectPeople(...args),
  fetchPersonAppearances: vi.fn().mockResolvedValue([]),
  fetchProjectBranchTranscriptCount: vi.fn().mockResolvedValue(0),
}))

const mockUseProjectsData = vi.fn()
const mockUseTranscriptsData = vi.fn()
const mockReplace = vi.fn()
const mockProjectId = { current: 'current' }
const mockNotFound = vi.fn(() => {
  throw new Error('NEXT_NOT_FOUND')
})

vi.mock('@/lib/projects/ProjectsProvider', () => ({
  useProjectsData: () => mockUseProjectsData(),
  useTranscriptsData: () => mockUseTranscriptsData(),
  useTranscriptStarts: () => NOTHING_STARTING,
}))

vi.mock('next/navigation', async () => ({
  useParams: () => ({ projectId: mockProjectId.current }),
  useRouter: () => ({ replace: mockReplace }),
  notFound: () => mockNotFound(),
  // The people dialog lives in the address, as the router would report it.
  useSearchParams: (await import('../helpers/locationSearchParams')).useLocationSearchParams,
}))

const makeCurrent = (overrides: Partial<Project> = {}) =>
  makeProject({ id: 'current', name: 'Current', ...overrides })

function mockData(projects: Project[], transcripts: ReturnType<typeof makeTranscript>[]) {
  const projectData = projectProviderData(projects)
  const transcriptData = transcriptProviderData(transcripts)
  mockUseProjectsData.mockReturnValue(projectData)
  mockUseTranscriptsData.mockReturnValue(transcriptData)
  return { projectData, transcriptData }
}

describe('ProjectPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mockProjectId.current = 'current'
    setTestAuth({ userId: 'app-user-a', ready: true })
    // Left pending by default: these tests assert synchronously, and a summary
    // resolving after the test body would settle state outside act(). Tests that
    // care about speakers resolve it themselves.
    mockFetchSpeakerSummaries.mockReturnValue(new Promise(() => {}))
    window.history.replaceState(null, '', '/projects/current')
    sessionStorage.clear()
  })

  describe('speakers', () => {
    test('asks for the whole branch, as the people dialog lists it', async () => {
      mockData([makeCurrent(), makeProject({ id: 'child', parent_id: 'current' })], [])

      render(<ProjectPage />)

      await waitFor(() => expect(mockFetchSpeakerSummaries).toHaveBeenCalledTimes(1))
      expect(mockFetchSpeakerSummaries).toHaveBeenCalledWith(['current'], {
        includeDescendants: true,
      })
    })

    test('asks again when a transcript in a sub-project changes', async () => {
      mockFetchSpeakerSummaries.mockResolvedValue(new Map())
      const child = makeProject({ id: 'child', parent_id: 'current' })
      const nested = makeTranscript({ id: 'nested', project_id: 'child', updated_at: '2026-09-01T00:00:00Z' })
      mockData([makeCurrent(), child], [nested])
      const { rerender } = render(<ProjectPage />)
      await waitFor(() => expect(mockFetchSpeakerSummaries).toHaveBeenCalledTimes(1))

      mockData([makeCurrent(), child], [{ ...nested, updated_at: '2026-09-02T00:00:00Z' }])
      rerender(<ProjectPage />)

      await waitFor(() => expect(mockFetchSpeakerSummaries).toHaveBeenCalledTimes(2))
    })

    test('does not ask until the project has resolved', async () => {
      // Provider still loading: the route id is not yet known to be a real,
      // active project, and may not even be a uuid.
      mockUseProjectsData.mockReturnValue({
        ...projectProviderData([]),
        projectsLoading: true,
      })
      mockUseTranscriptsData.mockReturnValue({
        ...transcriptProviderData([]),
        transcriptsLoading: true,
      })

      render(<ProjectPage />)

      await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Loading project…'))
      expect(mockFetchSpeakerSummaries).not.toHaveBeenCalled()
    })

    test('does not ask for a project that is being deleted', async () => {
      mockData([makeCurrent({ deleting_at: '2026-09-15T00:00:00Z' })], [])

      render(<ProjectPage />)

      await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument())
      expect(mockFetchSpeakerSummaries).not.toHaveBeenCalled()
    })

    test('shows the speaker group beside the counts', async () => {
      mockFetchSpeakerSummaries.mockResolvedValue(
        new Map([
          [
            'current',
            {
              project_id: 'current',
              speaker_count: 5,
              preview: [
                { kind: 'person', id: 's1', name: 'Kate', color: '#4F638C', organisationName: null },
                { kind: 'person', id: 's2', name: 'John', color: '#4F638C', organisationName: null },
                { kind: 'person', id: 's3', name: 'Sarah', color: '#4F638C', organisationName: null },
                { kind: 'person', id: 's4', name: 'Mark', color: '#4F638C', organisationName: null },
              ],
            },
          ],
        ])
      )
      mockData([makeCurrent()], [])

      render(<ProjectPage />)

      // Five speakers do not fit five circles, so the last slot is the badge.
      expect(
        await screen.findByRole('img', { name: '5 speakers: Kate, John, Sarah and 2 more' })
      ).toBeInTheDocument()
      expect(screen.getByText('+2')).toBeInTheDocument()
    })

    describe('people dialog', () => {
      const summary = (count: number) => new Map([[
        'current',
        {
          project_id: 'current',
          speaker_count: count,
          preview: [{ kind: 'person', id: 's1', name: 'Kate', color: '#4F638C', organisationName: null }],
        },
      ]])
      const people = (names: string[]) => ({
        people: names.map((name, index) => ({
          id: `p${index}`, name, preferred_color: '#4F638C', organisation_name: null, hidden: false,
          transcript_count: 1, talk_ms: 60_000, last_seen_at: '2026-10-01T00:00:00Z',
        })),
        voices: [],
      })

      test('the speaker faces open it', async () => {
        const user = userEvent.setup()
        mockFetchSpeakerSummaries.mockResolvedValue(summary(2))
        mockFetchProjectPeople.mockResolvedValue(people(['Kate', 'John']))
        mockData([makeCurrent()], [])
        render(<ProjectPage />, { wrapper: TooltipProvider })

        const button = await screen.findByRole('button', { name: 'Speakers in Current: 2 speakers' })
        expect(button).toHaveAttribute('aria-haspopup', 'dialog')
        expect(mockFetchProjectPeople).not.toHaveBeenCalled()

        await user.click(button)

        expect(await screen.findByRole('dialog', { name: 'People in Current' })).toBeInTheDocument()
        expect(await screen.findByTestId('person-row-p1')).toBeInTheDocument()
        expect(mockFetchProjectPeople).toHaveBeenCalledWith('current')
        expect(button).toHaveAttribute('aria-expanded', 'true')
        // Held in the address, so Back closes it and coming back reopens it.
        expect(window.location.search).toBe('?people')
      })

      test('an address with the dialog in it opens the page with it open', async () => {
        mockFetchSpeakerSummaries.mockResolvedValue(summary(2))
        mockFetchProjectPeople.mockResolvedValue(people(['Kate', 'John']))
        window.history.replaceState(null, '', '/projects/current?people')
        mockData([makeCurrent()], [])
        render(<ProjectPage />, { wrapper: TooltipProvider })

        expect(await screen.findByRole('dialog', { name: 'People in Current' })).toBeInTheDocument()
        expect(await screen.findByTestId('person-row-p1')).toBeInTheDocument()
      })

      test('the faces are no button while there is nobody to show', async () => {
        mockFetchSpeakerSummaries.mockResolvedValue(new Map([['current', { project_id: 'current', speaker_count: 0, preview: [] }]]))
        mockData([makeCurrent()], [])
        render(<ProjectPage />, { wrapper: TooltipProvider })

        expect(await screen.findByText('No speakers yet!')).toBeInTheDocument()
        expect(screen.queryByRole('button', { name: /^Speakers in/ })).not.toBeInTheDocument()
      })

      test('a fresher count from the dialog makes the header read again, once', async () => {
        const user = userEvent.setup()
        mockFetchSpeakerSummaries.mockResolvedValue(summary(2))
        mockFetchProjectPeople.mockResolvedValue(people(['Kate', 'John', 'Sarah']))
        mockData([makeCurrent()], [])
        render(<ProjectPage />, { wrapper: TooltipProvider })

        await user.click(await screen.findByRole('button', { name: 'Speakers in Current: 2 speakers' }))
        await screen.findByTestId('person-row-p2')

        await waitFor(() => expect(mockFetchSpeakerSummaries).toHaveBeenCalledTimes(2))
        // The header still says 2: no second reload, no loop.
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
        expect(mockFetchSpeakerSummaries).toHaveBeenCalledTimes(2)
      })

      test('a matching count leaves the header alone', async () => {
        const user = userEvent.setup()
        mockFetchSpeakerSummaries.mockResolvedValue(summary(2))
        mockFetchProjectPeople.mockResolvedValue(people(['Kate', 'John']))
        mockData([makeCurrent()], [])
        render(<ProjectPage />, { wrapper: TooltipProvider })

        await user.click(await screen.findByRole('button', { name: 'Speakers in Current: 2 speakers' }))
        await screen.findByTestId('person-row-p1')

        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
        expect(mockFetchSpeakerSummaries).toHaveBeenCalledTimes(1)
      })
    })
  })

  test('renders child projects before direct transcripts in their defined order', () => {
    const alpha = makeProject({ id: 'alpha', name: 'Alpha', parent_id: 'current' })
    const zulu = makeProject({ id: 'zulu', name: 'Zulu', parent_id: 'current' })
    const older = makeTranscript({
      id: 'older',
      project_id: 'current',
      created_at: '2026-09-01T10:00:00Z',
      updated_at: '2026-09-02T10:00:00Z',
    })
    const newer = makeTranscript({
      id: 'newer',
      project_id: 'current',
      created_at: '2026-09-01T11:00:00Z',
    })
    mockData([zulu, makeCurrent(), alpha], [older, newer])

    const { container } = render(<ProjectPage />)

    expect(rowTestIds(container)).toEqual([
      'project-row-alpha',
      'project-row-zulu',
      'transcript-row-newer',
      'transcript-row-older',
    ])
  })

  test('says in the header how many transcripts are here, and how many with the sub-projects', () => {
    const child = makeProject({ id: 'child', name: 'Child', parent_id: 'current' })
    mockData(
      [makeCurrent(), child],
      [
        makeTranscript({ id: 'direct', project_id: 'current' }),
        makeTranscript({ id: 'nested', project_id: 'child' }),
        makeTranscript({ id: 'nested-2', project_id: 'child' }),
      ]
    )

    render(<ProjectPage />)

    expect(screen.getByRole('heading', { level: 1, name: 'Current' })).toBeInTheDocument()
    expect(screen.getByText('1 here · 3 including sub-projects')).toBeInTheDocument()
    // The sub-project's row counts its own.
    expect(within(screen.getByTestId('project-row-child')).getAllByRole('cell')[1]).toHaveTextContent('2')
  })

  test('counts the transcripts once, beside their heading, and says how many a search leaves', async () => {
    const user = userEvent.setup()
    mockData([makeCurrent()], ['Kickoff', 'Review', 'Second kickoff'].map((title) =>
      makeTranscript({ id: title, title, project_id: 'current' })))
    render(<ProjectPage />)

    const section = screen.getByRole('region', { name: 'Transcripts' })
    expect(within(section).getAllByText(/^3/)).toHaveLength(1)
    expect(within(section).getByRole('status')).toHaveTextContent(/^3 transcripts$/)
    // They are all in this project.
    expect(within(section).queryByRole('columnheader', { name: 'Project' })).not.toBeInTheDocument()

    await user.type(within(section).getByRole('textbox', { name: 'Search transcripts' }), 'kickoff')
    expect(within(section).getByRole('status')).toHaveTextContent(/^2 of 3 transcripts$/)
  })

  test('closes the sub-projects, and remembers that for this project and this account only', async () => {
    const user = userEvent.setup()
    // Ids as the database gives them: anything else is not kept.
    const [here, elsewhere] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']
    const projects = [here, elsewhere].flatMap((id) => [
      makeProject({ id, name: id }), makeProject({ id: `in-${id}`, name: 'Child', parent_id: id }),
    ])
    mockData(projects, [])
    const toggle = () => within(screen.getByRole('heading', { level: 2, name: 'Sub-projects' })).getByRole('button')
    const open = (id: string) => { mockProjectId.current = id; return render(<ProjectPage />) }

    let page = open(here)
    expect(toggle()).toHaveAttribute('aria-expanded', 'true')
    await user.click(toggle())
    expect(toggle()).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByTestId(`project-row-in-${here}`)).not.toBeInTheDocument()
    page.unmount()

    page = open(elsewhere)
    expect(toggle()).toHaveAttribute('aria-expanded', 'true')
    page.unmount()

    page = open(here)
    expect(toggle()).toHaveAttribute('aria-expanded', 'false')
    page.unmount()

    setTestAuth({ userId: 'app-user-b', ready: true })
    page = open(here)
    expect(toggle()).toHaveAttribute('aria-expanded', 'true')
    page.unmount()

    setTestAuth({ userId: 'app-user-a', ready: true })
    open(here)
    await user.click(toggle())
    expect(screen.getByTestId(`project-row-in-${here}`)).toBeInTheDocument()
  })

  test('renders row-height skeletons while either dataset loads', async () => {
    mockData([], [])
    mockUseProjectsData.mockReturnValue({
      ...projectProviderData([]),
      projectsLoading: true,
    })

    render(<ProjectPage />)

    const skeleton = screen.getByRole('status')
    await waitFor(() => expect(skeleton).toHaveTextContent('Loading project…'))
    expect(within(skeleton).getAllByTestId('skeleton-row')).toHaveLength(5)
    expect(mockNotFound).not.toHaveBeenCalled()
  })

  test('renders a retryable load error and never falls through to not-found', async () => {
    const data = {
      ...projectProviderData([]),
      projectError: new Error('offline'),
    }
    mockUseProjectsData.mockReturnValue(data)
    const transcriptData = transcriptProviderData([])
    mockUseTranscriptsData.mockReturnValue(transcriptData)

    render(<ProjectPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

    await waitFor(() => {
      expect(data.refetchProjects).toHaveBeenCalled()
      expect(transcriptData.refetchTranscripts).toHaveBeenCalled()
    })
    expect(mockNotFound).not.toHaveBeenCalled()
  })

  test('calls notFound only after a clean load confirms the id is absent', () => {
    mockData([], [])

    expect(() => render(<ProjectPage />)).toThrow('NEXT_NOT_FOUND')
    expect(mockNotFound).toHaveBeenCalled()
  })

  test('renders the deleting state instead of project contents', () => {
    mockData([makeCurrent({ deleting_at: '2026-09-14T12:00:00Z' })], [])

    render(<ProjectPage />)

    expect(screen.getByText('This project is being deleted')).toBeInTheDocument()
    expect(screen.queryByText('Room for transcripts')).not.toBeInTheDocument()
  })

  test('renders the empty-project state when there are no children or direct transcripts', () => {
    mockData([makeCurrent()], [])

    render(<ProjectPage />)

    expect(screen.getByText('Room for transcripts')).toBeInTheDocument()
    // Offered once, not in the header as well.
    expect(screen.getAllByRole('button', { name: /^Add transcripts$/i })).toHaveLength(1)
  })

  test('gives the keyboard back to Add Transcripts after Cancel, though a click in Safari doesn’t focus it', async () => {
    mockData([makeCurrent(), makeProject({ id: 'child', name: 'Child', parent_id: 'current' })], [])
    render(<ProjectPage />)
    // A click that leaves the focus where it was, as Safari's does.
    fireEvent.click(screen.getByRole('button', { name: 'Add Transcripts' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add Transcripts' })).toHaveFocus())
  })

  test('moves the keyboard to the header’s Add Transcripts once the first ones are added', async () => {
    const user = userEvent.setup()
    const note = makeTranscript({ id: 'note', title: 'Loose note' })
    const { transcriptData } = mockData([makeCurrent()], [note])
    const view = render(<ProjectPage />)
    transcriptData.moveTranscripts.mockImplementation(async () => {
      mockData([makeCurrent()], [{ ...note, project_id: 'current' }])
      view.rerender(<ProjectPage />)
      return { moved: [{ id: 'note', from_project_id: null }], already_there: [], missing: [] }
    })

    await user.click(screen.getByRole('button', { name: 'Add transcripts' }))
    await user.click(screen.getByRole('checkbox', { name: /Loose note/ }))
    await user.click(screen.getByRole('button', { name: 'Add' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add Transcripts' })).toHaveFocus())
  })

  test('creates a nested project and exposes add, project, and transcript actions', async () => {
    const user = userEvent.setup()
    const child = makeProject({ id: 'child', name: 'Child', parent_id: 'current' })
    const transcript = makeTranscript({ id: 'note', title: 'Project note', project_id: 'current' })
    const { projectData } = mockData([makeCurrent(), child], [transcript])
    projectData.createProject.mockResolvedValue(makeProject({ id: 'created', name: 'Nested', parent_id: 'current' }))
    render(<ProjectPage />)

    expect(screen.getByRole('button', { name: 'Add Transcripts' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'More options for Current' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'More options for Child' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'More options for Project note' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'New Project' }))
    await user.type(screen.getByRole('textbox', { name: 'Project name' }), 'Nested')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    await waitFor(() => expect(projectData.createProject).toHaveBeenCalledWith({ name: 'Nested', parent_id: 'current' }))
  })

  test('offers Retry Delete without project capture controls for a deleting branch', () => {
    mockData([makeCurrent({ deleting_at: '2026-09-14T12:00:00Z' })], [])

    render(<ProjectPage />)

    expect(screen.getByRole('button', { name: 'Retry Delete' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'New Project' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add Transcripts' })).not.toBeInTheDocument()
  })

  test('keeps the delete dialog, still deleting, when the project is marked partway through', async () => {
    const user = userEvent.setup()
    const { projectData } = mockData([makeCurrent()], [])
    projectData.deleteProject.mockReturnValue(new Promise(() => {}))
    const view = render(<ProjectPage />)
    await user.click(screen.getByRole('button', { name: 'More options for Current' }))
    await user.click(await screen.findByRole('menuitem', { name: /Delete/ }))
    const dialog = await screen.findByRole('alertdialog')
    await user.click(await screen.findByRole('button', { name: 'Delete Project' }))
    expect(screen.getByRole('button', { name: 'Deleting…' })).toBeDisabled()

    mockData([makeCurrent({ deleting_at: '2026-09-14T12:00:00Z' })], [])
    view.rerender(<ProjectPage />)

    expect(screen.getByText('This project is being deleted')).toBeInTheDocument()
    expect(screen.getByRole('alertdialog')).toBe(dialog)
    expect(screen.getByRole('button', { name: 'Deleting…' })).toBeDisabled()
    expect(projectData.deleteProject).toHaveBeenCalledTimes(1)
  })

  test('navigates to the nearest surviving ancestor when the project vanishes', async () => {
    const root = makeProject({ id: 'root', name: 'Root' })
    const parent = makeProject({ id: 'parent', name: 'Parent', parent_id: 'root' })
    let data = projectProviderData([root, parent, makeCurrent({ parent_id: 'parent' })])
    mockUseProjectsData.mockImplementation(() => data)
    mockUseTranscriptsData.mockReturnValue(transcriptProviderData([]))
    const view = render(<ProjectPage />)

    await screen.findByRole('heading', { name: 'Current' })
    await act(async () => {})
    data = projectProviderData([root, parent])
    view.rerender(<ProjectPage />)

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith('/projects/parent')
    })
    expect(mockNotFound).not.toHaveBeenCalled()
  })

  test('falls back to the Projects root when no ancestor survives', async () => {
    let data = projectProviderData([makeCurrent()])
    mockUseProjectsData.mockImplementation(() => data)
    mockUseTranscriptsData.mockReturnValue(transcriptProviderData([]))
    const view = render(<ProjectPage />)

    await screen.findByRole('heading', { name: 'Current' })
    await act(async () => {})
    data = projectProviderData([])
    view.rerender(<ProjectPage />)

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith('/projects')
    })
    expect(mockNotFound).not.toHaveBeenCalled()
  })
})
