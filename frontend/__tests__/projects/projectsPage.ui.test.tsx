import { beforeEach, describe, expect, test, vi } from 'vitest'
import React from 'react'

vi.mock('@/lib/auth/AuthProvider', () => ({ useAuth: () => ({ userId: 'app-user-a' }) }))
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ProjectsPage from '@/app/(app)/projects/page'
import {
  makeProject,
  makeTranscript,
  projectProviderData,
  rowTestIds,
  transcriptProviderData,
} from './fixtures'

const mockUseProjectsData = vi.fn()
const mockUseTranscriptsData = vi.fn()

function mockData(projects: ReturnType<typeof makeProject>[], transcripts: ReturnType<typeof makeTranscript>[]) {
  const projectData = projectProviderData(projects)
  const transcriptData = transcriptProviderData(transcripts)
  mockUseProjectsData.mockReturnValue(projectData)
  mockUseTranscriptsData.mockReturnValue(transcriptData)
  return { projectData, transcriptData }
}

vi.mock('@/lib/projects/ProjectsProvider', () => ({
  useProjectsData: () => mockUseProjectsData(),
  useTranscriptsData: () => mockUseTranscriptsData(),
}))

/** What a project's row says after its name. */
const cells = (id: string) =>
  within(screen.getByTestId(`project-row-${id}`)).getAllByRole('cell').slice(1, -1).map((cell) => cell.textContent)

