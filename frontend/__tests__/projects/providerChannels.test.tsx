import { beforeEach, describe, expect, type Mock, test, vi } from 'vitest'
import React from 'react'
import { act, render, renderHook, screen, waitFor } from '@testing-library/react'
import {
  ProjectsProvider,
  useProjectsData,
  useTranscriptsData,
} from '@/lib/projects/ProjectsProvider'
import { transcriptsInProject } from '@/core/projects/tree'
import { DeleteProjectRequestError } from '@/lib/projects/delete-client'
import { AuthProvider } from '@/lib/auth/AuthProvider'
import { useListSignals } from '@/lib/supabase/realtime'
import type { Project, Transcript, TranscriptSummary } from '@/contracts/db'
import {
  accessTokenFor,
  resetAuthKitState,
  setAuthKitState,
  workosUser,
} from '@/__mocks__/workos-authkit-nextjs-components'

const TRANSCRIPT_A = '00000000-0000-4000-8000-00000000000a'
const PROJECT_A = '00000000-0000-4000-8000-0000000000a1'
const PROJECT_B = '00000000-0000-4000-8000-0000000000b1'

const transcriptSummary = (overrides: Partial<TranscriptSummary> = {}): TranscriptSummary => ({
  id: TRANSCRIPT_A,
  project_id: null,
  title: 'Transcript A',
  status: 'completed',
  source_object_key: 'user-1/a/audio.webm',
  duration_seconds: 60,
  meeting_date: null,
  created_at: '2026-09-01T00:00:00Z',
  updated_at: '2026-09-01T00:00:00Z',
  ...overrides,
})

const mockRpc = vi.fn()
const mockChannel = vi.fn()
const mockRemoveChannel = vi.fn()
const mockSetAuth = vi.fn()
const mockFetchProjects = vi.fn()
const mockFetchTranscripts = vi.fn()
const mockDeleteProjectRequest = vi.fn()
type FakeChannel = {
  topic: string
  on: Mock
  subscribe: Mock
}
const mockActiveChannels: FakeChannel[] = []
// Our user id that current_user_id() resolves the signed-in WorkOS user to.
let mockCurrentAppUserId: string | null = null

function signInAs(appUserId: string) {
  mockCurrentAppUserId = appUserId
  // A sign-in writes the account cookie with the session (account-marker.ts).
  document.cookie = `olivetti-account=${appUserId}; path=/`
  setAuthKitState({ user: workosUser(`workos-${appUserId}`) })
}

vi.mock('@/lib/supabase/queries', () => ({
  fetchProjects: () => mockFetchProjects(),
  fetchTranscriptSummaries: () => mockFetchTranscripts(),
  createProject: vi.fn(),
  renameProject: vi.fn(),
  moveTranscripts: vi.fn(),
  returnTranscriptsToProject: vi.fn(),
  deleteTranscript: vi.fn(),
}))

vi.mock('@/lib/projects/delete-client', async () => ({
  ...(await vi.importActual('@/lib/projects/delete-client')),
  deleteProjectRequest: (...args: unknown[]) => mockDeleteProjectRequest(...args),
}))

vi.mock('@/infra/supabase/client', () => ({
  createClient: () => ({
    rpc: mockRpc,
    channel: mockChannel,
    removeChannel: mockRemoveChannel,
    getChannels: () => mockActiveChannels,
    realtime: { setAuth: mockSetAuth, disconnect: vi.fn() },
  }),
}))

function AppProviders({ children }: { children: React.ReactNode }) {
  return (
    <AuthProvider>
      <ProjectsProvider>{children}</ProjectsProvider>
    </AuthProvider>
  )
}

function Consumer() {
  const data = useProjectsData()
  return (
    <div>
      <span data-testid="projects-loading">{String(data.projectsLoading)}</span>
      <span data-testid="project-ids">{data.projects.map((project) => project.id).join(',')}</span>
    </div>
  )
}

