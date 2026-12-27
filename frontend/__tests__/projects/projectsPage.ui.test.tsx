import { describe, expect, test, vi } from 'vitest'
import React from 'react'

vi.mock('@/lib/auth/AuthProvider', () => ({ useAuth: () => ({ userId: 'app-user-a' }) }))
import { render, screen, waitFor } from '@testing-library/react'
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
    expect(screen.getByRole('heading', { level: 1, name: 'Projects' })).not.toHaveClass(
      'sr-only'
    )
    // Counting what is in its sub-projects too.
    expect(screen.getByText('2 transcripts · 1 nested project')).toBeInTheDocument()
    expect(screen.queryByText('Loose')).not.toBeInTheDocument()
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
