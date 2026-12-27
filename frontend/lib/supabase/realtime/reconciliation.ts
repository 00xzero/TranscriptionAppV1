/**
 * Epoch-scoped data ownership for a live list: authoritative fetches,
 * explicit-refetch waiters, revisions, stale-fetch rejection, trailing
 * reconciliation, reload requests and their retries, and optimistic-mutation
 * fencing.
 *
 * Only this module modifies epoch-scoped data. Lifecycle ordering is owned by
 * the façade, which calls the phase functions returned here.
 */
import { useCallback, useRef, useState } from 'react'
import { keepUnchanged } from '@/core/keep-unchanged'
import type {
    ActiveFetch,
    FetchWaiter,
    PendingFetch,
    RealtimeScopeAccess,
    RealtimeState,
    ReloadReason,
    ReloadRequests,
    ScopedRevision,
    ScopedTimeout,
} from './types'

const RECONCILIATION_QUIET_MS = 250
const RECONCILIATION_MAX_WAIT_MS = 2000
/** A requested reload that fails is tried again after these, then every 5 s. */
const RELOAD_RETRY_MS = [250, 500, 1000]
const RELOAD_SLOW_RETRY_MS = 5000
/** Reads run one at a time, so one that never answers must not block the rest. */
const READ_LIMIT_MS = 30_000
export const EMPTY_REALTIME_DATA: never[] = []

export class RealtimeScopeAbortError extends Error {
    constructor(message = 'The realtime data scope changed') {
        super(message)
        this.name = 'RealtimeScopeAbortError'
    }
}

export function isRealtimeScopeAbortError(error: unknown): error is RealtimeScopeAbortError {
    return error instanceof RealtimeScopeAbortError
}

export function runBackgroundRealtimeRefetch(
    refetch: () => Promise<void>,
    context: string
) {
    void refetch().catch((error: unknown) => {
        if (isRealtimeScopeAbortError(error)) return
        console.error(`[realtime] Failed to reconcile after ${context}:`, error)
    })
}

function normalizeError(error: unknown): Error {
    return error instanceof Error ? error : new Error(String(error))
}

interface UseRealtimeReconciliationOptions<T> {
    scopeAccess: RealtimeScopeAccess<T>
    scopeEpoch: number
    enabled: boolean
    initialData: T[]
}

