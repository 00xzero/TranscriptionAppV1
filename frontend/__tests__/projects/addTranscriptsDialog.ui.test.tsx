import { describe, expect, test, vi } from 'vitest'
import React from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AddTranscriptsDialog } from '@/components/Projects/AddTranscriptsDialog'
import { buildProjectTree } from '@/core/projects/tree'
import { makeProject, makeTranscript } from './fixtures'
import { RealtimeScopeAbortError } from '@/lib/supabase/realtime'

const mockUseProjectsData = vi.fn()
const mockUseTranscriptsData = vi.fn()
vi.mock('@/lib/projects/ProjectsProvider', () => ({
  useProjectsData: () => mockUseProjectsData(),
  useTranscriptsData: () => mockUseTranscriptsData(),
}))

describe('AddTranscriptsDialog', () => {
  test('excludes direct members, searches, shows paths, and batches selected ids', async () => {
    const user = userEvent.setup()
    const moveTranscripts = vi.fn().mockResolvedValue({ moved: [{ id: 'other', from_project_id: null }], already_there: [], missing: [] })
    const source = makeProject({ id: 'source', name: 'Source' })
    const deleting = makeProject({
      id: 'deleting',
      name: 'Deleting',
      deleting_at: '2026-09-15T00:00:00Z',
    })
    mockUseProjectsData.mockReturnValue({
      tree: buildProjectTree([source, deleting]),
    })
    mockUseTranscriptsData.mockReturnValue({
      transcripts: [
        makeTranscript({ id: 'direct', title: 'Already here', project_id: 'target' }),
        makeTranscript({ id: 'other', title: 'Research call', project_id: 'source' }),
        makeTranscript({ id: 'unfiled', title: 'Another note' }),
        makeTranscript({ id: 'deleting-note', title: 'Deletion in progress', project_id: 'deleting' }),
      ],
      moveTranscripts,
    })

    render(<AddTranscriptsDialog projectId="target" onClose={vi.fn()} />)
    expect(screen.queryByText('Already here')).not.toBeInTheDocument()
    expect(screen.queryByText('Deletion in progress')).not.toBeInTheDocument()
    expect(screen.getByText(/Source/)).toBeInTheDocument()
    await user.type(screen.getByLabelText('Search transcripts'), 'research')
    expect(screen.queryByText('Another note')).not.toBeInTheDocument()
    await user.click(screen.getByRole('checkbox'))
    await user.click(screen.getByRole('button', { name: 'Add' }))
    await waitFor(() => expect(moveTranscripts).toHaveBeenCalledWith(['other'], 'target'))
  })

  test('closes quietly when adding is cancelled by a scope change', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    const moveTranscripts = vi.fn().mockRejectedValue(new RealtimeScopeAbortError())
    mockUseProjectsData.mockReturnValue({
      tree: buildProjectTree([]),
    })
    mockUseTranscriptsData.mockReturnValue({
      transcripts: [makeTranscript({ id: 'other', title: 'Research call' })],
      moveTranscripts,
    })
    render(<AddTranscriptsDialog projectId="target" onClose={onClose} />)

    await user.click(screen.getByRole('checkbox'))
    await user.click(screen.getByRole('button', { name: 'Add' }))

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
