import { beforeEach, describe, expect, test, vi } from 'vitest'
import React from 'react'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ProjectArchivePanel } from '@/components/Projects/ProjectArchivePanel'
import { TooltipProvider } from '@/components/ui/tooltip'
import { PROJECT_ARCHIVE_COLLAPSED_KEY } from '@/lib/constants'
import {
  makeProject,
  makeTranscript,
  projectProviderData,
  transcriptProviderData,
} from './fixtures'

const mockUseProjectsData = vi.fn()
const mockUseTranscriptsData = vi.fn()
let mockPathname = '/projects'

vi.mock('@/lib/projects/ProjectsProvider', () => ({
  useProjectsData: () => mockUseProjectsData(),
  useTranscriptsData: () => mockUseTranscriptsData(),
}))

vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
}))

const projects = [
  makeProject({ id: 'client', name: 'Client Research' }),
  makeProject({ id: 'discovery', name: 'Discovery Calls', parent_id: 'client' }),
  makeProject({ id: 'interviews', name: 'User Interviews', parent_id: 'client' }),
  makeProject({ id: 'deep', name: 'Follow-ups', parent_id: 'interviews' }),
  makeProject({ id: 'podcast', name: 'Podcast Episodes' }),
  makeProject({ id: 'gone', name: 'Gone', deleting_at: '2026-09-14T12:00:00Z' }),
]

const transcripts = [
  makeTranscript({ id: 't1', project_id: 'discovery' }),
  makeTranscript({ id: 't2', project_id: 'discovery' }),
  makeTranscript({ id: 't3', project_id: 'deep' }),
  makeTranscript({ id: 't4', project_id: 'podcast' }),
  makeTranscript({ id: 't5', project_id: null }),
]

function setup(pathname: string, overrides: { projectError?: Error } = {}) {
  mockPathname = pathname
  mockUseProjectsData.mockReturnValue({
    ...projectProviderData(projects),
    projectError: overrides.projectError ?? null,
  })
  mockUseTranscriptsData.mockReturnValue(transcriptProviderData(transcripts))
  return render(
    <TooltipProvider>
      <ProjectArchivePanel />
    </TooltipProvider>
  )
}

const link = (name: RegExp) => screen.getByRole('link', { name })

