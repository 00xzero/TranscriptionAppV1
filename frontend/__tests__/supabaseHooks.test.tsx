import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import {
  useProjectsRealtime,
  useTranscriptsRealtime,
} from '@/lib/supabase/hooks'
import { RealtimeScopeAbortError } from '@/lib/supabase/realtime'
import type { Project, TranscriptSummary } from '@/contracts/db'
import { BeingDeletedError, deleteQueue } from '@/lib/transcripts/deleteQueue'

const mockFetchTranscripts = vi.fn()
const mockDeleteTranscript = vi.fn()
const mockMoveTranscripts = vi.fn()
const mockReturnTranscripts = vi.fn()
const mockFetchProjects = vi.fn()
const mockCreateProject = vi.fn()
const mockRenameProject = vi.fn()

vi.mock('@/lib/supabase/queries', () => ({
  fetchTranscriptSummaries: () => mockFetchTranscripts(),
  moveTranscripts: (...args: unknown[]) => mockMoveTranscripts(...args),
  returnTranscriptsToProject: (...args: unknown[]) => mockReturnTranscripts(...args),
  fetchProjects: () => mockFetchProjects(),
  createProject: (...args: unknown[]) => mockCreateProject(...args),
  renameProject: (...args: unknown[]) => mockRenameProject(...args),
}))

vi.mock('@/lib/transcripts/delete-client', () => ({
  deleteTranscriptRequest: (...args: unknown[]) => mockDeleteTranscript(...args),
}))

