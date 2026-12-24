import { beforeEach, describe, expect, test, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'

const useProjectsDataMock = vi.fn()
const useTranscriptsDataMock = vi.fn()

vi.mock('@/lib/projects/ProjectsProvider', () => ({
  useProjectsData: () => useProjectsDataMock(),
  useTranscriptsData: () => useTranscriptsDataMock(),
}))

import { useProjectsLoadState } from '@/lib/projects/useProjectsLoadState'
import { RealtimeScopeAbortError } from '@/lib/supabase/realtime'

function mockData(refetchProjects: () => Promise<void>, refetchTranscripts: () => Promise<void>) {
  useProjectsDataMock.mockReturnValue({
    projectsLoading: false,
    projectError: null,
    refetchProjects,
  })
  useTranscriptsDataMock.mockReturnValue({
    transcriptsLoading: false,
    transcriptError: null,
    refetchTranscripts,
  })
}

describe('useProjectsLoadState', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  test('logs a non-cancellation retry failure', async () => {
    const error = new Error('retry unavailable')
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    mockData(
      vi.fn().mockResolvedValue(undefined),
      vi.fn().mockRejectedValue(error)
    )
    const { result } = renderHook(() => useProjectsLoadState())

    act(() => { void result.current.retry() })

    await waitFor(() => {
      expect(consoleError).toHaveBeenCalledWith(
        '[projects] Failed to retry project data loading:',
        error
      )
    })
    consoleError.mockRestore()
  })

  test('keeps scope cancellation silent', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    mockData(
      vi.fn().mockRejectedValue(new RealtimeScopeAbortError()),
      vi.fn().mockResolvedValue(undefined)
    )
    const { result } = renderHook(() => useProjectsLoadState())

    act(() => { void result.current.retry() })
    await act(async () => {
      await Promise.resolve()
    })

    expect(consoleError).not.toHaveBeenCalled()
    consoleError.mockRestore()
  })

  test('a second click while a retry is under way leaves that read alone', async () => {
    let answer = () => {}
    const refetchProjects = vi.fn().mockResolvedValue(undefined)
    const refetchTranscripts = vi.fn(() => new Promise<void>((resolve) => { answer = resolve }))
    mockData(refetchProjects, refetchTranscripts)
    const { result } = renderHook(() => useProjectsLoadState())

    act(() => { result.current.retry(); result.current.retry() })
    expect(refetchTranscripts).toHaveBeenCalledTimes(1)

    await act(async () => answer())
    act(() => { void result.current.retry() })
    expect(refetchTranscripts).toHaveBeenCalledTimes(2)
    expect(refetchProjects).toHaveBeenCalledTimes(2)
  })
})