describe('ProjectArchivePanel', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  test('shows pinned rows and direct transcript counts, hiding projects being deleted', () => {
    setup('/projects')

    expect(link(/All Transcripts/)).toHaveAttribute('href', '/transcripts')
    expect(within(link(/All Transcripts/)).getByText('5')).toBeInTheDocument()
    expect(link(/Unfiled/)).toHaveAttribute('href', '/projects#unfiled')
    expect(within(link(/Unfiled/)).getByText('1')).toBeInTheDocument()
    // Only direct transcripts count, matching the folder rows.
    expect(within(link(/Client Research/)).getByText('0')).toBeInTheDocument()
    expect(within(link(/Podcast Episodes/)).getByText('1')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Gone/ })).not.toBeInTheDocument()
    // Collapsed by default when nothing is active.
    expect(screen.queryByRole('link', { name: /Discovery Calls/ })).not.toBeInTheDocument()
  })

  test('marks the active project and reveals its ancestors and children', () => {
    setup('/projects/interviews')

    expect(link(/User Interviews/)).toHaveAttribute('aria-current', 'page')
    expect(link(/Discovery Calls/)).not.toHaveAttribute('aria-current')
    expect(link(/Follow-ups/)).toHaveAttribute('href', '/projects/deep')
    expect(screen.getByRole('button', { name: 'Collapse Client Research' })).toHaveAttribute(
      'aria-expanded',
      'true'
    )
  })

  test('toggles folders open and closed', async () => {
    const user = userEvent.setup()
    setup('/projects')

    await user.click(screen.getByRole('button', { name: 'Expand Client Research' }))
    expect(link(/Discovery Calls/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Collapse Client Research' }))
    expect(screen.queryByRole('link', { name: /Discovery Calls/ })).not.toBeInTheDocument()
  })

  test('collapses to a compact control and persists the preference', async () => {
    const user = userEvent.setup()
    setup('/projects')

    await user.click(screen.getByRole('button', { name: 'Collapse project archive' }))

    expect(screen.getByRole('navigation', { name: 'Project archive' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Expand project archive' })).toHaveAttribute(
      'aria-expanded',
      'false'
    )
    expect(screen.queryByRole('textbox', { name: 'Search project archive' })).not.toBeInTheDocument()
    expect(localStorage.getItem(PROJECT_ARCHIVE_COLLAPSED_KEY)).toBe('true')
  })

  test('keeps pinned destinations reachable from the collapsed rail', () => {
    localStorage.setItem(PROJECT_ARCHIVE_COLLAPSED_KEY, 'true')
    setup('/projects')

    expect(screen.getByRole('link', { name: 'All Transcripts, 5' })).toHaveAttribute('href', '/transcripts')
    expect(screen.getByRole('link', { name: 'Unfiled, 1' })).toHaveAttribute('href', '/projects#unfiled')
    expect(screen.queryByRole('link', { name: /Client Research/ })).not.toBeInTheDocument()
  })

  test('keeps collapsed rail links named while counts are loading', () => {
    localStorage.setItem(PROJECT_ARCHIVE_COLLAPSED_KEY, 'true')
    mockPathname = '/projects'
    mockUseProjectsData.mockReturnValue({ ...projectProviderData(projects), projectsLoading: true })
    mockUseTranscriptsData.mockReturnValue(transcriptProviderData(transcripts))
    render(
      <TooltipProvider>
        <ProjectArchivePanel />
      </TooltipProvider>
    )

    expect(screen.getByRole('link', { name: 'All Transcripts' })).toHaveAttribute('href', '/transcripts')
    expect(screen.getByRole('link', { name: 'Unfiled' })).toHaveAttribute('href', '/projects#unfiled')
  })

  test('announces the expanded archive loading state once', async () => {
    mockPathname = '/projects'
    mockUseProjectsData.mockReturnValue({ ...projectProviderData(projects), projectsLoading: true })
    mockUseTranscriptsData.mockReturnValue(transcriptProviderData(transcripts))
    render(
      <TooltipProvider>
        <ProjectArchivePanel />
      </TooltipProvider>
    )

    expect(screen.getAllByRole('status')).toHaveLength(1)
    const status = screen.getByRole('status')
    await waitFor(() => expect(status).toHaveTextContent('Loading project archive…'))
    // The status sits inside a plain list item so the archive <ul> keeps only listitem children.
    expect(status.tagName).toBe('DIV')
    expect(status.parentElement?.tagName).toBe('LI')
  })

  test('the rail search button expands the archive and focuses search', async () => {
    const user = userEvent.setup()
    localStorage.setItem(PROJECT_ARCHIVE_COLLAPSED_KEY, 'true')
    setup('/projects')

    await user.click(screen.getByRole('button', { name: 'Search projects' }))

    expect(screen.getByRole('textbox', { name: 'Search project archive' })).toHaveFocus()
    expect(localStorage.getItem(PROJECT_ARCHIVE_COLLAPSED_KEY)).toBe('false')
  })

  test('restores and updates a persisted collapsed preference', async () => {
    const user = userEvent.setup()
    localStorage.setItem(PROJECT_ARCHIVE_COLLAPSED_KEY, 'true')
    setup('/projects')

    expect(screen.getByRole('button', { name: 'Expand project archive' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Expand project archive' }))

    expect(screen.getByRole('button', { name: 'Collapse project archive' })).toHaveAttribute(
      'aria-expanded',
      'true'
    )
    expect(screen.getByRole('textbox', { name: 'Search project archive' })).toBeInTheDocument()
    expect(localStorage.getItem(PROJECT_ARCHIVE_COLLAPSED_KEY)).toBe('false')
  })

  test('search reveals matches with their ancestors and hides pinned rows', async () => {
    const user = userEvent.setup()
    setup('/projects')

    await user.type(screen.getByRole('textbox', { name: 'Search project archive' }), 'follow')

    expect(link(/Client Research/)).toBeInTheDocument()
    expect(link(/User Interviews/)).toBeInTheDocument()
    expect(link(/Follow-ups/)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Podcast Episodes/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Unfiled/ })).not.toBeInTheDocument()

    await user.clear(screen.getByRole('textbox', { name: 'Search project archive' }))
    await user.type(screen.getByRole('textbox', { name: 'Search project archive' }), 'zzz')
    expect(screen.getByRole('status')).toHaveTextContent('No matching projects.')
  })

  test('renders nothing when the page is showing a load error', () => {
    const { container } = setup('/projects', { projectError: new Error('boom') })

    expect(container).toBeEmptyDOMElement()
  })
})