const summary = (overrides: Partial<TranscriptSummary> & Pick<TranscriptSummary, 'id'>): TranscriptSummary => ({
  project_id: null,
  title: 'Transcript',
  status: 'completed',
  source_object_key: 'user-1/a/audio.webm',
  duration_seconds: 60,
  meeting_date: null,
  created_at: '2026-04-01T12:00:00Z',
  updated_at: '2026-04-01T12:00:00Z',
  ...overrides,
})

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('useTranscriptsRealtime', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockFetchTranscripts.mockResolvedValue([])
    mockMoveTranscripts.mockImplementation(async (ids: string[]) => ({
      moved: ids.map((id) => ({ id, from_project_id: null })), already_there: [], missing: [],
    }))
  })

  test('rejects signed-out writes without issuing queries', async () => {
    const { result } = renderHook(() =>
      useTranscriptsRealtime({ userId: null, enabled: false })
    )

    await expect(result.current.deleteTranscript('transcript-1')).rejects.toThrow('signed in')
    await expect(result.current.moveTranscripts(['transcript-1'], null)).rejects.toThrow('signed in')
    await expect(result.current.returnTranscripts(['transcript-1'], 'project-1', null)).rejects.toThrow('signed in')
    expect(mockDeleteTranscript).not.toHaveBeenCalled()
    expect(mockMoveTranscripts).not.toHaveBeenCalled()
    expect(mockReturnTranscripts).not.toHaveBeenCalled()
  })

  test('keeps the optimistic removal once the delete succeeds', async () => {
    mockFetchTranscripts.mockResolvedValue([{ id: 'transcript-1' }])
    mockDeleteTranscript.mockResolvedValueOnce(undefined)
    const { result: hook } = renderHook(() =>
      useTranscriptsRealtime({ userId: 'user-from-session' })
    )

    await waitFor(() => {
      expect(hook.current.transcripts).toEqual([{ id: 'transcript-1' }])
    })
    mockFetchTranscripts.mockResolvedValue([])

    await act(async () => {
      await expect(hook.current.deleteTranscript('transcript-1')).resolves.toBeUndefined()
    })

    expect(mockDeleteTranscript).toHaveBeenCalledWith('transcript-1', 'user-from-session')
    expect(hook.current.transcripts).toEqual([])
  })

  test('restores the removed transcript locally when the delete fails', async () => {
    const error = new Error('row delete denied')
    const transcript = { id: 'transcript-1', created_at: '2026-04-01T12:00:00Z' }
    // The reconciling refetch never settles, so only the local rollback can restore the row.
    mockFetchTranscripts
      .mockResolvedValueOnce([transcript])
      .mockReturnValue(new Promise(() => undefined))
    mockDeleteTranscript.mockRejectedValueOnce(error)
    const { result: hook } = renderHook(() =>
      useTranscriptsRealtime({ userId: 'user-from-session' })
    )

    await waitFor(() => {
      expect(hook.current.transcripts).toEqual([transcript])
    })
    const fetchCallsBeforeDelete = mockFetchTranscripts.mock.calls.length

    await act(async () => {
      await expect(hook.current.deleteTranscript('transcript-1')).rejects.toBe(error)
    })

    expect(hook.current.transcripts).toEqual([transcript])
    expect(mockFetchTranscripts).toHaveBeenCalledTimes(fetchCallsBeforeDelete + 1)
  })

  test('logs a non-cancellation failure from delete recovery reconciliation', async () => {
    const deleteError = new Error('delete response lost')
    const reconciliationError = new Error('reconciliation unavailable')
    mockDeleteTranscript.mockRejectedValueOnce(deleteError)
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { result: hook } = renderHook(() =>
      useTranscriptsRealtime({ userId: 'user-from-session' })
    )

    try {
      await waitFor(() => expect(hook.current.isLoading).toBe(false))
      mockFetchTranscripts.mockRejectedValueOnce(reconciliationError)

      await act(async () => {
        await expect(hook.current.deleteTranscript('missing-transcript')).rejects.toBe(deleteError)
      })

      await waitFor(() => {
        expect(errorSpy).toHaveBeenCalledWith(
          '[realtime] Failed to reconcile after transcript deletion failure:',
          reconciliationError
        )
      })
    } finally {
      errorSpy.mockRestore()
    }
  })

  test('keeps concurrent list changes when rolling back a failed delete', async () => {
    const oldest = { id: 'transcript-0', created_at: '2026-03-01T12:00:00Z' }
    const deleted = { id: 'transcript-1', created_at: '2026-04-01T12:00:00Z' }
    const inserted = summary({ id: 'transcript-2', created_at: '2026-04-02T12:00:00Z' })
    const request = deferred<void>()
    mockFetchTranscripts
      .mockResolvedValueOnce([deleted, oldest])
      .mockReturnValue(new Promise(() => undefined))
    mockDeleteTranscript.mockReturnValueOnce(request.promise)
    const { result: hook } = renderHook(() =>
      useTranscriptsRealtime({ userId: 'user-from-session' })
    )
    await waitFor(() => expect(hook.current.transcripts).toEqual([deleted, oldest]))

    let deletion!: Promise<unknown>
    act(() => {
      deletion = hook.current.deleteTranscript(deleted.id)
    })
    expect(hook.current.transcripts).toEqual([oldest])
    act(() => hook.current.mutate((current) => [inserted, ...current]))

    await act(async () => {
      request.reject(new Error('row delete denied'))
      await expect(deletion).rejects.toThrow('row delete denied')
    })
    expect(hook.current.transcripts).toEqual([inserted, deleted, oldest])
  })

  test('moves a transcript optimistically and rolls back a failed move', async () => {
    const transcript = { id: 'transcript-1', project_id: 'project-a' }
    mockFetchTranscripts.mockResolvedValue([transcript])
    const error = new Error('move denied')
    mockMoveTranscripts.mockRejectedValueOnce(error)
    const { result: hook } = renderHook(() =>
      useTranscriptsRealtime({ userId: 'user-from-session' })
    )

    await waitFor(() => expect(hook.current.transcripts).toEqual([transcript]))
    const fetchCallsBeforeMove = mockFetchTranscripts.mock.calls.length

    await act(async () => {
      await expect(hook.current.moveTranscripts(['transcript-1'], 'project-b')).rejects.toBe(error)
    })

    expect(mockMoveTranscripts).toHaveBeenCalledWith(['transcript-1'], 'project-b')
    expect(hook.current.transcripts).toEqual([transcript])
    expect(mockFetchTranscripts).toHaveBeenCalledTimes(fetchCallsBeforeMove + 1)
  })

  test('does not reconcile an optimistic move before the write settles', async () => {
    vi.useFakeTimers()
    const transcript = { id: 'transcript-1', project_id: 'project-a' }
    const moved = { ...transcript, project_id: 'project-b' }
    const request = deferred<unknown>()
    mockFetchTranscripts.mockResolvedValue([transcript])
    mockMoveTranscripts.mockReturnValueOnce(request.promise)
    const { result: hook } = renderHook(() =>
      useTranscriptsRealtime({ userId: 'user-from-session' })
    )

    await act(async () => {
      await Promise.resolve()
    })
    expect(hook.current.transcripts).toEqual([transcript])
    const fetchCallsBeforeMove = mockFetchTranscripts.mock.calls.length

    let move!: Promise<unknown>
    act(() => {
      move = hook.current.moveTranscripts(['transcript-1'], 'project-b')
    })
    expect(hook.current.transcripts).toEqual([moved])

    await act(async () => {
      vi.advanceTimersByTime(2000)
      await Promise.resolve()
    })
    expect(mockFetchTranscripts).toHaveBeenCalledTimes(fetchCallsBeforeMove)
    expect(hook.current.transcripts).toEqual([moved])

    mockFetchTranscripts.mockResolvedValue([moved])
    await act(async () => {
      request.resolve({ moved: [{ id: 'transcript-1', from_project_id: 'project-a' }], already_there: [], missing: [] })
      await move
    })
    await waitFor(() => {
      expect(mockFetchTranscripts).toHaveBeenCalledTimes(fetchCallsBeforeMove + 1)
      expect(hook.current.transcripts).toEqual([moved])
    })
    vi.useRealTimers()
  })

  test('moves several transcripts in one optimistic batch and keeps the update on success', async () => {
    const first = { id: 'transcript-1', project_id: null }
    const second = { id: 'transcript-2', project_id: 'project-a' }
    mockFetchTranscripts.mockResolvedValue([first, second])
    const { result: hook } = renderHook(() =>
      useTranscriptsRealtime({ userId: 'user-from-session' })
    )

    await waitFor(() => expect(hook.current.transcripts).toEqual([first, second]))
    mockFetchTranscripts.mockResolvedValue([
      { ...first, project_id: 'project-b' },
      { ...second, project_id: 'project-b' },
    ])

    await act(async () => {
      await hook.current.moveTranscripts(['transcript-1', 'transcript-2'], 'project-b')
    })

    expect(mockMoveTranscripts).toHaveBeenCalledWith(
      ['transcript-1', 'transcript-2'],
      'project-b'
    )
    expect(hook.current.transcripts).toEqual([
      { ...first, project_id: 'project-b' },
      { ...second, project_id: 'project-b' },
    ])
  })

  test('rolls every targeted transcript back when a move of several fails', async () => {
    const first = { id: 'transcript-1', project_id: null }
    const second = { id: 'transcript-2', project_id: 'project-a' }
    const error = new Error('batch denied')
    mockFetchTranscripts.mockResolvedValue([first, second])
    mockMoveTranscripts.mockRejectedValueOnce(error)
    const { result: hook } = renderHook(() =>
      useTranscriptsRealtime({ userId: 'user-from-session' })
    )

    await waitFor(() => expect(hook.current.transcripts).toEqual([first, second]))
    const fetchCallsBeforeMove = mockFetchTranscripts.mock.calls.length

    await act(async () => {
      await expect(
        hook.current.moveTranscripts(['transcript-1', 'transcript-2'], 'project-b')
      ).rejects.toBe(error)
    })

    expect(hook.current.transcripts).toEqual([first, second])
    expect(mockFetchTranscripts).toHaveBeenCalledTimes(fetchCallsBeforeMove + 1)
  })

  test('keeps moved transcripts, drops ones the move could not find, and reconciles', async () => {
    const first = { id: 'transcript-1', project_id: null }
    const gone = { id: 'transcript-2', project_id: null }
    // Another tab had already put this one there.
    const there = { id: 'transcript-3', project_id: null }
    const result = {
      moved: [{ id: 'transcript-1', from_project_id: null }], already_there: ['transcript-3'], missing: ['transcript-2'],
    }
    mockFetchTranscripts.mockResolvedValue([first, gone, there])
    mockMoveTranscripts.mockResolvedValueOnce(result)
    const { result: hook } = renderHook(() =>
      useTranscriptsRealtime({ userId: 'user-from-session' })
    )

    await waitFor(() => expect(hook.current.transcripts).toEqual([first, gone, there]))
    // The reconciling refetch never settles, so only the local update can drop the row.
    mockFetchTranscripts.mockReturnValue(new Promise(() => undefined))
    const fetchCallsBeforeMove = mockFetchTranscripts.mock.calls.length

    await act(async () => {
      await expect(
        hook.current.moveTranscripts(['transcript-1', 'transcript-2', 'transcript-3'], 'project-b')
      ).resolves.toEqual(result)
    })

    expect(hook.current.transcripts).toEqual([
      { ...first, project_id: 'project-b' },
      { ...there, project_id: 'project-b' },
    ])
    expect(mockFetchTranscripts).toHaveBeenCalledTimes(fetchCallsBeforeMove + 1)
  })
})

