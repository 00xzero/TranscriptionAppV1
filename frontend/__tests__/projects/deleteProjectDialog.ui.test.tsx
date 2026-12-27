import { beforeEach, describe, expect, test, vi } from 'vitest'
import React from 'react'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DeleteProjectDialog } from '@/components/Projects/DeleteProjectDialog'
import { DeleteProjectRequestError } from '@/lib/projects/delete-client'
import { BeingDeletedError } from '@/lib/transcripts/deleteQueue'
import { makeProject, projectProviderData } from './fixtures'
import { ACCOUNT_CHANGED_MESSAGE, AccountChangedError } from '@/lib/auth/account-boundary'

const mockDeleteProject = vi.fn()
const mockFetchCount = vi.fn()
const mockUseProjectsData = vi.fn()

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

vi.mock('@/lib/supabase/queries', () => ({
  fetchProjectBranchTranscriptCount: (...args: unknown[]) => mockFetchCount(...args),
}))
vi.mock('@/lib/projects/ProjectsProvider', () => ({
  useProjectsData: () => mockUseProjectsData(),
}))

describe('DeleteProjectDialog', () => {
  const parent = makeProject({ id: 'parent', name: 'Parent' })
  const current = makeProject({ id: 'current', name: 'Current', parent_id: 'parent' })
  const child = makeProject({ id: 'child', name: 'Child', parent_id: 'current' })

  beforeEach(() => {
    vi.clearAllMocks()
    mockFetchCount.mockResolvedValue(2)
    mockDeleteProject.mockResolvedValue(undefined)
    mockUseProjectsData.mockReturnValue({
      ...projectProviderData([parent, current, child]),
      deleteProject: mockDeleteProject,
    })
  })

  test('shows branch counts, deletes through the provider and closes', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(<DeleteProjectDialog project={current} onClose={onClose} />)
    expect(await screen.findByText(/1 nested project and 2 transcripts/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Delete Project' }))

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(mockDeleteProject.mock.calls).toEqual([[current]])
  })

  test('politely announces the transcript count while it loads and when it settles', async () => {
    const request = deferred<number>()
    mockFetchCount.mockReturnValueOnce(request.promise)
    render(<DeleteProjectDialog project={current} onClose={vi.fn()} />)

    const description = screen.getByText('Loading the number of transcripts in this project…')
    expect(description).toHaveAttribute('aria-live', 'polite')

    await act(async () => {
      request.resolve(2)
      await request.promise
    })

    expect(description).toHaveTextContent(/1 nested project and 2 transcripts/)
  })

  test('a failure stays open, says how many remain, counts again and offers Retry', async () => {
    const user = userEvent.setup()
    mockFetchCount.mockResolvedValueOnce(9).mockResolvedValueOnce(3)
    mockDeleteProject.mockRejectedValueOnce(new DeleteProjectRequestError(502, {
      stage: 'storage',
      error: 'Storage cleanup failed.',
      remaining_transcripts: 3,
    }))
    render(<DeleteProjectDialog project={current} onClose={vi.fn()} />)
    await screen.findByText(/9 transcripts/)
    await user.click(screen.getByRole('button', { name: 'Delete Project' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Storage cleanup failed. 3 transcripts remain.')
    expect(screen.getByRole('button', { name: 'Retry Delete' })).toBeEnabled()
    expect(await screen.findByText(/and 3 transcripts, including their media/)).toBeInTheDocument()
  })

  test('a count that cannot be read again after a failure does not block Retry', async () => {
    const user = userEvent.setup()
    mockFetchCount.mockResolvedValueOnce(9).mockRejectedValueOnce(new Error('offline'))
    mockDeleteProject.mockRejectedValueOnce(new Error('offline'))
    render(<DeleteProjectDialog project={current} onClose={vi.fn()} />)
    await screen.findByText(/9 transcripts/)
    await user.click(screen.getByRole('button', { name: 'Delete Project' }))

    await screen.findByRole('alert')
    await waitFor(() => expect(mockFetchCount).toHaveBeenCalledTimes(2))
    expect(screen.getByText(/9 transcripts/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Retry Delete' })).toBeEnabled()
  })

  test('one whose transcripts are being deleted says what to wait for', async () => {
    const user = userEvent.setup()
    mockDeleteProject.mockRejectedValueOnce(new BeingDeletedError())
    render(<DeleteProjectDialog project={current} onClose={vi.fn()} />)
    await screen.findByText(/2 transcripts/)
    await user.click(screen.getByRole('button', { name: 'Delete Project' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Transcripts in this project are being deleted.')
  })

  test('an answer that could not be read gets a plain message', async () => {
    const user = userEvent.setup()
    mockDeleteProject.mockRejectedValueOnce(new DeleteProjectRequestError(502, null))
    render(<DeleteProjectDialog project={current} onClose={vi.fn()} />)
    await screen.findByText(/2 transcripts/)
    await user.click(screen.getByRole('button', { name: 'Delete Project' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/^The project could not be deleted\. Try again\.$/)
    expect(screen.getByRole('button', { name: 'Retry Delete' })).toBeEnabled()
  })

  test('account-change rejection stays open and retries the same project', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    mockDeleteProject.mockRejectedValue(new AccountChangedError())
    render(<DeleteProjectDialog project={current} onClose={onClose} />)
    await screen.findByText(/2 transcripts/)
    await user.click(screen.getByRole('button', { name: 'Delete Project' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(ACCOUNT_CHANGED_MESSAGE)
    await user.click(screen.getByRole('button', { name: 'Retry Delete' }))

    expect(mockDeleteProject.mock.calls).toEqual([[current], [current]])
    expect(onClose).not.toHaveBeenCalled()
  })
})