export function useRealtimeReconciliation<T extends { id: string }>({
    scopeAccess,
    scopeEpoch,
    enabled,
    initialData,
}: UseRealtimeReconciliationOptions<T>) {
    const [state, setState] = useState<RealtimeState<T>>(() => ({
        epoch: scopeEpoch,
        data: enabled ? initialData : EMPTY_REALTIME_DATA,
        isLoading: enabled,
        error: null,
    }))

    const trailingTimeoutRef = useRef<ScopedTimeout | null>(null)
    const revisionRef = useRef<ScopedRevision>({ epoch: scopeEpoch, value: 0 })
    const authoritativeSuccessRef = useRef({ epoch: scopeEpoch, value: false })
    const reloadsRef = useRef<ReloadRequests>({
        epoch: scopeEpoch,
        requested: 0,
        answered: 0,
        failures: 0,
    })
    const fetchSequenceRef = useRef(0)
    const activeFetchRef = useRef<ActiveFetch | null>(null)
    const pendingFetchRef = useRef<PendingFetch | null>(null)
    const optimisticMutationsRef = useRef(new Map<symbol, number>())
    const waitersRef = useRef<FetchWaiter[]>([])
    const startFetchRef = useRef<() => void>(() => undefined)

    const clearTrailingTimeout = useCallback((expectedEpoch?: number) => {
        const trailing = trailingTimeoutRef.current
        if (!trailing || (expectedEpoch !== undefined && trailing.epoch !== expectedEpoch)) return

        clearTimeout(trailing.timeout)
        trailingTimeoutRef.current = null
    }, [])

    const clearOptimisticMutations = useCallback((preservedEpoch?: number) => {
        if (preservedEpoch === undefined) {
            optimisticMutationsRef.current.clear()
            return
        }

        for (const [token, tokenEpoch] of optimisticMutationsRef.current) {
            if (tokenEpoch !== preservedEpoch) {
                optimisticMutationsRef.current.delete(token)
            }
        }
    }, [])

    const rejectScopeWaiters = useCallback((cancelledEpoch: number) => {
        const cancellation = new RealtimeScopeAbortError()
        const remaining: FetchWaiter[] = []

        for (const waiter of waitersRef.current) {
            if (waiter.epoch === cancelledEpoch) {
                waiter.reject(cancellation)
            } else {
                remaining.push(waiter)
            }
        }

        waitersRef.current = remaining
    }, [])

    const resolveWaiters = useCallback((completedEpoch: number, sequence: number) => {
        const remaining: FetchWaiter[] = []

        for (const waiter of waitersRef.current) {
            if (
                waiter.epoch === completedEpoch
                && waiter.minimumSequence <= sequence
            ) {
                waiter.resolve()
            } else {
                remaining.push(waiter)
            }
        }

        waitersRef.current = remaining
    }, [])

    const rejectWaiters = useCallback((failedEpoch: number, sequence: number, error: Error) => {
        const remaining: FetchWaiter[] = []

        for (const waiter of waitersRef.current) {
            if (
                waiter.epoch === failedEpoch
                && waiter.minimumSequence <= sequence
            ) {
                waiter.reject(error)
            } else {
                remaining.push(waiter)
            }
        }

        waitersRef.current = remaining
    }, [])

    const schedulePendingFetch = useCallback(() => {
        const pending = pendingFetchRef.current
        const runtime = scopeAccess.getRuntime()
        if (
            !pending
            || !runtime
            || scopeAccess.getCommittedEpoch() !== runtime.epoch
            || activeFetchRef.current
            || optimisticMutationsRef.current.size > 0
            || !runtime.enabled
            || pending.epoch !== runtime.epoch
        ) {
            return
        }

        clearTrailingTimeout()

        if (pending.freshnessRequired) {
            startFetchRef.current()
            return
        }

        const quietAt = Math.min(
            pending.lastChangeAt + RECONCILIATION_QUIET_MS,
            pending.firstChangeAt + RECONCILIATION_MAX_WAIT_MS
        )
        const deadline = pending.retryAt ?? quietAt
        const delay = Math.max(0, deadline - Date.now())
        const timeout = setTimeout(() => {
            if (trailingTimeoutRef.current?.timeout !== timeout) return
            trailingTimeoutRef.current = null
            if (
                scopeAccess.getRuntime()?.epoch !== pending.epoch
                || scopeAccess.getCommittedEpoch() !== pending.epoch
            ) return
            startFetchRef.current()
        }, delay)
        trailingTimeoutRef.current = { epoch: pending.epoch, timeout }
    }, [clearTrailingTimeout, scopeAccess])

    const queueReconciliation = useCallback((
        expectedEpoch: number,
        freshnessRequired: boolean,
        changedAt = Date.now()
    ) => {
        const runtime = scopeAccess.getRuntime()
        if (
            !runtime
            || !runtime.enabled
            || runtime.epoch !== expectedEpoch
            || scopeAccess.getCommittedEpoch() !== expectedEpoch
        ) return

        const existing = pendingFetchRef.current
        if (existing?.epoch === expectedEpoch) {
            existing.freshnessRequired ||= freshnessRequired
            existing.lastChangeAt = changedAt
        } else {
            pendingFetchRef.current = {
                epoch: expectedEpoch,
                freshnessRequired,
                firstChangeAt: changedAt,
                lastChangeAt: changedAt,
                retryAt: null,
            }
        }

        schedulePendingFetch()
    }, [schedulePendingFetch, scopeAccess])

    const startFetch = useCallback(() => {
        const runtime = scopeAccess.getRuntime()
        if (
            !runtime
            || !runtime.enabled
            || scopeAccess.getCommittedEpoch() !== runtime.epoch
            || activeFetchRef.current
            || optimisticMutationsRef.current.size > 0
        ) return

        pendingFetchRef.current = null
        clearTrailingTimeout()

        const revision = revisionRef.current.epoch === runtime.epoch
            ? revisionRef.current.value
            : 0
        revisionRef.current = { epoch: runtime.epoch, value: revision }

        const request = new AbortController()
        let limit: ReturnType<typeof setTimeout> | undefined
        const active: ActiveFetch = {
            epoch: runtime.epoch,
            sequence: ++fetchSequenceRef.current,
            revision,
            superseded: false,
            reloadRequest: reloadsRef.current.requested,
            cancel: () => {
                clearTimeout(limit)
                request.abort()
            },
        }
        activeFetchRef.current = active
        const expired = new Promise<never>((_, reject) => {
            limit = setTimeout(() => {
                reject(new Error('The list took too long to load.'))
                request.abort()
            }, READ_LIMIT_MS)
        })

        void Promise.race([runtime.fetchFn(request.signal), expired])
            .then((result) => {
                const currentRuntime = scopeAccess.getRuntime()
                const isCurrent = scopeAccess.isMounted()
                    && activeFetchRef.current === active
                    && currentRuntime !== null
                    && currentRuntime.enabled
                    && currentRuntime.epoch === active.epoch
                    && scopeAccess.getCommittedEpoch() === active.epoch
                if (!isCurrent) return

                // Even an answer too old to show says that reads work again.
                reloadsRef.current.failures = 0

                const mayApply = revisionRef.current.epoch === active.epoch
                    && revisionRef.current.value === active.revision
                    && !active.superseded
                if (!mayApply) return

                authoritativeSuccessRef.current = { epoch: active.epoch, value: true }
                reloadsRef.current.answered = active.reloadRequest
                setState((previous) => {
                    if (previous.epoch !== active.epoch) {
                        return { epoch: active.epoch, data: result, isLoading: false, error: null }
                    }
                    const data = keepUnchanged(previous.data, result, (row) => row.id)
                    return data === previous.data && !previous.isLoading && previous.error === null
                        ? previous
                        : { epoch: active.epoch, data, isLoading: false, error: null }
                })
                resolveWaiters(active.epoch, active.sequence)
            })
            .catch((caughtError: unknown) => {
                const error = normalizeError(caughtError)
                const currentRuntime = scopeAccess.getRuntime()
                const isQualifyingFailure = scopeAccess.isMounted()
                    && activeFetchRef.current === active
                    && currentRuntime !== null
                    && currentRuntime.enabled
                    && currentRuntime.epoch === active.epoch
                    && scopeAccess.getCommittedEpoch() === active.epoch
                    && revisionRef.current.epoch === active.epoch
                    && revisionRef.current.value === active.revision
                    && !active.superseded

                if (!isQualifyingFailure) return

                const reloads = reloadsRef.current
                if (reloads.answered < reloads.requested) {
                    reloads.failures += 1
                    if (reloads.failures === RELOAD_RETRY_MS.length + 1) {
                        console.error('[realtime] Failed to reload a changed list; still trying:', error)
                    }
                }

                if (
                    authoritativeSuccessRef.current.epoch !== active.epoch
                    || !authoritativeSuccessRef.current.value
                ) {
                    setState((previous) => ({
                        epoch: active.epoch,
                        data: previous.epoch === active.epoch ? previous.data : currentRuntime.initialData,
                        isLoading: false,
                        error,
                    }))
                }
                rejectWaiters(active.epoch, active.sequence, error)
            })
            .finally(() => {
                clearTimeout(limit)
                if (activeFetchRef.current !== active) return

                activeFetchRef.current = null
                const reloads = reloadsRef.current
                if (reloads.epoch === active.epoch && reloads.answered < reloads.requested) {
                    // The read failed or was discarded, so the reload is still due.
                    const now = Date.now()
                    pendingFetchRef.current ??= {
                        epoch: active.epoch,
                        freshnessRequired: false,
                        firstChangeAt: now,
                        lastChangeAt: now,
                        retryAt: null,
                    }
                    if (reloads.failures > 0) {
                        pendingFetchRef.current.retryAt = now
                            + (RELOAD_RETRY_MS[reloads.failures - 1] ?? RELOAD_SLOW_RETRY_MS)
                    }
                }
                if (pendingFetchRef.current) {
                    schedulePendingFetch()
                }
            })
    }, [clearTrailingTimeout, rejectWaiters, resolveWaiters, schedulePendingFetch, scopeAccess])

    // Async callbacks use this indirection so their identity remains stable.
    // eslint-disable-next-line react-hooks/refs -- intentional render-time scheduler refresh
    startFetchRef.current = startFetch

    const assertCurrentScope = useCallback(() => {
        const runtime = scopeAccess.getRuntime()
        if (
            !runtime
            || runtime.epoch !== scopeEpoch
            || scopeAccess.getCommittedEpoch() !== scopeEpoch
        ) {
            throw new RealtimeScopeAbortError()
        }
    }, [scopeAccess, scopeEpoch])

    const refetch = useCallback((): Promise<void> => {
        try {
            assertCurrentScope()
        } catch (error) {
            return Promise.reject(error)
        }

        const runtime = scopeAccess.getRuntime()
        if (!runtime?.enabled) return Promise.resolve()

        const active = activeFetchRef.current
        const minimumSequence = active?.epoch === scopeEpoch
            ? active.sequence + 1
            : fetchSequenceRef.current + 1

        const promise = new Promise<void>((resolve, reject) => {
            waitersRef.current.push({
                epoch: scopeEpoch,
                minimumSequence,
                resolve,
                reject,
            })
        })

        if (active?.epoch === scopeEpoch) {
            active.superseded = true
        }
        queueReconciliation(scopeEpoch, true)
        return promise
    }, [assertCurrentScope, queueReconciliation, scopeAccess, scopeEpoch])

    const markDataChanged = useCallback((
        expectedEpoch: number,
        scheduleReconciliation = true
    ) => {
        if (scopeAccess.getCommittedEpoch() !== expectedEpoch) return
        revisionRef.current = {
            epoch: expectedEpoch,
            value: revisionRef.current.epoch === expectedEpoch
                ? revisionRef.current.value + 1
                : 1,
        }
        const active = activeFetchRef.current
        if (active?.epoch === expectedEpoch) {
            active.superseded = true
        }
        if (scheduleReconciliation) {
            queueReconciliation(expectedEpoch, false)
        }
    }, [queueReconciliation, scopeAccess])

    const applyMutation = useCallback((
        expectedEpoch: number,
        newData: T[] | ((previous: T[]) => T[]),
        scheduleReconciliation: boolean
    ) => {
        const runtime = scopeAccess.getRuntime()
        if (
            !runtime
            || !runtime.enabled
            || runtime.epoch !== expectedEpoch
            || scopeAccess.getCommittedEpoch() !== expectedEpoch
        ) return

        markDataChanged(expectedEpoch, scheduleReconciliation)
        setState((previous) => {
            const previousData = previous.epoch === expectedEpoch
                ? previous.data
                : runtime.initialData
            const data = typeof newData === 'function'
                ? newData(previousData)
                : newData

            return {
                epoch: expectedEpoch,
                data,
                isLoading: previous.epoch === expectedEpoch
                    ? previous.isLoading
                    : true,
                error: previous.epoch === expectedEpoch
                    ? previous.error
                    : null,
            }
        })
    }, [markDataChanged, scopeAccess])

    const mutate = useCallback((newData?: T[] | ((previous: T[]) => T[])) => {
        if (scopeAccess.getCommittedEpoch() !== scopeEpoch) return
        if (newData === undefined) {
            runBackgroundRealtimeRefetch(refetch, 'manual mutation revalidation')
            return
        }

        applyMutation(scopeEpoch, newData, true)
    }, [applyMutation, refetch, scopeAccess, scopeEpoch])

    const mutateOptimistically = useCallback((
        newData: T[] | ((previous: T[]) => T[])
    ) => {
        const runtime = scopeAccess.getRuntime()
        if (
            !runtime
            || !runtime.enabled
            || runtime.epoch !== scopeEpoch
            || scopeAccess.getCommittedEpoch() !== scopeEpoch
        ) return () => undefined

        const token = Symbol('optimistic-mutation')
        optimisticMutationsRef.current.set(token, scopeEpoch)
        // Invalidate older snapshots immediately, but do not fetch until the
        // caller's write settles; a pre-commit fetch could restore old data.
        applyMutation(scopeEpoch, newData, false)
        return () => {
            const tokenEpoch = optimisticMutationsRef.current.get(token)
            optimisticMutationsRef.current.delete(token)
            if (
                tokenEpoch !== scopeEpoch
                || scopeAccess.getCommittedEpoch() !== scopeEpoch
            ) return
            queueReconciliation(scopeEpoch, false)
        }
    }, [applyMutation, queueReconciliation, scopeAccess, scopeEpoch])

    const requestReload = useCallback((reason: ReloadReason) => {
        const runtime = scopeAccess.getRuntime()
        if (
            !runtime
            || !runtime.enabled
            || runtime.epoch !== scopeEpoch
            || scopeAccess.getCommittedEpoch() !== scopeEpoch
        ) return

        // A read already under way may miss this change, but it is still shown:
        // reads run one at a time, so it is newer than the list on screen, and
        // discarding it would freeze the list while changes keep coming.
        reloadsRef.current.requested += 1
        // Only signals come in bursts worth waiting out.
        queueReconciliation(scopeEpoch, reason !== 'signal')
    }, [queueReconciliation, scopeAccess, scopeEpoch])

    /** Starts a fetch only when no other reconciliation is in flight. */
    const poll = useCallback(() => {
        const runtime = scopeAccess.getRuntime()
        if (
            !runtime
            || !runtime.enabled
            || runtime.epoch !== scopeEpoch
            || scopeAccess.getCommittedEpoch() !== scopeEpoch
            || activeFetchRef.current
            || pendingFetchRef.current
            || optimisticMutationsRef.current.size > 0
        ) {
            return
        }
        startFetchRef.current()
    }, [scopeAccess, scopeEpoch])

    /** Unmount, first phase: invalidate in-flight work before subscription teardown. */
    const prepareUnmount = useCallback(() => {
        const active = activeFetchRef.current
        activeFetchRef.current = null
        active?.cancel()
        pendingFetchRef.current = null
        clearOptimisticMutations()
        clearTrailingTimeout()
    }, [clearOptimisticMutations, clearTrailingTimeout])

    /** Unmount, final phase: reject explicit callers still waiting on the epoch. */
    const finishUnmount = useCallback((cancelledEpoch: number) => {
        rejectScopeWaiters(cancelledEpoch)
    }, [rejectScopeWaiters])

    /** Scope change, first phase: drop work that belongs to other epochs. */
    const prepareScopeChange = useCallback((previousEpoch: number, nextEpoch: number) => {
        rejectScopeWaiters(previousEpoch)
        const active = activeFetchRef.current
        if (active && active.epoch !== nextEpoch) {
            active.superseded = true
            activeFetchRef.current = null
            active.cancel()
        }
        if (pendingFetchRef.current && pendingFetchRef.current.epoch !== nextEpoch) {
            pendingFetchRef.current = null
        }
        clearOptimisticMutations(nextEpoch)
        const trailing = trailingTimeoutRef.current
        if (trailing && trailing.epoch !== nextEpoch) {
            clearTrailingTimeout(trailing.epoch)
        }
        if (revisionRef.current.epoch !== nextEpoch) {
            revisionRef.current = { epoch: nextEpoch, value: 0 }
        }
        if (authoritativeSuccessRef.current.epoch !== nextEpoch) {
            authoritativeSuccessRef.current = { epoch: nextEpoch, value: false }
        }
        if (reloadsRef.current.epoch !== nextEpoch) {
            reloadsRef.current = { epoch: nextEpoch, requested: 0, answered: 0, failures: 0 }
        }
    }, [clearOptimisticMutations, clearTrailingTimeout, rejectScopeWaiters])

    /** Scope change, final phase: seed the new epoch's data and start its fetch. */
    const activateScope = useCallback((
        nextEpoch: number,
        nextEnabled: boolean,
        nextInitialData: T[]
    ) => {
        const runtime = scopeAccess.getRuntime()
        setState((previous) => previous.epoch === nextEpoch
            ? previous
            : {
                epoch: nextEpoch,
                data: nextEnabled ? runtime?.initialData ?? nextInitialData : EMPTY_REALTIME_DATA,
                isLoading: nextEnabled,
                error: null,
            })

        if (nextEnabled) {
            startFetchRef.current()
        }
    }, [scopeAccess])

    /** Starts the epoch's authoritative fetch unless one already succeeded or is running. */
    const ensureInitialFetch = useCallback((epoch: number, isEnabled: boolean) => {
        if (
            isEnabled
            && scopeAccess.getCommittedEpoch() === epoch
            && (
                authoritativeSuccessRef.current.epoch !== epoch
                || !authoritativeSuccessRef.current.value
            )
            && !activeFetchRef.current
        ) {
            startFetchRef.current()
        }
    }, [scopeAccess])

    return {
        state,
        refetch,
        mutate,
        mutateOptimistically,
        assertCurrentScope,
        requestReload,
        poll,
        prepareUnmount,
        finishUnmount,
        prepareScopeChange,
        activateScope,
        ensureInitialFetch,
    }
}