describe('while the delete queue runs', () => {
  const [a, b] = ['a', 'b'].map((id) => ({ ...summary({ id }), title: id }))
  const wait = () => {
    const answer = deferred<void>()
    mockDeleteTranscript.mockReturnValueOnce(answer.promise)
    return answer
  }
  beforeEach(() => {
    vi.resetAllMocks()
    mockFetchTranscripts.mockResolvedValue([a, b])
  })
  afterEach(() => act(() => deleteQueue.close()))

  async function renderList() {
    const { result } = renderHook(() => useTranscriptsRealtime({ userId: 'user-a' }))
    await waitFor(() => expect(result.current.transcripts).toHaveLength(2))
    return () => result.current
  }

  test('the list goes on following other changes, and keeps a row until its delete is confirmed', async () => {
    const list = await renderList()
    const answer = wait()
    act(() => deleteQueue.add([a], 'user-a'))
    mockFetchTranscripts.mockResolvedValue([a, { ...b, title: 'renamed in another tab' }])
    await act(() => list().refetch())
    expect(list().transcripts.map(({ title }) => title)).toEqual(['a', 'renamed in another tab'])

    await act(async () => answer.resolve())
    expect(list().transcripts.map(({ id }) => id)).toEqual(['b'])
  })

  test('a read begun before the delete, and answered after it, doesn’t bring the row back', async () => {
    const list = await renderList()
    const answer = wait()
    act(() => deleteQueue.add([a], 'user-a'))
    const old = deferred<TranscriptSummary[]>()
    mockFetchTranscripts.mockReturnValueOnce(old.promise)
    let read!: Promise<void>
    act(() => { read = list().refetch() })
    await act(async () => answer.resolve())
    await act(async () => { old.resolve([a, b]); await read })
    expect(list().transcripts.map(({ id }) => id)).toEqual(['b'])
  })

  test('none of them can be moved', async () => {
    const list = await renderList()
    wait()
    act(() => deleteQueue.add([a], 'user-a'))
    await expect(list().moveTranscripts(['b', 'a'], 'project-1')).rejects.toBeInstanceOf(BeingDeletedError)
    expect(mockMoveTranscripts).not.toHaveBeenCalled()
    expect(list().transcripts).toEqual([a, b])
  })
})

