import React, { startTransition } from 'react'
import { act, render, renderHook, waitFor } from '@testing-library/react'
import {
  RealtimeScopeAbortError,
  runBackgroundRealtimeRefetch,
  useLiveList,
} from '@/lib/supabase/realtime'

type Row = {
  id: string
  title: string
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('useLiveList', () => {
  beforeEach(() => {
    jest.useRealTimers()
    jest.clearAllMocks()
  })

  test('retains settled data without returning to loading during a refetch', async () => {
    const refresh = deferred<Row[]>()
    const fetchFn = jest
      .fn()
      .mockResolvedValueOnce([{ id: 'old', title: 'Old transcript' }])
      .mockReturnValueOnce(refresh.promise)

    const { result } = renderHook(() =>
      useLiveList<Row>(fetchFn)
    )

    await waitFor(() => {
      expect(result.current.data).toEqual([{ id: 'old', title: 'Old transcript' }])
      expect(result.current.isLoading).toBe(false)
    })

    act(() => {
      void result.current.refetch()
    })

    expect(result.current.isLoading).toBe(false)
    expect(result.current.data).toEqual([{ id: 'old', title: 'Old transcript' }])

    await act(async () => {
      refresh.resolve([{ id: 'new', title: 'New transcript' }])
      await refresh.promise
    })

    expect(result.current.data).toEqual([{ id: 'new', title: 'New transcript' }])
  })

  test('a reload that finds nothing changed keeps the same list', async () => {
    const rows = () => [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }]
    const fetchFn = jest.fn().mockImplementation(async () => rows())
    const { result } = renderHook(() => useLiveList<Row>(fetchFn))
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    const held = result.current.data

    await act(() => result.current.refetch())
    expect(fetchFn).toHaveBeenCalledTimes(2)
    expect(result.current.data).toBe(held)

    fetchFn.mockResolvedValueOnce([rows()[0], { id: 'b', title: 'Renamed' }])
    await act(() => result.current.refetch())
    expect(result.current.data[0]).toBe(held[0])
    expect(result.current.data[1]).toEqual({ id: 'b', title: 'Renamed' })
  })

  test('does not refetch an optimistic mutation before its write settles', async () => {
    jest.useFakeTimers()
    const preWriteFetch = deferred<Row[]>()
    const postWriteFetch = deferred<Row[]>()
    const fetchFn = jest
      .fn()
      .mockResolvedValueOnce([{ id: 'row', title: 'Old title' }])
      .mockReturnValueOnce(preWriteFetch.promise)
      .mockReturnValueOnce(postWriteFetch.promise)
    const { result } = renderHook(() => useLiveList<Row>(fetchFn))

    await act(async () => {
      await Promise.resolve()
    })
    expect(result.current.data).toEqual([{ id: 'row', title: 'Old title' }])

    let olderRefetch!: Promise<void>
    act(() => {
      olderRefetch = result.current.refetch()
    })
    expect(fetchFn).toHaveBeenCalledTimes(2)

    let settleOptimistic!: () => void
    act(() => {
      settleOptimistic = result.current.mutateOptimistically([
        { id: 'row', title: 'Optimistic title' },
      ])
    })
    act(() => {
      result.current.reloads.requestReload('signal')
    })
    await act(async () => {
      preWriteFetch.resolve([{ id: 'row', title: 'Old title' }])
      await preWriteFetch.promise
    })
    expect(result.current.data).toEqual([{ id: 'row', title: 'Optimistic title' }])

    await act(async () => {
      jest.advanceTimersByTime(2000)
      await Promise.resolve()
    })
    expect(fetchFn).toHaveBeenCalledTimes(2)

    let settledRefetch!: Promise<void>
    act(() => {
      settleOptimistic()
      settledRefetch = result.current.refetch()
    })
    expect(fetchFn).toHaveBeenCalledTimes(3)
    await act(async () => {
      postWriteFetch.resolve([
        { id: 'row', title: 'Saved title' },
        { id: 'live', title: 'Added elsewhere' },
      ])
      await Promise.all([postWriteFetch.promise, olderRefetch, settledRefetch])
    })
    expect(result.current.data).toEqual([
      { id: 'row', title: 'Saved title' },
      { id: 'live', title: 'Added elsewhere' },
    ])
    jest.useRealTimers()
  })

  test('starts explicit refetch after the active fetch and keeps its caller pending', async () => {
    const olderFetch = deferred<Row[]>()
    const newerFetch = deferred<Row[]>()
    const fetchFn = jest
      .fn()
      .mockReturnValueOnce(olderFetch.promise)
      .mockReturnValueOnce(newerFetch.promise)

    const { result } = renderHook(() =>
      useLiveList<Row>(fetchFn)
    )

    await waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1))
    let refetchSettled = false
    let refetchPromise!: Promise<void>
    act(() => {
      refetchPromise = result.current.refetch().finally(() => {
        refetchSettled = true
      })
    })
    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(refetchSettled).toBe(false)

    await act(async () => {
      olderFetch.resolve([{ id: 'old', title: 'Old transcript' }])
      await olderFetch.promise
    })
    await waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(2))
    expect(result.current.data).toEqual([])
    expect(result.current.isLoading).toBe(true)
    expect(refetchSettled).toBe(false)

    await act(async () => {
      newerFetch.resolve([{ id: 'new', title: 'New transcript' }])
      await Promise.all([newerFetch.promise, refetchPromise])
    })
    expect(result.current.data).toEqual([{ id: 'new', title: 'New transcript' }])
    expect(refetchSettled).toBe(true)
  })

  test('coalesces explicit callers onto the same not-yet-started fetch', async () => {
    const activeFetch = deferred<Row[]>()
    const qualifyingFetch = deferred<Row[]>()
    const fetchFn = jest
      .fn()
      .mockReturnValueOnce(activeFetch.promise)
      .mockReturnValueOnce(qualifyingFetch.promise)
    const { result } = renderHook(() =>
      useLiveList<Row>(fetchFn)
    )

    await waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1))
    let first!: Promise<void>
    let second!: Promise<void>
    act(() => {
      first = result.current.refetch()
      second = result.current.refetch()
    })

    await act(async () => {
      activeFetch.resolve([{ id: 'stale', title: 'Stale' }])
      await activeFetch.promise
    })
    await waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(2))

    await act(async () => {
      qualifyingFetch.resolve([{ id: 'fresh', title: 'Fresh' }])
      await Promise.all([first, second])
    })
    expect(result.current.data).toEqual([{ id: 'fresh', title: 'Fresh' }])
  })

  test('rejects explicit callers on a qualifying failure without clearing settled data', async () => {
    const failure = new Error('refresh failed')
    const fetchFn = jest
      .fn()
      .mockResolvedValueOnce([{ id: 'settled', title: 'Settled' }])
      .mockRejectedValueOnce(failure)
    const { result } = renderHook(() =>
      useLiveList<Row>(fetchFn)
    )

    await waitFor(() => expect(result.current.data).toHaveLength(1))
    await expect(result.current.refetch()).rejects.toBe(failure)
    expect(result.current.data).toEqual([{ id: 'settled', title: 'Settled' }])
    expect(result.current.error).toBeNull()
  })

  test('does not log scope cancellation from background reconciliation', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined)

    try {
      await act(async () => {
        runBackgroundRealtimeRefetch(
          () => Promise.reject(new RealtimeScopeAbortError()),
          'scope teardown'
        )
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(errorSpy).not.toHaveBeenCalled()
    } finally {
      errorSpy.mockRestore()
    }
  })

  test('exposes a fatal initial failure and clears it after an explicit recovery', async () => {
    const failure = new Error('initial failure')
    const fetchFn = jest
      .fn()
      .mockRejectedValueOnce(failure)
      .mockResolvedValueOnce([{ id: 'recovered', title: 'Recovered' }])
    const { result } = renderHook(() =>
      useLiveList<Row>(fetchFn)
    )

    await waitFor(() => expect(result.current.error).toBe(failure))
    expect(result.current.isLoading).toBe(false)
    await act(async () => {
      await result.current.refetch()
    })
    expect(result.current.error).toBeNull()
    expect(result.current.data).toEqual([{ id: 'recovered', title: 'Recovered' }])
  })

  test('rejects outstanding explicit callers with the named error on scope change', async () => {
    const pendingRefresh = deferred<Row[]>()
    const nextScopeFetch = deferred<Row[]>()
    const fetchFn = jest
      .fn()
      .mockResolvedValueOnce([{ id: 'old', title: 'Old' }])
      .mockReturnValueOnce(pendingRefresh.promise)
      .mockReturnValueOnce(nextScopeFetch.promise)
    const { result, rerender } = renderHook(
      ({ user }: { user: string }) =>
        useLiveList<Row>(fetchFn, {
          scopeKey: user,
        }),
      { initialProps: { user: 'user-a' } }
    )

    await waitFor(() => expect(result.current.data).toEqual([{ id: 'old', title: 'Old' }]))
    const refresh = result.current.refetch()
    await waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(2))
    rerender({ user: 'user-b' })

    expect(result.current.data).toEqual([])
    expect(result.current.isLoading).toBe(true)
    await expect(refresh).rejects.toBeInstanceOf(RealtimeScopeAbortError)
    await waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(3))
  })

  test('preserves optimistic work started by a child effect in the new epoch', async () => {
    const oldScopeFetch = deferred<Row[]>()
    const newScopeFetch = deferred<Row[]>()
    const fetchFn = jest
      .fn()
      .mockReturnValueOnce(oldScopeFetch.promise)
      .mockReturnValueOnce(newScopeFetch.promise)
    let current!: ReturnType<typeof useLiveList<Row>>
    let settleOptimistic!: () => void

    function StartsNewScopeAction({
      user,
      mutateOptimistically,
    }: {
      user: string
      mutateOptimistically: ReturnType<typeof useLiveList<Row>>['mutateOptimistically']
    }) {
      React.useEffect(() => {
        if (user !== 'user-b') return
        settleOptimistic = mutateOptimistically([
          { id: 'optimistic-b', title: 'Optimistic B' },
        ])
      }, [user, mutateOptimistically])
      return null
    }

    function Harness({ user }: { user: string }) {
      current = useLiveList<Row>(fetchFn, {
        scopeKey: user,
      })
      return (
        <StartsNewScopeAction
          user={user}
          mutateOptimistically={current.mutateOptimistically}
        />
      )
    }

    const view = render(<Harness user="user-a" />)
    await waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1))

    view.rerender(<Harness user="user-b" />)

    await waitFor(() => {
      expect(current.data).toEqual([{ id: 'optimistic-b', title: 'Optimistic B' }])
    })
    expect(fetchFn).toHaveBeenCalledTimes(1)

    act(() => settleOptimistic())
    await waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(2))

    await act(async () => {
      newScopeFetch.resolve([{ id: 'saved-b', title: 'Saved B' }])
      oldScopeFetch.resolve([{ id: 'stale-a', title: 'Stale A' }])
      await Promise.all([newScopeFetch.promise, oldScopeFetch.promise])
    })
    expect(current.data).toEqual([{ id: 'saved-b', title: 'Saved B' }])
  })

  test('keeps disabled data identity stable across rerenders', () => {
    const fetchFn = jest.fn().mockResolvedValue([])
    const { result, rerender } = renderHook(
      ({ renderCount }: { renderCount: number }) => {
        void renderCount
        return useLiveList<Row>(fetchFn, {
          enabled: false,
        })
      },
      { initialProps: { renderCount: 0 } }
    )
    const disabledData = result.current.data

    rerender({ renderCount: 1 })

    expect(result.current.data).toBe(disabledData)
  })

  test('isolates repeated A to B to A scope instances and their captured callbacks', async () => {
    const firstA = deferred<Row[]>()
    const scopeB = deferred<Row[]>()
    const secondA = deferred<Row[]>()
    const fetchFn = jest
      .fn()
      .mockReturnValueOnce(firstA.promise)
      .mockReturnValueOnce(scopeB.promise)
      .mockReturnValueOnce(secondA.promise)
    const { result, rerender } = renderHook(
      ({ user }: { user: string }) =>
        useLiveList<Row>(fetchFn, { scopeKey: user }),
      { initialProps: { user: 'user-a' } }
    )

    await waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1))
    const firstCallbacks = result.current
    const settleFirstOptimistic = firstCallbacks.mutateOptimistically([
      { id: 'optimistic-a1', title: 'Optimistic A1' },
    ])
    const firstRefetch = firstCallbacks.refetch()

    rerender({ user: 'user-b' })
    rerender({ user: 'user-a' })

    expect(result.current.data).toEqual([])
    expect(result.current.isLoading).toBe(true)
    await expect(firstRefetch).rejects.toBeInstanceOf(RealtimeScopeAbortError)
    await waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(3))

    act(() => {
      firstCallbacks.mutate([{ id: 'stale-mutation', title: 'Stale mutation' }])
      settleFirstOptimistic()
      firstCallbacks.reloads.requestReload('signal')
      firstCallbacks.reloads.poll()
    })

    await act(async () => {
      firstA.resolve([{ id: 'stale-fetch', title: 'Stale fetch' }])
      secondA.resolve([{ id: 'fresh-a2', title: 'Fresh A2' }])
      await Promise.all([firstA.promise, secondA.promise])
    })

    expect(result.current.data).toEqual([{ id: 'fresh-a2', title: 'Fresh A2' }])
    expect(fetchFn).toHaveBeenCalledTimes(3)
  })

  test('resolves current disabled refetches but rejects callbacks from the previous epoch', async () => {
    const fetchFn = jest.fn().mockResolvedValue([])
    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) =>
        useLiveList<Row>(fetchFn, {
          enabled,
        }),
      { initialProps: { enabled: false } }
    )

    const disabledRefetch = result.current.refetch
    await expect(disabledRefetch()).resolves.toBeUndefined()
    rerender({ enabled: true })

    await expect(disabledRefetch()).rejects.toBeInstanceOf(RealtimeScopeAbortError)
    await waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1))
  })

  test('invalidates epoch callbacks on unmount and restores them in Strict Mode', async () => {
    const fetchFn = jest.fn().mockResolvedValue([])
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <React.StrictMode>{children}</React.StrictMode>
    )
    const { result, unmount } = renderHook(
      () => useLiveList<Row>(fetchFn),
      { wrapper }
    )

    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(() => result.current.assertCurrentScope()).not.toThrow()
    const assertCommittedScope = result.current.assertCurrentScope
    unmount()
    expect(() => assertCommittedScope()).toThrow(RealtimeScopeAbortError)
  })

  test('does not advance the committed epoch for an abandoned transition render', async () => {
    const fetchFn = jest.fn().mockResolvedValue([])
    const never = new Promise<void>(() => undefined)
    let setUser!: React.Dispatch<React.SetStateAction<string>>
    let committedResult!: ReturnType<typeof useLiveList<Row>>

    function SuspendsForB({ user }: { user: string }) {
      if (user === 'user-b') throw never
      return null
    }

    function Harness() {
      const [user, updateUser] = React.useState('user-a')
      const realtime = useLiveList<Row>(fetchFn, {
        scopeKey: user,
      })
      React.useLayoutEffect(() => {
        setUser = updateUser
        committedResult = realtime
      }, [realtime])
      return (
        <React.Suspense fallback={null}>
          <SuspendsForB user={user} />
        </React.Suspense>
      )
    }

    const view = render(<Harness />)
    await waitFor(() => expect(committedResult.isLoading).toBe(false))
    const committedAssert = committedResult.assertCurrentScope

    act(() => {
      startTransition(() => setUser('user-b'))
    })

    expect(() => committedAssert()).not.toThrow()
    view.unmount()
  })

  test('does no work and exposes empty settled data when fully disabled', async () => {
    jest.useFakeTimers()
    const fetchFn = jest.fn().mockResolvedValue([{ id: 'old', title: 'Old transcript' }])

    const { result } = renderHook(() =>
      useLiveList<Row>(fetchFn, {
        enabled: false,
        initialData: [{ id: 'cached', title: 'Cached transcript' }],
      })
    )

    expect(result.current.data).toEqual([])
    expect(result.current.isLoading).toBe(false)
    expect(fetchFn).not.toHaveBeenCalled()

    await act(async () => {
      jest.advanceTimersByTime(100)
      await Promise.resolve()
    })
    expect(fetchFn).not.toHaveBeenCalled()
    jest.useRealTimers()
  })

  test('changing fetchFn alone preserves data while using the latest callback', async () => {
    const firstFetch = jest.fn().mockResolvedValue([{ id: 'first', title: 'First' }])
    const latestFetch = jest.fn().mockResolvedValue([{ id: 'latest', title: 'Latest' }])
    const { result, rerender } = renderHook(
      ({ currentFetch }: { currentFetch: () => Promise<Row[]> }) =>
        useLiveList<Row>(currentFetch),
      { initialProps: { currentFetch: firstFetch } }
    )

    await waitFor(() => expect(result.current.data).toEqual([{ id: 'first', title: 'First' }]))

    rerender({ currentFetch: latestFetch })
    expect(result.current.data).toEqual([{ id: 'first', title: 'First' }])
    expect(result.current.isLoading).toBe(false)

    await act(async () => {
      await result.current.refetch()
    })
    expect(latestFetch).toHaveBeenCalledTimes(1)
    expect(result.current.data).toEqual([{ id: 'latest', title: 'Latest' }])
  })

  test('uses the latest callback when scope and callback change in the same commit', async () => {
    const firstFetch = jest.fn().mockResolvedValue([{ id: 'first', title: 'First' }])
    const secondRequest = deferred<Row[]>()
    const secondFetch = jest.fn().mockReturnValue(secondRequest.promise)
    const { result, rerender } = renderHook(
      ({ user, currentFetch }: { user: string; currentFetch: () => Promise<Row[]> }) =>
        useLiveList<Row>(currentFetch, {
          scopeKey: user,
        }),
      {
        initialProps: {
          user: 'user-a',
          currentFetch: firstFetch,
        },
      }
    )

    await waitFor(() => expect(result.current.data).toEqual([{ id: 'first', title: 'First' }]))
    rerender({ user: 'user-b', currentFetch: secondFetch })
    expect(result.current.data).toEqual([])
    expect(result.current.isLoading).toBe(true)
    await waitFor(() => expect(secondFetch).toHaveBeenCalledTimes(1))
    expect(firstFetch).toHaveBeenCalledTimes(1)
    await act(async () => {
      secondRequest.resolve([{ id: 'second', title: 'Second' }])
      await secondRequest.promise
    })
    await waitFor(() => expect(result.current.data).toEqual([{ id: 'second', title: 'Second' }]))
  })

  test('invalidates an in-flight fetch and starts clean after re-enabling', async () => {
    const staleFetch = deferred<Row[]>()
    const freshFetch = deferred<Row[]>()
    const fetchFn = jest
      .fn()
      .mockReturnValueOnce(staleFetch.promise)
      .mockReturnValueOnce(freshFetch.promise)

    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) =>
        useLiveList<Row>(fetchFn, {
          enabled,
        }),
      { initialProps: { enabled: true } }
    )

    await waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1))

    rerender({ enabled: false })
    expect(result.current.data).toEqual([])
    expect(result.current.error).toBeNull()
    expect(result.current.isLoading).toBe(false)

    await act(async () => {
      staleFetch.resolve([{ id: 'stale', title: 'Stale transcript' }])
      await staleFetch.promise
    })
    expect(result.current.data).toEqual([])

    rerender({ enabled: true })
    expect(result.current.data).toEqual([])
    expect(result.current.isLoading).toBe(true)

    await waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(2))
    await act(async () => {
      freshFetch.resolve([{ id: 'fresh', title: 'Fresh transcript' }])
      await freshFetch.promise
    })

    expect(result.current.data).toEqual([{ id: 'fresh', title: 'Fresh transcript' }])
    expect(result.current.isLoading).toBe(false)
  })

  describe('reload requests', () => {
    const flush = () => act(async () => { await Promise.resolve() })
    const advance = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms) })

    beforeEach(() => jest.useFakeTimers())
    afterEach(() => jest.useRealTimers())

    test('a signal reloads after a quiet moment, and a read already under way is shown meanwhile', async () => {
      const early = deferred<Row[]>()
      const fetchFn = jest
        .fn()
        .mockReturnValueOnce(early.promise)
        .mockResolvedValueOnce([{ id: 'row', title: 'After the change' }])
      const { result } = renderHook(() => useLiveList<Row>(fetchFn))

      act(() => result.current.reloads.requestReload('signal'))
      await act(async () => {
        early.resolve([{ id: 'row', title: 'Before the change' }])
        await early.promise
      })
      expect(result.current.data).toEqual([{ id: 'row', title: 'Before the change' }])
      expect(result.current.isLoading).toBe(false)
      expect(fetchFn).toHaveBeenCalledTimes(1)

      await advance(250)
      expect(fetchFn).toHaveBeenCalledTimes(2)
      expect(result.current.data).toEqual([{ id: 'row', title: 'After the change' }])
      await advance(20_000)
      expect(fetchFn).toHaveBeenCalledTimes(2)
    })

    test('a list loads and keeps up while signals arrive faster than its reads finish', async () => {
      let version = 0
      const fetchFn = jest.fn(async () => {
        const title = String(version)
        await new Promise((resolve) => setTimeout(resolve, 300))
        return [{ id: 'row', title }]
      })
      const { result } = renderHook(() => useLiveList<Row>(fetchFn))
      for (let second = 1; second <= 10; second += 1) {
        for (let index = 0; index < 5; index += 1) {
          version += 1
          act(() => result.current.reloads.requestReload('signal'))
          await advance(200)
        }
        expect(result.current.isLoading).toBe(false)
        // At most the two-second wait and one read behind, at five changes a second.
        expect(version - Number(result.current.data[0].title)).toBeLessThanOrEqual(13)
      }
      await advance(2300)
      expect(result.current.data).toEqual([{ id: 'row', title: String(version) }])
    })

    test('continuous signals wait at most two seconds', async () => {
      const fetchFn = jest.fn().mockResolvedValue([])
      const { result } = renderHook(() => useLiveList<Row>(fetchFn))
      await flush()

      act(() => result.current.reloads.requestReload('signal'))
      for (let index = 0; index < 9; index += 1) {
        await advance(200)
        act(() => result.current.reloads.requestReload('signal'))
      }
      expect(fetchFn).toHaveBeenCalledTimes(1)
      await advance(200)
      expect(fetchFn).toHaveBeenCalledTimes(2)
    })

    test('the first read is shown when the channel connects meanwhile, and a catch-up follows', async () => {
      const first = deferred<Row[]>()
      const catchUp = deferred<Row[]>()
      const fetchFn = jest
        .fn()
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(catchUp.promise)
      const { result } = renderHook(() => useLiveList<Row>(fetchFn))

      act(() => result.current.reloads.requestReload('connected'))
      expect(fetchFn).toHaveBeenCalledTimes(1)
      await act(async () => {
        first.resolve([{ id: 'row', title: 'First read' }])
        await first.promise
      })
      expect(result.current.data).toEqual([{ id: 'row', title: 'First read' }])
      expect(result.current.isLoading).toBe(false)
      expect(fetchFn).toHaveBeenCalledTimes(2)

      await act(async () => {
        catchUp.resolve([{ id: 'row', title: 'Caught up' }])
        await catchUp.promise
      })
      expect(result.current.data).toEqual([{ id: 'row', title: 'Caught up' }])
    })

    test('after a failed first read, connecting during a poll reads again as soon as it ends', async () => {
      const poll = deferred<Row[]>()
      const catchUp = deferred<Row[]>()
      const fetchFn = jest
        .fn()
        .mockRejectedValueOnce(new Error('offline'))
        .mockReturnValueOnce(poll.promise)
        .mockReturnValueOnce(catchUp.promise)
      const { result } = renderHook(() => useLiveList<Row>(fetchFn))
      await flush()
      expect(result.current.error?.message).toBe('offline')

      act(() => result.current.reloads.poll())
      act(() => result.current.reloads.requestReload('connected'))
      await act(async () => {
        poll.resolve([{ id: 'deleted', title: 'Deleted since' }])
        await poll.promise
      })
      expect(result.current.data).toEqual([{ id: 'deleted', title: 'Deleted since' }])
      expect(fetchFn).toHaveBeenCalledTimes(3)

      await act(async () => {
        catchUp.resolve([{ id: 'row', title: 'Caught up' }])
        await catchUp.promise
      })
      expect(result.current.data).toEqual([{ id: 'row', title: 'Caught up' }])
      expect(result.current.error).toBeNull()
    })

    test('reconnecting and an explicit refetch each read again after the active read, never beside it', async () => {
      const poll = deferred<Row[]>()
      const reconnectFetch = deferred<Row[]>()
      const explicitFetch = deferred<Row[]>()
      const fetchFn = jest
        .fn()
        .mockResolvedValueOnce([{ id: 'initial', title: 'Initial' }])
        .mockReturnValueOnce(poll.promise)
        .mockReturnValueOnce(reconnectFetch.promise)
        .mockReturnValueOnce(explicitFetch.promise)
      const { result } = renderHook(() => useLiveList<Row>(fetchFn))
      await flush()

      act(() => result.current.reloads.poll())
      // A tick while that read is still running adds nothing.
      act(() => result.current.reloads.poll())
      act(() => result.current.reloads.requestReload('connected'))
      expect(fetchFn).toHaveBeenCalledTimes(2)
      await act(async () => {
        poll.resolve([{ id: 'poll', title: 'Poll' }])
        await poll.promise
      })
      expect(result.current.data).toEqual([{ id: 'poll', title: 'Poll' }])
      expect(fetchFn).toHaveBeenCalledTimes(3)

      let explicit!: Promise<void>
      act(() => {
        explicit = result.current.refetch()
      })
      await act(async () => {
        reconnectFetch.resolve([{ id: 'stale-reconnect', title: 'Stale reconnect' }])
        await reconnectFetch.promise
      })
      expect(fetchFn).toHaveBeenCalledTimes(4)
      expect(result.current.data).toEqual([{ id: 'poll', title: 'Poll' }])
      await act(async () => {
        explicitFetch.resolve([{ id: 'fresh', title: 'Fresh' }])
        await Promise.all([explicitFetch.promise, explicit])
      })
      expect(result.current.data).toEqual([{ id: 'fresh', title: 'Fresh' }])
      await advance(20_000)
      expect(fetchFn).toHaveBeenCalledTimes(4)
    })

    test('a failed reload is retried fast, then slowly, until one succeeds without a new signal', async () => {
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined)
      try {
        const failure = new Error('offline')
        const fetchFn = jest
          .fn()
          .mockResolvedValueOnce([{ id: 'row', title: 'Old name' }])
          .mockRejectedValue(failure)
        const { result } = renderHook(() => useLiveList<Row>(fetchFn))
        await flush()

        act(() => result.current.reloads.requestReload('signal'))
        await advance(250)
        expect(fetchFn).toHaveBeenCalledTimes(2)
        for (const [index, delay] of [250, 500, 1000, 5000, 5000].entries()) {
          await advance(delay - 1)
          expect(fetchFn).toHaveBeenCalledTimes(2 + index)
          await advance(1)
          expect(fetchFn).toHaveBeenCalledTimes(3 + index)
        }
        // Told once, not on every try, and the list stays on screen.
        expect(errorSpy).toHaveBeenCalledTimes(1)
        expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('still trying'), failure)
        expect(result.current.data).toEqual([{ id: 'row', title: 'Old name' }])
        expect(result.current.error).toBeNull()

        fetchFn.mockResolvedValue([{ id: 'row', title: 'New name' }])
        await advance(5000)
        expect(result.current.data).toEqual([{ id: 'row', title: 'New name' }])
        const settledCalls = fetchFn.mock.calls.length
        await advance(20_000)
        expect(fetchFn).toHaveBeenCalledTimes(settledCalls)
      } finally {
        errorSpy.mockRestore()
      }
    })

    describe('once the fast retries have failed', () => {
      let errorSpy: jest.SpyInstance
      beforeEach(() => { errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined) })
      afterEach(() => errorSpy.mockRestore())

      const failFastRetries = async (fetchFn: jest.Mock) => {
        const hook = renderHook(() => useLiveList<Row>(fetchFn))
        await flush()
        act(() => hook.result.current.reloads.requestReload('signal'))
        await advance(250 + 250 + 500 + 1000)
        expect(fetchFn).toHaveBeenCalledTimes(5)
        return hook
      }

      test('new signals neither bring the next try forward nor put it off', async () => {
        const fetchFn = jest.fn().mockResolvedValueOnce([]).mockRejectedValue(new Error('offline'))
        const { result } = await failFastRetries(fetchFn)

        for (let index = 0; index < 4; index += 1) {
          await advance(1000)
          act(() => result.current.reloads.requestReload('signal'))
        }
        await advance(999)
        expect(fetchFn).toHaveBeenCalledTimes(5)
        await advance(1)
        expect(fetchFn).toHaveBeenCalledTimes(6)
        await advance(4999)
        expect(fetchFn).toHaveBeenCalledTimes(6)
      })

      test('a try that fails after a signal overtook it still counts', async () => {
        const slow = deferred<Row[]>()
        const fetchFn = jest.fn().mockResolvedValueOnce([])
        for (let index = 0; index < 4; index += 1) fetchFn.mockRejectedValueOnce(new Error('offline'))
        fetchFn.mockReturnValueOnce(slow.promise).mockResolvedValue([{ id: 'row', title: 'Current' }])
        const { result } = await failFastRetries(fetchFn)
        await advance(5000)
        expect(fetchFn).toHaveBeenCalledTimes(6)

        act(() => result.current.reloads.requestReload('signal'))
        await act(async () => {
          slow.reject(new Error('offline'))
          await slow.promise.catch(() => undefined)
        })
        await advance(4999)
        expect(fetchFn).toHaveBeenCalledTimes(6)
        await advance(1)
        expect(result.current.data).toEqual([{ id: 'row', title: 'Current' }])
      })

      test('connecting reads at once', async () => {
        const fetchFn = jest.fn().mockResolvedValueOnce([]).mockRejectedValue(new Error('offline'))
        const { result } = await failFastRetries(fetchFn)
        fetchFn.mockResolvedValue([{ id: 'row', title: 'Current' }])
        act(() => result.current.reloads.requestReload('connected'))
        await flush()
        expect(result.current.data).toEqual([{ id: 'row', title: 'Current' }])
      })
    })

    test('new signals leave the quick retries where they are', async () => {
      const fetchFn = jest.fn().mockResolvedValueOnce([]).mockRejectedValue(new Error('offline'))
      const { result } = renderHook(() => useLiveList<Row>(fetchFn))
      await flush()
      act(() => result.current.reloads.requestReload('signal'))
      await advance(250)
      expect(fetchFn).toHaveBeenCalledTimes(2)

      for (const [index, delay] of [250, 500].entries()) {
        await advance(delay - 50)
        act(() => result.current.reloads.requestReload('signal'))
        await advance(49)
        expect(fetchFn).toHaveBeenCalledTimes(2 + index)
        await advance(1)
        expect(fetchFn).toHaveBeenCalledTimes(3 + index)
      }
    })

    test('a read that never answers is given up after 30 s, and the list recovers', async () => {
      const stalled = deferred<Row[]>()
      const signals: AbortSignal[] = []
      const fetchFn = jest.fn((signal: AbortSignal) => {
        signals.push(signal)
        if (signals.length === 1) return Promise.resolve([{ id: 'row', title: 'Old name' }])
        if (signals.length === 2) return stalled.promise
        return Promise.resolve([{ id: 'row', title: 'New name' }])
      })
      const { result } = renderHook(() => useLiveList<Row>(fetchFn))
      await flush()
      act(() => result.current.reloads.requestReload('signal'))
      await advance(250)

      await advance(29_999)
      expect(signals[1].aborted).toBe(false)
      expect(fetchFn).toHaveBeenCalledTimes(2)
      await advance(1)
      expect(signals[1].aborted).toBe(true)
      await advance(250)
      expect(result.current.data).toEqual([{ id: 'row', title: 'New name' }])

      // Its answer, should it still come, is too late.
      await act(async () => {
        stalled.resolve([{ id: 'row', title: 'Old name' }])
        await stalled.promise
      })
      expect(result.current.data).toEqual([{ id: 'row', title: 'New name' }])
      await advance(60_000)
      expect(signals[0].aborted).toBe(false)
      expect(signals[2].aborted).toBe(false)
    })

    test('a first read that never answers ends in an error, and trying again recovers', async () => {
      const fetchFn = jest
        .fn()
        .mockReturnValueOnce(new Promise(() => undefined))
        .mockResolvedValue([{ id: 'row', title: 'Loaded' }])
      const { result } = renderHook(() => useLiveList<Row>(fetchFn))
      let refetch!: Promise<void>
      await advance(29_999)
      expect(result.current.isLoading).toBe(true)
      await advance(1)
      expect(result.current.isLoading).toBe(false)
      expect(result.current.error?.message).toBe('The list took too long to load.')

      act(() => { refetch = result.current.refetch() })
      await act(async () => { await refetch })
      expect(result.current.data).toEqual([{ id: 'row', title: 'Loaded' }])
      expect(result.current.error).toBeNull()
    })

    test('a signal and its retry wait for a slow write, and the old value never returns', async () => {
      const beforeWrite = deferred<Row[]>()
      const shown: string[] = []
      const fetchFn = jest
        .fn()
        .mockResolvedValueOnce([{ id: 'row', title: 'Old name' }])
        .mockRejectedValueOnce(new Error('offline'))
        .mockReturnValueOnce(beforeWrite.promise)
        .mockResolvedValue([{ id: 'row', title: 'New name' }])
      const { result } = renderHook(() => {
        const list = useLiveList<Row>(fetchFn)
        React.useEffect(() => { shown.push(list.data[0]?.title) })
        return list
      })
      await flush()

      // One reload fails, and its retry is still under way when the rename starts.
      act(() => result.current.reloads.requestReload('signal'))
      await advance(500)
      expect(fetchFn).toHaveBeenCalledTimes(3)
      let settle!: () => void
      act(() => {
        settle = result.current.mutateOptimistically([{ id: 'row', title: 'New name' }])
      })
      shown.length = 0
      act(() => result.current.reloads.requestReload('signal'))
      await act(async () => {
        beforeWrite.resolve([{ id: 'row', title: 'Old name' }])
        await beforeWrite.promise
      })
      await advance(20_000)
      expect(fetchFn).toHaveBeenCalledTimes(3)

      act(() => settle())
      await advance(250)
      expect(fetchFn).toHaveBeenCalledTimes(4)
      expect(result.current.data).toEqual([{ id: 'row', title: 'New name' }])
      expect(shown).not.toContain('Old name')
    })

    test('a signal survives being overtaken by an ordinary refetch that fails', async () => {
      const signalled = deferred<Row[]>()
      const fetchFn = jest
        .fn()
        .mockResolvedValueOnce([{ id: 'row', title: 'Old name' }])
        .mockReturnValueOnce(signalled.promise)
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValue([{ id: 'row', title: 'New name' }])
      const { result } = renderHook(() => useLiveList<Row>(fetchFn))
      await flush()
      act(() => result.current.reloads.requestReload('signal'))
      await advance(250)

      let refetch!: Promise<void>
      act(() => {
        refetch = result.current.refetch()
      })
      const refused = expect(refetch).rejects.toThrow('offline')
      await act(async () => {
        signalled.resolve([{ id: 'row', title: 'Overtaken' }])
        await signalled.promise
      })
      await refused
      await advance(250)
      expect(result.current.data).toEqual([{ id: 'row', title: 'New name' }])
    })

    test.each([
      ['the account changes', false],
      ['the page goes away', true],
    ])('a read under way is cancelled, with its time limit, when %s', async (_, leaves) => {
      const signals: AbortSignal[] = []
      const fetchFn = jest.fn((signal: AbortSignal) => {
        signals.push(signal)
        return signals.length === 1
          ? new Promise<Row[]>(() => undefined)
          : Promise.resolve([{ id: 'row', title: 'Second account' }])
      })
      const { result, rerender, unmount } = renderHook(
        ({ scopeKey }) => useLiveList<Row>(fetchFn, { scopeKey }),
        { initialProps: { scopeKey: 'user-a' } }
      )
      await advance(0)
      expect(jest.getTimerCount()).toBe(1)

      if (leaves) unmount()
      else rerender({ scopeKey: 'user-b' })
      await advance(0)
      expect(signals[0].aborted).toBe(true)
      expect(jest.getTimerCount()).toBe(0)
      if (!leaves) {
        expect(signals[1].aborted).toBe(false)
        expect(result.current.data).toEqual([{ id: 'row', title: 'Second account' }])
        expect(result.current.error).toBeNull()
      }
    })

    test('retries stop on unmount', async () => {
      const fetchFn = jest.fn().mockResolvedValueOnce([]).mockRejectedValue(new Error('offline'))
      const { result, unmount } = renderHook(() => useLiveList<Row>(fetchFn))
      await flush()
      act(() => result.current.reloads.requestReload('signal'))
      await advance(250)
      expect(fetchFn).toHaveBeenCalledTimes(2)
      unmount()
      await advance(20_000)
      expect(fetchFn).toHaveBeenCalledTimes(2)
    })
  })
})