function MutationConsumer() {
  const data = useProjectsData()
  return (
    <div>
      <span data-testid="mutation-project-ids">
        {data.projects.map((project) => project.id).join(',')}
      </span>
      <button type="button" onClick={() => data.mutateProjects(() => [])}>
        Remove locally
      </button>
      <button
        type="button"
        onClick={() => { void data.refetchProjects().catch(() => undefined) }}
      >
        Refetch
      </button>
    </div>
  )
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

function project(id: string, userId: string): Project {
  return {
    id,
    user_id: userId,
    parent_id: null,
    name: id,
    deleting_at: null,
    created_at: '2026-09-01T00:00:00Z',
    updated_at: '2026-09-01T00:00:00Z',
  }
}

const TOPIC = 'projects-v1:user-a'

/** Every channel opened on user A's topic, oldest first, with ways to drive it. */
function openedChannels() {
  return mockChannel.mock.calls.flatMap(([topic], index) => {
    if (topic !== TOPIC) return []
    const channel: FakeChannel = mockChannel.mock.results[index].value
    return [{
      channel,
      signal: (table: string) => act(() => channel.on.mock.calls[0][2]({ payload: { table } })),
      status: (status: string) => act(() => {
        // The library forgets a channel before reporting it closed.
        if (status === 'CLOSED') mockActiveChannels.splice(mockActiveChannels.indexOf(channel), 1)
        channel.subscribe.mock.calls[0][0](status)
      }),
    }]
  })
}

async function openedChannel() {
  await waitFor(() => expect(openedChannels()).toHaveLength(1))
  return openedChannels()[0]
}

function listReloads() {
  const lists = {
    projects: { requestReload: vi.fn(), poll: vi.fn() },
    transcripts: { requestReload: vi.fn(), poll: vi.fn() },
  }
  return lists
}

beforeEach(() => {
  vi.clearAllMocks()
  mockFetchProjects.mockResolvedValue([])
  mockFetchTranscripts.mockResolvedValue([])
  mockSetAuth.mockResolvedValue(undefined)
  mockActiveChannels.length = 0
  resetAuthKitState()
  mockCurrentAppUserId = null
  mockRpc.mockImplementation(async (name: string) =>
    name === 'current_user_id'
      ? { data: mockCurrentAppUserId, error: null }
      : { data: null, error: null }
  )
  mockChannel.mockImplementation((topic: string) => {
    const realtimeTopic = `realtime:${topic}`
    const existing = mockActiveChannels.find((candidate) => candidate.topic === realtimeTopic)
    if (existing) return existing

    let channel: FakeChannel
    channel = {
      topic: realtimeTopic,
      on: vi.fn(() => channel),
      subscribe: vi.fn(() => channel),
    }
    mockActiveChannels.push(channel)
    return channel
  })
  mockRemoveChannel.mockImplementation(async (channel: FakeChannel) => {
    const index = mockActiveChannels.indexOf(channel)
    if (index !== -1) mockActiveChannels.splice(index, 1)
    return 'ok'
  })
})

describe('ProjectsProvider realtime ownership', () => {
  test('opens one private channel for both lists', async () => {
    signInAs('user-a')

    render(
      <AppProviders>
        <Consumer />
        <Consumer />
      </AppProviders>
    )

    const { channel } = await openedChannel()
    expect(mockChannel).toHaveBeenCalledTimes(1)
    expect(mockChannel).toHaveBeenCalledWith(TOPIC, { config: { private: true } })
    expect(channel.on).toHaveBeenCalledTimes(1)
    expect(channel.on).toHaveBeenCalledWith('broadcast', { event: 'changed' }, expect.any(Function))
    expect(mockRpc.mock.calls.filter(([name]) => name === 'current_user_id')).toHaveLength(1)
    expect(mockSetAuth).toHaveBeenCalledTimes(2)
    expect(mockSetAuth).toHaveBeenNthCalledWith(1, accessTokenFor('workos-user-a'))
    expect(mockSetAuth).toHaveBeenNthCalledWith(2)
  })

  test('waits for same-topic removal before installing a fresh A lifecycle', async () => {
    const delayedRemoval = deferred<'ok' | 'timed out'>()
    let firstA: FakeChannel | undefined
    mockRemoveChannel.mockImplementation((channel: FakeChannel) => {
      const remove = (result: 'ok' | 'timed out') => {
        const index = mockActiveChannels.indexOf(channel)
        if (index !== -1) mockActiveChannels.splice(index, 1)
        return result
      }
      if (channel === firstA) return delayedRemoval.promise.then(remove)
      return Promise.resolve(remove('ok'))
    })
    const lists = listReloads()
    const { rerender, unmount } = renderHook(
      ({ userId }: { userId: string }) => useListSignals(userId, lists),
      { initialProps: { userId: 'user-a' } }
    )

    await waitFor(() => {
      expect(mockActiveChannels.some((channel) => channel.topic === 'realtime:projects-v1:user-a')).toBe(true)
    })
    firstA = mockActiveChannels.find(
      (channel) => channel.topic === 'realtime:projects-v1:user-a'
    )
    rerender({ userId: 'user-b' })
    await waitFor(() => {
      expect(mockActiveChannels.some((channel) => channel.topic === 'realtime:projects-v1:user-b')).toBe(true)
    })
    rerender({ userId: 'user-a' })

    await waitFor(() => expect(mockRemoveChannel).toHaveBeenCalledWith(firstA))
    expect(
      mockChannel.mock.calls.filter(([topic]) => topic === 'projects-v1:user-a')
    ).toHaveLength(1)

    await act(async () => {
      delayedRemoval.resolve('timed out')
      await delayedRemoval.promise
    })

    await waitFor(() => {
      expect(
        mockChannel.mock.calls.filter(([topic]) => topic === 'projects-v1:user-a')
      ).toHaveLength(2)
    })
    const secondA = mockActiveChannels.find(
      (channel) => channel.topic === 'realtime:projects-v1:user-a'
    )
    expect(secondA).toBeDefined()
    expect(secondA).not.toBe(firstA)
    unmount()
    await waitFor(() => expect(mockActiveChannels).toHaveLength(0))
  })

  test('polls until a channel that would not go away is removed, then opens a new one', async () => {
    const lists = listReloads()
    const first = renderHook(() => useListSignals('user-a', lists))
    const stuck = (await openedChannel()).channel
    mockRemoveChannel.mockResolvedValue('error')
    first.unmount()
    await waitFor(() => expect(mockRemoveChannel).toHaveBeenCalledWith(stuck))

    vi.useFakeTimers()
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { result, unmount } = renderHook(() => useListSignals('user-a', lists))
    try {
      await act(async () => { await vi.advanceTimersByTimeAsync(20_000) })
      // Never reused, and told once however many tries it takes.
      expect(openedChannels()).toHaveLength(1)
      expect(stuck.subscribe).toHaveBeenCalledTimes(1)
      expect(errorSpy).toHaveBeenCalledTimes(1)
      expect(result.current).toBe('disconnected')
      expect(lists.projects.poll).toHaveBeenCalledTimes(4)
      expect(lists.transcripts.poll).toHaveBeenCalledTimes(4)

      mockRemoveChannel.mockImplementation(async (channel: FakeChannel) => {
        mockActiveChannels.splice(mockActiveChannels.indexOf(channel), 1)
        return 'ok'
      })
      await act(async () => { await vi.advanceTimersByTimeAsync(10_000) })
      expect(openedChannels()).toHaveLength(2)
      openedChannels()[1].status('SUBSCRIBED')
      expect(result.current).toBe('connected')

      lists.projects.poll.mockClear()
      await act(async () => { await vi.advanceTimersByTimeAsync(20_000) })
      expect(lists.projects.poll).not.toHaveBeenCalled()
      expect(openedChannels()).toHaveLength(2)
    } finally {
      unmount()
      errorSpy.mockRestore()
      vi.useRealTimers()
    }
  })

  test('goes amber, then red five seconds into an outage, however often it fails', async () => {
    const lists = listReloads()
    const { result, unmount } = renderHook(() => useListSignals('user-a', lists))
    const { status } = await openedChannel()
    vi.useFakeTimers()
    try {
      status('SUBSCRIBED')
      expect(result.current).toBe('connected')
      expect(lists.projects.requestReload.mock.calls).toEqual([['connected']])
      expect(lists.transcripts.requestReload.mock.calls).toEqual([['connected']])

      status('CHANNEL_ERROR')
      expect(result.current).toBe('connecting')
      for (const failure of ['TIMED_OUT', 'CHANNEL_ERROR', 'TIMED_OUT', 'CHANNEL_ERROR']) {
        act(() => { vi.advanceTimersByTime(1000) })
        status(failure)
      }
      expect(result.current).toBe('connecting')
      expect(lists.projects.poll).not.toHaveBeenCalled()
      act(() => { vi.advanceTimersByTime(1000) })
      expect(result.current).toBe('disconnected')
      expect(lists.projects.poll).toHaveBeenCalledTimes(1)
      status('CHANNEL_ERROR')
      expect(result.current).toBe('disconnected')

      // The library rejoins the same channel by itself.
      status('SUBSCRIBED')
      expect(result.current).toBe('connected')
      expect(openedChannels()).toHaveLength(1)
      expect(lists.projects.requestReload).toHaveBeenCalledTimes(2)
      act(() => { vi.advanceTimersByTime(20_000) })
      expect(lists.projects.poll).toHaveBeenCalledTimes(1)
    } finally {
      unmount()
      vi.useRealTimers()
    }
  })

  test('keeps reopening a channel the server closes, without giving up', async () => {
    const lists = listReloads()
    const { result, unmount } = renderHook(() => useListSignals('user-a', lists))
    await openedChannel()
    vi.useFakeTimers()
    try {
      openedChannels()[0].status('SUBSCRIBED')
      const delays = [1000, 2000, 5000, 10_000, 10_000, 10_000, 10_000]
      for (const [index, delay] of delays.entries()) {
        openedChannels()[index].status('CLOSED')
        await act(async () => { await vi.advanceTimersByTimeAsync(delay - 1) })
        expect(openedChannels()).toHaveLength(index + 1)
        await act(async () => { await vi.advanceTimersByTimeAsync(1) })
        expect(openedChannels()).toHaveLength(index + 2)
      }
      expect(result.current).toBe('disconnected')
      expect(lists.transcripts.poll).toHaveBeenCalledTimes(9)

      // A replaced channel has no say any more.
      openedChannels()[0].status('SUBSCRIBED')
      openedChannels()[0].signal('projects')
      expect(result.current).toBe('disconnected')
      expect(lists.projects.requestReload).toHaveBeenCalledTimes(1)
      openedChannels()[7].status('SUBSCRIBED')
      expect(result.current).toBe('connected')
      expect(lists.projects.requestReload).toHaveBeenCalledTimes(2)
    } finally {
      unmount()
      vi.useRealTimers()
    }
  })

  test('keeps trying when the channel cannot be set up', async () => {
    vi.useFakeTimers()
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    mockSetAuth.mockRejectedValue(new Error('no token'))
    const lists = listReloads()
    const { result, unmount } = renderHook(() => useListSignals('user-a', lists))
    try {
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
      expect(mockSetAuth.mock.calls.length).toBeGreaterThan(6)
      expect(errorSpy).toHaveBeenCalledTimes(1)
      expect(lists.projects.poll).toHaveBeenCalledTimes(12)
      mockSetAuth.mockResolvedValue(undefined)
      await act(async () => { await vi.advanceTimersByTimeAsync(10_000) })
      openedChannels()[0].status('SUBSCRIBED')
      expect(result.current).toBe('connected')
    } finally {
      unmount()
      errorSpy.mockRestore()
      vi.useRealTimers()
    }
  })

  test('falls back to polling when the first connection never comes', async () => {
    vi.useFakeTimers()
    const token = deferred<void>()
    mockSetAuth.mockReturnValue(token.promise)
    const lists = listReloads()
    const { result, unmount } = renderHook(() => useListSignals('user-a', lists))
    try {
      await act(async () => { await vi.advanceTimersByTimeAsync(4999) })
      expect(result.current).toBe('connecting')
      expect(lists.projects.poll).not.toHaveBeenCalled()
      await act(async () => { await vi.advanceTimersByTimeAsync(5001) })
      expect(result.current).toBe('disconnected')
      expect(lists.projects.poll).toHaveBeenCalledTimes(2)
      expect(lists.transcripts.poll).toHaveBeenCalledTimes(2)

      await act(async () => {
        token.resolve()
        await token.promise
      })
      openedChannels()[0].status('SUBSCRIBED')
      expect(result.current).toBe('connected')
      await act(async () => { await vi.advanceTimersByTimeAsync(20_000) })
      expect(lists.projects.poll).toHaveBeenCalledTimes(2)
    } finally {
      token.resolve()
      unmount()
      vi.useRealTimers()
    }
  })

  test('coming back to the tab reads both lists, in case a signal was lost', async () => {
    const lists = listReloads()
    const { unmount } = renderHook(() => useListSignals('user-a', lists))
    const { status } = await openedChannel()
    status('SUBSCRIBED')

    act(() => { window.dispatchEvent(new Event('focus')) })
    expect(lists.projects.poll).toHaveBeenCalledTimes(1)
    expect(lists.transcripts.poll).toHaveBeenCalledTimes(1)

    unmount()
    window.dispatchEvent(new Event('focus'))
    expect(lists.projects.poll).toHaveBeenCalledTimes(1)
  })

  test('does nothing more after unmount', async () => {
    const lists = listReloads()
    const { unmount } = renderHook(() => useListSignals('user-a', lists))
    await openedChannel()
    vi.useFakeTimers()
    try {
      const { signal, status } = openedChannels()[0]
      status('CLOSED')
      unmount()
      status('SUBSCRIBED')
      signal('projects')
      await vi.advanceTimersByTimeAsync(60_000)
      expect(openedChannels()).toHaveLength(1)
      expect(lists.projects.requestReload).not.toHaveBeenCalled()
      expect(lists.projects.poll).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  test('owns exactly one private channel through Strict Mode effect replay', async () => {
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <React.StrictMode>{children}</React.StrictMode>
    )
    const lists = listReloads()
    const { unmount } = renderHook(
      () => useListSignals('user-a', lists),
      { wrapper }
    )

    await waitFor(() => {
      expect(
        mockActiveChannels.filter((channel) => channel.topic === 'realtime:projects-v1:user-a')
      ).toHaveLength(1)
    })
    expect(
      mockChannel.mock.calls.filter(([topic]) => topic === 'projects-v1:user-a')
    ).toHaveLength(1)

    unmount()
    await waitFor(() => expect(mockActiveChannels).toHaveLength(0))
  })

  test('does not remount app content when auth resolves', async () => {
    signInAs('user-a')
    const onMount = vi.fn()

    function MountProbe() {
      React.useEffect(() => {
        onMount()
      }, [])
      return null
    }

    render(
      <AppProviders>
        <MountProbe />
        <Consumer />
      </AppProviders>
    )

    await openedChannel()
    expect(onMount).toHaveBeenCalledTimes(1)
  })

  test('does not fetch or open channels while signed out', async () => {
    render(
      <AppProviders>
        <Consumer />
      </AppProviders>
    )

    await waitFor(() => {
      expect(screen.getByTestId('projects-loading')).toHaveTextContent('false')
    })
    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockFetchProjects).not.toHaveBeenCalled()
    expect(mockFetchTranscripts).not.toHaveBeenCalled()
    expect(mockChannel).not.toHaveBeenCalled()
  })

  test('never loads the next account’s data when another tab switches accounts', async () => {
    signInAs('user-a')
    mockFetchProjects.mockResolvedValue([project('project-a', 'user-a')])

    render(
      <AppProviders>
        <Consumer />
      </AppProviders>
    )

    await waitFor(() => {
      expect(screen.getByTestId('project-ids')).toHaveTextContent('project-a')
    })

    const fetches = mockFetchProjects.mock.calls.length
    mockFetchProjects.mockResolvedValue([project('project-b', 'user-b')])
    await act(async () => {
      signInAs('user-b')
    })

    // The page stopped as A (AccountChangedScreen covers it): B is never fetched.
    await act(async () => {})
    expect(mockFetchProjects).toHaveBeenCalledTimes(fetches)
    expect(screen.getByTestId('project-ids')).not.toHaveTextContent('project-b')
  })

  test('derived project lists follow a realtime move in the shared transcript list', async () => {
    signInAs('user-a')
    const transcript = transcriptSummary({ project_id: PROJECT_A })
    mockFetchTranscripts.mockResolvedValue([transcript])

    function ProjectTranscripts({ projectId }: { projectId: string }) {
      const { transcripts } = useTranscriptsData()
      return (
        <span data-testid={projectId}>
          {transcriptsInProject(transcripts, projectId)
            .map((item) => item.id)
            .join(',')}
        </span>
      )
    }

    render(
      <AppProviders>
        <ProjectTranscripts projectId={PROJECT_A} />
        <ProjectTranscripts projectId={PROJECT_B} />
      </AppProviders>
    )

    await waitFor(() => {
      expect(screen.getByTestId(PROJECT_A)).toHaveTextContent(TRANSCRIPT_A)
    })

    mockFetchTranscripts.mockResolvedValue([{ ...transcript, project_id: PROJECT_B }])
    ;(await openedChannel()).signal('transcripts')

    await waitFor(() => {
      expect(screen.getByTestId(PROJECT_B)).toHaveTextContent(TRANSCRIPT_A)
    })
    expect(screen.getByTestId(PROJECT_A)).toBeEmptyDOMElement()
  })

  test('reloads only the list a signal names', async () => {
    signInAs('user-a')

    render(
      <AppProviders>
        <Consumer />
      </AppProviders>
    )

    const { signal } = await openedChannel()
    await waitFor(() => expect(screen.getByTestId('projects-loading')).toHaveTextContent('false'))
    mockFetchProjects.mockClear()
    mockFetchTranscripts.mockClear()

    signal('transcripts')
    await waitFor(() => expect(mockFetchTranscripts).toHaveBeenCalledTimes(1))
    expect(mockFetchProjects).not.toHaveBeenCalled()

    signal('projects')
    await waitFor(() => expect(mockFetchProjects).toHaveBeenCalledTimes(1))
    expect(mockFetchTranscripts).toHaveBeenCalledTimes(1)

    signal('jobs')
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)) })
    expect(mockFetchProjects).toHaveBeenCalledTimes(1)
    expect(mockFetchTranscripts).toHaveBeenCalledTimes(1)
  })

  test('a snapshot from before a delete signal is replaced by the next read', async () => {
    const preDeleteFetch = deferred<Project[]>()
    const postDeleteFetch = deferred<Project[]>()
    signInAs('user-a')
    mockFetchProjects
      .mockReset()
      .mockReturnValueOnce(preDeleteFetch.promise)
      .mockReturnValueOnce(postDeleteFetch.promise)

    render(
      <AppProviders>
        <Consumer />
      </AppProviders>
    )

    const { signal } = await openedChannel()
    await waitFor(() => expect(mockFetchProjects).toHaveBeenCalledTimes(1))

    signal('projects')
    expect(mockFetchProjects).toHaveBeenCalledTimes(1)

    await act(async () => {
      preDeleteFetch.resolve([project('deleted-project', 'user-a')])
      await preDeleteFetch.promise
    })
    expect(screen.getByTestId('project-ids')).toHaveTextContent('deleted-project')
    await waitFor(() => expect(mockFetchProjects).toHaveBeenCalledTimes(2))

    await act(async () => {
      postDeleteFetch.resolve([])
      await postDeleteFetch.promise
    })
    expect(screen.getByTestId('project-ids')).toBeEmptyDOMElement()
  })

  test('provider-exposed mutation invalidates an already-running snapshot', async () => {
    vi.useFakeTimers()
    const staleFetch = deferred<Project[]>()
    const reconciliation = deferred<Project[]>()
    signInAs('user-a')
    mockFetchProjects.mockResolvedValueOnce([project('project-a', 'user-a')])

    const { unmount } = render(
      <AppProviders>
        <MutationConsumer />
      </AppProviders>
    )

    try {
      await waitFor(() => {
        expect(screen.getByTestId('mutation-project-ids')).toHaveTextContent('project-a')
      })
      mockFetchProjects
        .mockReset()
        .mockReturnValueOnce(staleFetch.promise)
        .mockReturnValueOnce(reconciliation.promise)

      act(() => screen.getByRole('button', { name: 'Refetch' }).click())
      expect(mockFetchProjects).toHaveBeenCalledTimes(1)
      act(() => screen.getByRole('button', { name: 'Remove locally' }).click())
      expect(screen.getByTestId('mutation-project-ids')).toBeEmptyDOMElement()

      await act(async () => {
        staleFetch.resolve([project('project-a', 'user-a')])
        await staleFetch.promise
      })
      expect(screen.getByTestId('mutation-project-ids')).toBeEmptyDOMElement()

      await act(async () => {
        vi.advanceTimersByTime(250)
        await Promise.resolve()
      })
      expect(mockFetchProjects).toHaveBeenCalledTimes(2)

      await act(async () => {
        reconciliation.resolve([])
        await reconciliation.promise
      })
      expect(screen.getByTestId('mutation-project-ids')).toBeEmptyDOMElement()
    } finally {
      unmount()
      vi.useRealTimers()
    }
  })

  test('combines a burst of signals into one reload', async () => {
    signInAs('user-a')

    render(
      <AppProviders>
        <Consumer />
      </AppProviders>
    )

    const { signal } = await openedChannel()
    await waitFor(() => expect(screen.getByTestId('projects-loading')).toHaveTextContent('false'))
    mockFetchTranscripts.mockClear()
    for (let index = 0; index < 5; index += 1) signal('transcripts')

    await waitFor(() => expect(mockFetchTranscripts).toHaveBeenCalledTimes(1))
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)) })
    expect(mockFetchTranscripts).toHaveBeenCalledTimes(1)
  })

  test('reads each list once more on every connect', async () => {
    signInAs('user-a')

    render(
      <AppProviders>
        <Consumer />
      </AppProviders>
    )

    const { status } = await openedChannel()
    await waitFor(() => expect(screen.getByTestId('projects-loading')).toHaveTextContent('false'))
    expect(mockFetchProjects).toHaveBeenCalledTimes(1)
    expect(mockFetchTranscripts).toHaveBeenCalledTimes(1)

    for (const reads of [2, 3]) {
      status('SUBSCRIBED')
      await waitFor(() => expect(mockFetchProjects).toHaveBeenCalledTimes(reads))
      expect(mockFetchTranscripts).toHaveBeenCalledTimes(reads)
    }
  })

  test('isolates project and transcript consumers while mixed consumers follow both', async () => {
    signInAs('user-a')
    mockFetchProjects.mockResolvedValue([project('project-a', 'user-a')])
    mockFetchTranscripts.mockResolvedValue([transcriptSummary()])
    const projectRenders: number[] = []
    const transcriptRenders: number[] = []
    const mixedRenders: number[] = []

    function ProjectOnly() {
      const { projects } = useProjectsData()
      React.useEffect(() => { projectRenders.push(projects.length) })
      return <span data-testid="isolated-project">{projects[0]?.name}</span>
    }

    function TranscriptOnly() {
      const { transcripts } = useTranscriptsData()
      React.useEffect(() => { transcriptRenders.push(transcripts.length) })
      return <span data-testid="isolated-transcript">{transcripts[0]?.id}</span>
    }

    function Mixed() {
      const { projects } = useProjectsData()
      const { transcripts } = useTranscriptsData()
      React.useEffect(() => { mixedRenders.push(projects.length + transcripts.length) })
      return <span>{projects.length + transcripts.length}</span>
    }

    const view = render(
      <AppProviders>
        <ProjectOnly />
        <TranscriptOnly />
        <Mixed />
      </AppProviders>
    )
    await waitFor(() => expect(screen.getByTestId('isolated-project')).toHaveTextContent('project-a'))
    await waitFor(() => expect(screen.getByTestId('isolated-transcript')).toHaveTextContent(TRANSCRIPT_A))
    const { signal } = await openedChannel()

    vi.useFakeTimers()
    try {
      const counts = () => [projectRenders.length, transcriptRenders.length, mixedRenders.length]
      const renderedBy = async (table: string) => {
        const before = counts()
        signal(table)
        await act(async () => { await vi.advanceTimersByTimeAsync(250) })
        return counts().map((count, index) => count - before[index])
      }

      mockFetchProjects.mockResolvedValue([{ ...project('project-a', 'user-a'), name: 'Updated project' }])
      expect(await renderedBy('projects')).toEqual([1, 0, 1])
      mockFetchTranscripts.mockResolvedValue([transcriptSummary({ title: 'Updated transcript' })])
      expect(await renderedBy('transcripts')).toEqual([0, 1, 1])
    } finally {
      view.unmount()
      vi.useRealTimers()
    }
  })

  test('profiles realistic initial, reconciliation, realtime, and polling traffic', async () => {
    signInAs('user-a')
    const projects = Array.from({ length: 250 }, (_, index) =>
      project(`project-${index}`, 'user-a')
    )
    const transcripts: Transcript[] = Array.from({ length: 2000 }, (_, index) => ({
      id: `transcript-${index}`,
      user_id: 'user-a',
      project_id: `project-${index % 250}`,
      title: `Transcript ${index}`,
      status: 'completed',
      source_object_key: null,
      capture_source: null,
      upload_intent_id: null,
      engine: 'deepgram',
      model: null, engine_model: null,
      language: 'en',
      detect_speakers: true,
      keep_filler_words: true,
      mask_profanity: false,
      key_terms: [],
      duration_seconds: 60,
      meeting_date: null,
      waveform_object_key: null,
      waveform_status: 'skipped',
      waveform_points_per_second: null,
      waveform_version: null,
      waveform_retries: 0,
      created_at: '2026-09-01T00:00:00Z',
      updated_at: '2026-09-01T00:00:00Z',
    }))
    mockFetchProjects.mockResolvedValue(projects)
    mockFetchTranscripts.mockResolvedValue(transcripts)
    const projectCommits: number[] = []
    const transcriptCommits: number[] = []
    const projectRenders: number[] = []

    function LargeProjectConsumer() {
      const data = useProjectsData()
      React.useEffect(() => { projectRenders.push(data.projects.length) })
      return <span data-testid="large-project-count">{data.projects.length}:{data.projects[0]?.name}</span>
    }

    function LargeTranscriptConsumer() {
      const data = useTranscriptsData()
      return <span data-testid="large-transcript-count">{data.transcripts.length}</span>
    }

    const { unmount } = render(
      <AppProviders>
        <React.Profiler id="large-projects" onRender={(_id, _phase, duration) => projectCommits.push(duration)}>
          <LargeProjectConsumer />
        </React.Profiler>
        <React.Profiler id="large-transcripts" onRender={(_id, _phase, duration) => transcriptCommits.push(duration)}>
          <LargeTranscriptConsumer />
        </React.Profiler>
      </AppProviders>
    )

    await waitFor(() => expect(screen.getByTestId('large-project-count')).toHaveTextContent('250:project-0'))
    expect(screen.getByTestId('large-transcript-count')).toHaveTextContent('2000')
    expect(mockFetchProjects).toHaveBeenCalledTimes(1)
    expect(mockFetchTranscripts).toHaveBeenCalledTimes(1)
    expect(projectCommits).toHaveLength(1)
    expect(transcriptCommits).toHaveLength(1)

    const { signal, status } = await openedChannel()
    vi.useFakeTimers()
    try {
      const rendersBeforeSignal = projectRenders.length
      mockFetchProjects.mockResolvedValue([{ ...projects[0], name: 'Updated project' }, ...projects.slice(1)])
      signal('projects')
      await act(async () => { await vi.advanceTimersByTimeAsync(250) })
      expect(screen.getByTestId('large-project-count')).toHaveTextContent('Updated project')
      expect(projectRenders.length - rendersBeforeSignal).toBe(1)
      expect(mockFetchTranscripts).toHaveBeenCalledTimes(1)

      mockFetchProjects.mockClear()
      mockFetchTranscripts.mockClear()
      await act(async () => status('SUBSCRIBED'))
      expect(mockFetchProjects).toHaveBeenCalledTimes(1)
      expect(mockFetchTranscripts).toHaveBeenCalledTimes(1)

      status('TIMED_OUT')
      await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
      expect(mockFetchProjects).toHaveBeenCalledTimes(2)
      expect(mockFetchTranscripts).toHaveBeenCalledTimes(2)
    } finally {
      unmount()
      vi.useRealTimers()
    }
  })
})