describe('taking a move back', () => {
  const at = (id: string, project_id: string | null) => summary({ id, project_id })
  const show = async (rows: TranscriptSummary[]) => {
    mockFetchTranscripts.mockResolvedValue(rows)
    const { result } = renderHook(() => useTranscriptsRealtime({ userId: 'user-from-session' }))
    await waitFor(() => expect(result.current.transcripts).toEqual(rows))
    return result
  }
  const projects = (hook: { current: ReturnType<typeof useTranscriptsRealtime> }) =>
    Object.fromEntries(hook.current.transcripts.map(({ id, project_id }) => [id, project_id]))

  beforeEach(() => { vi.clearAllMocks() })

  test('shows at once, only for those still where the move put them', async () => {
    const hook = await show([at('a', 'moved-to'), at('b', 'moved-to'), at('c', 'third')])
    // Kept from an earlier render, as a toast keeps it.
    const undo = hook.current.returnTranscripts
    const request = deferred<unknown>()
    mockReturnTranscripts.mockReturnValueOnce(request.promise)
    let returned!: Promise<unknown>
    act(() => { returned = undo(['a', 'b', 'c'], 'moved-to', null) })
    expect(projects(hook)).toEqual({ a: null, b: null, c: 'third' })

    // The list can't be read again, so this is what the answer alone does.
    mockFetchTranscripts.mockReturnValue(new Promise(() => undefined))
    await act(async () => {
      request.resolve({ returned: ['a'], elsewhere: ['c'], missing: ['b'] })
      await returned
    })
    expect(mockReturnTranscripts).toHaveBeenCalledWith(['a', 'b', 'c'], 'moved-to', null)
    expect(projects(hook)).toEqual({ a: null, c: 'third' })
  })

  test('a move made since the first render is what a failure goes back to', async () => {
    const hook = await show([at('a', 'one')])
    const undo = hook.current.returnTranscripts
    mockMoveTranscripts.mockResolvedValueOnce({ moved: [{ id: 'a', from_project_id: 'one' }], already_there: [], missing: [] })
    mockFetchTranscripts.mockReturnValue(new Promise(() => undefined))
    await act(async () => { await hook.current.moveTranscripts(['a'], 'two') })
    mockReturnTranscripts.mockRejectedValueOnce(new Error('no'))
    await act(async () => { await expect(undo(['a'], 'two', 'one')).rejects.toThrow('no') })
    expect(projects(hook)).toEqual({ a: 'two' })
  })

  test('after a lost answer the list stays due until it can be read', async () => {
    const hook = await show([at('a', 'one')])
    mockMoveTranscripts.mockRejectedValueOnce({ message: 'Failed to fetch', code: '' })
    mockFetchTranscripts.mockRejectedValueOnce(new Error('offline')).mockResolvedValue([at('a', 'two')])
    await act(async () => { await hook.current.moveTranscripts(['a'], 'two').catch(() => {}) })
    // It went through after all, which only a second read can say.
    await waitFor(() => expect(projects(hook)).toEqual({ a: 'two' }), { timeout: 3000 })
  })
})

