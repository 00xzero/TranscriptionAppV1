import React from 'react'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DeleteProjectDialog } from '@/components/Projects/DeleteProjectDialog'
import { buildProjectTree } from '@/core/projects/tree'
import { DeleteProjectRequestError } from '@/lib/projects/delete-client'
import { makeProject, makeTranscript } from './fixtures'
import { ACCOUNT_CHANGED_MESSAGE, AccountChangedError } from '@/lib/auth/account-boundary'

const mockDeleteProjectRequest = jest.fn()
const mockFetchCount = jest.fn()
const mockUseProjectsData = jest.fn()
const mockUseTranscriptsData = jest.fn()

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

jest.mock('@/lib/projects/delete-client', () => ({
  ...jest.requireActual('@/lib/projects/delete-client'),
  deleteProjectRequest: (...args: unknown[]) => mockDeleteProjectRequest(...args),
}))
jest.mock('@/lib/supabase/queries', () => ({
  fetchProjectBranchTranscriptCount: (...args: unknown[]) => mockFetchCount(...args),
}))
jest.mock('@/lib/projects/ProjectsProvider', () => ({
  useProjectsData: () => mockUseProjectsData(),
  useTranscriptsData: () => mockUseTranscriptsData(),
}))

describe('DeleteProjectDialog', () => {
  const parent = makeProject({ id: 'parent', name: 'Parent' })
  const current = makeProject({ id: 'current', name: 'Current', parent_id: 'parent' })
  const child = makeProject({ id: 'child', name: 'Child', parent_id: 'current' })
  const mutateProjects = jest.fn()
  const mutateTranscripts = jest.fn()

  beforeEach(() => {
    jest.clearAllMocks()
    mockFetchCount.mockResolvedValue(2)
    mockDeleteProjectRequest.mockResolvedValue(undefined)
    mockUseProjectsData.mockReturnValue({
      tree: buildProjectTree([parent, current, child]),
      mutateProjects,
    })
    mockUseTranscriptsData.mockReturnValue({
      mutateTranscripts,
      transcripts: [makeTranscript({ project_id: 'current' })],
    })
  })

  test('shows branch counts and removes the completed branch from provider state', async () => {
    const user = userEvent.setup()
    render(<DeleteProjectDialog project={current} onClose={jest.fn()} />)
    expect(await screen.findByText(/1 nested project and 2 transcripts/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Delete Project' }))

    await waitFor(() => expect(mockDeleteProjectRequest).toHaveBeenCalledWith('current', current.user_id))
    expect(mutateProjects).toHaveBeenCalledTimes(1)
    expect(mutateTranscripts).toHaveBeenCalledTimes(1)
  })

  test('politely announces the transcript count while it loads and when it settles', async () => {
    const request = deferred<number>()
    mockFetchCount.mockReturnValueOnce(request.promise)
    render(<DeleteProjectDialog project={current} onClose={jest.fn()} />)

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
    mockDeleteProjectRequest.mockRejectedValueOnce(new DeleteProjectRequestError(502, {
      stage: 'storage',
      error: 'Storage cleanup failed.',
      remaining_transcripts: 3,
    }))
    render(<DeleteProjectDialog project={current} onClose={jest.fn()} />)
    await screen.findByText(/9 transcripts/)
    await user.click(screen.getByRole('button', { name: 'Delete Project' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Storage cleanup failed. 3 transcripts remain.')
    expect(screen.getByRole('button', { name: 'Retry Delete' })).toBeEnabled()
    expect(await screen.findByText(/and 3 transcripts, including their media/)).toBeInTheDocument()
    expect(mutateProjects).not.toHaveBeenCalled()
  })

  test('a count that cannot be read again after a failure does not block Retry', async () => {
    const user = userEvent.setup()
    mockFetchCount.mockResolvedValueOnce(9).mockRejectedValueOnce(new Error('offline'))
    mockDeleteProjectRequest.mockRejectedValueOnce(new Error('offline'))
    render(<DeleteProjectDialog project={current} onClose={jest.fn()} />)
    await screen.findByText(/9 transcripts/)
    await user.click(screen.getByRole('button', { name: 'Delete Project' }))

    await screen.findByRole('alert')
    await waitFor(() => expect(mockFetchCount).toHaveBeenCalledTimes(2))
    expect(screen.getByText(/9 transcripts/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Retry Delete' })).toBeEnabled()
  })

  test('treats gone as success even on the first attempt', async () => {
    const user = userEvent.setup()
    const onClose = jest.fn()
    mockDeleteProjectRequest.mockRejectedValueOnce(
      new DeleteProjectRequestError(404, { stage: 'begin', error: 'Gone', gone: true })
    )
    render(<DeleteProjectDialog project={current} onClose={onClose} />)
    await screen.findByText(/2 transcripts/)
    await user.click(screen.getByRole('button', { name: 'Delete Project' }))
    await waitFor(() => expect(mutateProjects).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(onClose).toHaveBeenCalled()
  })

  test('account-change rejection stays open and retries with the original project owner', async () => {
    const user = userEvent.setup()
    const onClose = jest.fn()
    mockDeleteProjectRequest.mockRejectedValue(new AccountChangedError())
    const view = render(<DeleteProjectDialog project={current} onClose={onClose} />)
    await screen.findByText(/2 transcripts/)
    await user.click(screen.getByRole('button', { name: 'Delete Project' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(ACCOUNT_CHANGED_MESSAGE)

    // The data scope is now a replacement account; the open target still belongs to A.
    const nextMutateProjects = jest.fn()
    const nextMutateTranscripts = jest.fn()
    mockUseProjectsData.mockReturnValue({ tree: buildProjectTree([]), mutateProjects: nextMutateProjects })
    mockUseTranscriptsData.mockReturnValue({ transcripts: [], mutateTranscripts: nextMutateTranscripts })
    view.rerender(<DeleteProjectDialog project={current} onClose={onClose} />)
    await user.click(screen.getByRole('button', { name: 'Retry Delete' }))

    expect(mockDeleteProjectRequest.mock.calls).toEqual([[current.id, current.user_id], [current.id, current.user_id]])
    expect(onClose).not.toHaveBeenCalled()
    expect(mutateProjects).not.toHaveBeenCalled()
    expect(mutateTranscripts).not.toHaveBeenCalled()
    expect(nextMutateProjects).not.toHaveBeenCalled()
    expect(nextMutateTranscripts).not.toHaveBeenCalled()
  })

  test('finishes an account-switched delete without mutating the new scope', async () => {
    const user = userEvent.setup()
    const request = deferred<void>()
    const nextMutateProjects = jest.fn()
    const nextMutateTranscripts = jest.fn()
    const onClose = jest.fn()
    mockDeleteProjectRequest.mockReturnValueOnce(request.promise)
    const view = render(<DeleteProjectDialog project={current} onClose={onClose} />)
    await screen.findByText(/2 transcripts/)
    await user.click(screen.getByRole('button', { name: 'Delete Project' }))
    await waitFor(() => expect(mockDeleteProjectRequest).toHaveBeenCalledWith('current', current.user_id))

    mockUseProjectsData.mockReturnValue({
      tree: buildProjectTree([]),
      mutateProjects: nextMutateProjects,
    })
    mockUseTranscriptsData.mockReturnValue({
      mutateTranscripts: nextMutateTranscripts,
      transcripts: [],
    })
    view.rerender(<DeleteProjectDialog project={current} onClose={onClose} />)

    await act(async () => {
      request.resolve()
      await request.promise
    })

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(nextMutateProjects).not.toHaveBeenCalled()
    expect(nextMutateTranscripts).not.toHaveBeenCalled()
  })
})