describe('deleting a project', () => {
  const parent = project('parent', 'user-a')
  const child = { ...project('child', 'user-a'), parent_id: 'parent' }
  const other = project('other', 'user-a')
  const inChild = transcriptSummary({ id: 'in-child', project_id: 'child' })
  const elsewhere = transcriptSummary({ id: 'elsewhere', project_id: 'other' })
  const unfiled = transcriptSummary({ id: 'unfiled' })

  async function loaded() {
    signInAs('user-a')
    mockFetchProjects.mockResolvedValue([parent, child, other])
    mockFetchTranscripts.mockResolvedValue([inChild, elsewhere, unfiled])
    const view = renderHook(
      () => ({ ...useProjectsData(), ...useTranscriptsData() }),
      { wrapper: AppProviders }
    )
    await waitFor(() => expect(view.result.current.projects).toHaveLength(3))
    await waitFor(() => expect(view.result.current.transcripts).toHaveLength(3))
    mockFetchProjects.mockClear()
    mockFetchTranscripts.mockClear()
    return view
  }
  const ids = (rows: { id: string }[]) => rows.map((row) => row.id)

  test.each([
    ['succeeds', () => Promise.resolve()],
    ['finds it gone already', () => Promise.reject(new DeleteProjectRequestError(404, { stage: 'begin', error: 'Gone', gone: true }))],
  ])('takes the branch out of both lists at once when it %s, and reads both again', async (_, answer) => {
    const { result } = await loaded()
    // Reads that never answer: what is shown is the provider's own doing.
    mockFetchProjects.mockReturnValue(new Promise(() => {}))
    mockFetchTranscripts.mockReturnValue(new Promise(() => {}))
    mockDeleteProjectRequest.mockImplementationOnce(answer)

    await act(() => result.current.deleteProject(parent))

    expect(mockDeleteProjectRequest).toHaveBeenCalledWith('parent', 'user-a')
    expect(ids(result.current.projects)).toEqual(['other'])
    expect(ids(result.current.transcripts)).toEqual(['elsewhere', 'unfiled'])
    expect(mockFetchProjects).toHaveBeenCalledTimes(1)
    expect(mockFetchTranscripts).toHaveBeenCalledTimes(1)
  })

  test('reads both lists again after a failure, and passes it on', async () => {
    const { result } = await loaded()
    const marked = { ...parent, deleting_at: '2026-09-02T00:00:00Z' }
    mockFetchProjects.mockResolvedValue([marked, child, other])
    mockFetchTranscripts.mockResolvedValue([elsewhere, unfiled])
    mockDeleteProjectRequest.mockRejectedValueOnce(new Error('offline'))

    await act(async () => {
      await expect(result.current.deleteProject(parent)).rejects.toThrow('offline')
    })

    await waitFor(() => expect(result.current.projects[0].deleting_at).not.toBeNull())
    expect(ids(result.current.transcripts)).toEqual(['elsewhere', 'unfiled'])
  })
})