describe('useProjectsRealtime', () => {
  const existing = {
    id: '11111111-1111-4111-8111-111111111111',
    user_id: 'user-from-session',
    parent_id: null,
    name: 'Existing',
    deleting_at: null,
    created_at: '2026-09-01T00:00:00Z',
    updated_at: '2026-09-01T00:00:00Z',
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mockFetchProjects.mockResolvedValue([existing])
  })

  test('rejects signed-out writes without issuing queries', async () => {
    const { result } = renderHook(() =>
      useProjectsRealtime({ userId: null, enabled: false })
    )

    await expect(
      result.current.createProject({ name: 'Project', parent_id: null })
    ).rejects.toThrow('signed in')
    await expect(result.current.renameProject('project-1', 'Renamed')).rejects.toThrow('signed in')
    expect(mockCreateProject).not.toHaveBeenCalled()
    expect(mockRenameProject).not.toHaveBeenCalled()
  })

  test('rejects a stale action before issuing its query', async () => {
    mockFetchProjects.mockResolvedValue([])
    const { result, rerender } = renderHook(
      ({ userId }: { userId: string }) => useProjectsRealtime({ userId }),
      { initialProps: { userId: 'user-a' } }
    )

    await waitFor(() => expect(result.current.isLoading).toBe(false))
    const staleCreate = result.current.createProject
    rerender({ userId: 'user-b' })

    await expect(
      staleCreate({ name: 'Stale project', parent_id: null })
    ).rejects.toBeInstanceOf(RealtimeScopeAbortError)
    expect(mockCreateProject).not.toHaveBeenCalled()
  })

  test('rejects an in-flight action when its query settles in a later epoch', async () => {
    const renameRequest = deferred<Project>()
    const original: Project = {
      id: 'project-1',
      user_id: 'user-a',
      parent_id: null,
      name: 'Original',
      deleting_at: null,
      created_at: '2026-09-01T00:00:00Z',
      updated_at: '2026-09-01T00:00:00Z',
    }
    mockFetchProjects
      .mockResolvedValueOnce([original])
      .mockReturnValue(new Promise(() => undefined))
    mockRenameProject.mockReturnValueOnce(renameRequest.promise)
    const { result, rerender } = renderHook(
      ({ userId }: { userId: string }) => useProjectsRealtime({ userId }),
      { initialProps: { userId: 'user-a' } }
    )

    await waitFor(() => expect(result.current.projects).toHaveLength(1))
    let rename!: Promise<Project>
    act(() => {
      rename = result.current.renameProject('project-1', 'Renamed')
    })
    const renameOutcome = rename.catch((error) => error)
    await waitFor(() => expect(mockRenameProject).toHaveBeenCalledTimes(1))
    rerender({ userId: 'user-b' })
    expect(result.current.projects).toEqual([])

    await act(async () => {
      renameRequest.resolve({
        ...original,
        name: 'Renamed',
      })
      await renameRequest.promise
    })
    await expect(renameOutcome).resolves.toBeInstanceOf(RealtimeScopeAbortError)
    expect(result.current.projects).toEqual([])
  })

  test('memoizes project and transcript hook results within an epoch', async () => {
    mockFetchProjects.mockResolvedValue([])
    mockFetchTranscripts.mockResolvedValue([])
    const { result, rerender } = renderHook(
      ({ userId }: { userId: string }) => ({
        projects: useProjectsRealtime({ userId }),
        transcripts: useTranscriptsRealtime({ userId }),
      }),
      { initialProps: { userId: 'user-a' } }
    )

    await waitFor(() => {
      expect(result.current.projects.isLoading).toBe(false)
      expect(result.current.transcripts.isLoading).toBe(false)
    })
    const projects = result.current.projects
    const transcripts = result.current.transcripts
    rerender({ userId: 'user-a' })

    expect(result.current.projects).toBe(projects)
    expect(result.current.transcripts).toBe(transcripts)
  })

  test('adds a temporary project immediately and replaces it with the created row', async () => {
    const created = { ...existing, id: '22222222-2222-4222-8222-222222222222', name: 'New' }
    const request = deferred<Project>()
    mockCreateProject.mockReturnValueOnce(request.promise)
    const { result } = renderHook(() =>
      useProjectsRealtime({ userId: 'user-from-session' })
    )

    await waitFor(() => expect(result.current.projects).toEqual([existing]))

    let creation!: Promise<Project>
    act(() => {
      creation = result.current.createProject({ name: ' New ', parent_id: null })
    })
    expect(result.current.projects).toHaveLength(2)
    expect(result.current.projects[1]).toEqual(
      expect.objectContaining({ name: 'New', parent_id: null, user_id: 'user-from-session' })
    )

    await act(async () => {
      request.resolve(created)
      await expect(creation).resolves.toEqual(created)
    })
    expect(mockCreateProject).toHaveBeenCalledWith({
      name: 'New',
      parent_id: null,
    })
    expect(result.current.projects).toEqual([existing, created])
  })

  test('removes the temporary project when creation fails', async () => {
    const error = new Error('create denied')
    mockCreateProject.mockRejectedValueOnce(error)
    const { result } = renderHook(() =>
      useProjectsRealtime({ userId: 'user-from-session' })
    )

    await waitFor(() => expect(result.current.projects).toEqual([existing]))
    const fetchCallsBeforeCreate = mockFetchProjects.mock.calls.length

    await act(async () => {
      await expect(
        result.current.createProject({ name: 'New', parent_id: null })
      ).rejects.toBe(error)
    })

    expect(result.current.projects).toEqual([existing])
    expect(mockFetchProjects).toHaveBeenCalledTimes(fetchCallsBeforeCreate + 1)
  })

  test('rolls an optimistic rename back when the query fails', async () => {
    const error = new Error('rename denied')
    mockRenameProject.mockRejectedValueOnce(error)
    const { result } = renderHook(() =>
      useProjectsRealtime({ userId: 'user-from-session' })
    )

    await waitFor(() => expect(result.current.projects).toEqual([existing]))
    const fetchCallsBeforeRename = mockFetchProjects.mock.calls.length

    await act(async () => {
      await expect(result.current.renameProject(existing.id, 'Changed')).rejects.toBe(error)
    })

    expect(mockRenameProject).toHaveBeenCalledWith(existing.id, 'Changed')
    expect(result.current.projects).toEqual([existing])
    expect(mockFetchProjects).toHaveBeenCalledTimes(fetchCallsBeforeRename + 1)
  })

  test('does not let an older rename success overwrite a newer rename', async () => {
    const firstRequest = deferred<Project>()
    const secondRequest = deferred<Project>()
    mockRenameProject
      .mockReturnValueOnce(firstRequest.promise)
      .mockReturnValueOnce(secondRequest.promise)
    const { result } = renderHook(() =>
      useProjectsRealtime({ userId: 'user-from-session' })
    )

    await waitFor(() => expect(result.current.projects).toEqual([existing]))

    let firstRename!: Promise<Project>
    act(() => {
      firstRename = result.current.renameProject(existing.id, 'First')
    })
    let secondRename!: Promise<Project>
    act(() => {
      secondRename = result.current.renameProject(existing.id, 'Second')
    })

    const secondProject = { ...existing, name: 'Second' }
    await act(async () => {
      secondRequest.resolve(secondProject)
      await expect(secondRename).resolves.toEqual(secondProject)
    })
    expect(result.current.projects).toEqual([secondProject])

    const firstProject = { ...existing, name: 'First' }
    await act(async () => {
      firstRequest.resolve(firstProject)
      await expect(firstRename).resolves.toEqual(firstProject)
    })
    expect(result.current.projects).toEqual([secondProject])
  })

  test('does not roll back or refetch for an older failed rename', async () => {
    const firstRequest = deferred<Project>()
    const secondRequest = deferred<Project>()
    mockRenameProject
      .mockReturnValueOnce(firstRequest.promise)
      .mockReturnValueOnce(secondRequest.promise)
    const { result } = renderHook(() =>
      useProjectsRealtime({ userId: 'user-from-session' })
    )

    await waitFor(() => expect(result.current.projects).toEqual([existing]))
    const fetchCallsBeforeRename = mockFetchProjects.mock.calls.length

    let firstRename!: Promise<Project>
    act(() => {
      firstRename = result.current.renameProject(existing.id, 'First')
    })
    let secondRename!: Promise<Project>
    act(() => {
      secondRename = result.current.renameProject(existing.id, 'Second')
    })

    const secondProject = { ...existing, name: 'Second' }
    await act(async () => {
      secondRequest.resolve(secondProject)
      await expect(secondRename).resolves.toEqual(secondProject)
    })

    const firstError = new Error('first rename failed')
    await act(async () => {
      firstRequest.reject(firstError)
      await expect(firstRename).rejects.toBe(firstError)
    })

    expect(result.current.projects).toEqual([secondProject])
    expect(mockFetchProjects).toHaveBeenCalledTimes(fetchCallsBeforeRename)
  })
})