describe('ProjectsPage', () => {
  test('lists the top projects by name, and leaves unfiled transcripts to their own page', () => {
    const alpha = makeProject({ id: 'alpha', name: 'Alpha' })
    const child = makeProject({ id: 'child', name: 'Child', parent_id: 'alpha' })
    const zulu = makeProject({ id: 'zulu', name: 'Zulu' })
    const loose = makeTranscript({ id: 'loose', title: 'Loose' })
    const filed = makeTranscript({ id: 'filed', title: 'Filed', project_id: 'alpha' })
    const nested = makeTranscript({ id: 'nested', title: 'Nested', project_id: 'child' })
    mockData([zulu, child, alpha], [loose, filed, nested])

    const { container } = render(<ProjectsPage />)

    expect(rowTestIds(container)).toEqual([
      'project-row-alpha',
      'project-row-zulu',
    ])
    expect(screen.getByRole('heading', { level: 1, name: 'Projects' })).toBeInTheDocument()
    // Counting what is in its sub-projects too.
    expect(cells('alpha')).toEqual(['2', '1', 'Sep 1, 2026'])
    // One with nothing in it has no sub-projects and no date to show.
    expect(cells('zulu')).toEqual(['0', '–None', '–None'])
    expect(screen.getByText('2 projects · 1 sub-project inside them')).toBeInTheDocument()
    expect(screen.queryByText('Loose')).not.toBeInTheDocument()
  })

  describe('with several projects', () => {
    beforeEach(() => {
      const project = (id: string, parent_id: string | null = null) => makeProject({ id, name: id, parent_id })
      const transcript = (id: string, project_id: string, meeting_date: string) => makeTranscript({ id, project_id, meeting_date })
      mockData(
        [project('Archive'), project('Field 10'), project('Field 9'), project('Studio'), project('Mixes', 'Studio'), project('Drafts', 'Mixes')],
        [
          transcript('t1', 'Archive', '2026-09-20'),
          transcript('t2', 'Drafts', '2026-09-25'),
          transcript('t3', 'Studio', '2026-01-01'),
          transcript('t4', 'Field 9', '2026-09-22'),
        ]
      )
    })
    const names = (container: HTMLElement) => rowTestIds(container).map((id) => id!.replace('project-row-', ''))
    const heading = (name: string) => screen.getByRole('columnheader', { name })

    test.each([
      ['Transcripts', ['Studio', 'Archive', 'Field 9', 'Field 10'], ['Field 10', 'Archive', 'Field 9', 'Studio']],
      ['Sub-projects', ['Studio', 'Archive', 'Field 9', 'Field 10'], ['Archive', 'Field 9', 'Field 10', 'Studio']],
      // The one with no transcripts stays last.
      ['Latest date', ['Studio', 'Field 9', 'Archive', 'Field 10'], ['Archive', 'Field 9', 'Studio', 'Field 10']],
    ])('%s sorts by what is in the whole project, the most first, then the other way', async (name, down, up) => {
      const user = userEvent.setup()
      const { container } = render(<ProjectsPage />)
      expect(names(container)).toEqual(['Archive', 'Field 9', 'Field 10', 'Studio'])
      expect(heading('Project')).toHaveAttribute('aria-sort', 'ascending')

      await user.click(within(heading(name)).getByRole('button'))
      expect(names(container)).toEqual(down)
      expect(heading(name)).toHaveAttribute('aria-sort', 'descending')
      expect(heading('Project')).not.toHaveAttribute('aria-sort')

      await user.click(within(heading(name)).getByRole('button'))
      expect(names(container)).toEqual(up)
    })

    test('a search finds sub-projects too, and says where each is', async () => {
      const user = userEvent.setup()
      const { container } = render(<ProjectsPage />)
      await user.type(screen.getByRole('textbox', { name: 'Search projects' }), ' DR')

      expect(names(container)).toEqual(['Drafts'])
      expect(screen.getByTestId('project-row-Drafts')).toHaveTextContent('Studio / Mixes')
      const link = screen.getByRole('link', { name: 'Drafts', description: 'Studio / Mixes / Drafts' })
      expect(link).toHaveAttribute('href', '/projects/Drafts')
      expect(screen.getByRole('status')).toHaveTextContent('1 project found, sub-projects included')
    })

    test('a search that finds nothing says so and can be cleared', async () => {
      const user = userEvent.setup()
      const { container } = render(<ProjectsPage />)
      await user.type(screen.getByRole('textbox', { name: 'Search projects' }), 'zzz')
      expect(names(container)).toEqual([])
      expect(screen.getByText('No projects match.')).toBeInTheDocument()

      await user.click(within(screen.getByRole('table')).getByRole('button', { name: 'Clear search' }))
      expect(names(container)).toHaveLength(4)
    })
  })

  test('one being deleted stays listed, opens nothing, and offers to finish', async () => {
    mockData([makeProject({ id: 'going', name: 'Going', deleting_at: '2026-09-02T00:00:00Z' })], [])
    render(<ProjectsPage />)
    expect(screen.getByTestId('project-row-going')).toHaveTextContent('Deleting…')
    expect(screen.queryByRole('link', { name: 'Going' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'More options for Going' }))
    expect(screen.getByRole('menuitem', { name: 'Retry Delete' })).toBeInTheDocument()
  })

  test('waits for both provider datasets before showing content', async () => {
    mockData([], [])
    mockUseTranscriptsData.mockReturnValue({
      ...transcriptProviderData([]),
      transcriptsLoading: true,
    })

    render(<ProjectsPage />)

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Loading projects…'))
    expect(screen.queryByText('Room for a project')).not.toBeInTheDocument()
  })

  test.each([
    ['nothing at all', []],
    ['only unfiled transcripts', [makeTranscript()]],
  ])('with %s, invites a first project', (_what, transcripts) => {
    mockData([], transcripts)

    render(<ProjectsPage />)

    expect(screen.getByRole('heading', { level: 1, name: 'Projects' })).toBeInTheDocument()
    expect(screen.getByText('Room for a project')).toBeInTheDocument()
    // The one action is the empty state's own.
    expect(screen.getAllByRole('button', { name: /new project/i })).toHaveLength(1)
  })

  test('creates a root project and owns one shared dialog for all project rows', async () => {
    const user = userEvent.setup()
    const alpha = makeProject({ id: 'alpha', name: 'Alpha' })
    const zulu = makeProject({ id: 'zulu', name: 'Zulu' })
    const { projectData } = mockData([alpha, zulu], [])
    projectData.createProject.mockResolvedValue(makeProject({ id: 'created', name: 'Created' }))
    render(<ProjectsPage />)

    expect(screen.getAllByRole('button', { name: /More options for/i })).toHaveLength(2)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'New Project' }))
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    await user.type(screen.getByRole('textbox', { name: 'Project name' }), 'Created')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    await waitFor(() => expect(projectData.createProject).toHaveBeenCalledWith({ name: 'Created', parent_id: null }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })
})
