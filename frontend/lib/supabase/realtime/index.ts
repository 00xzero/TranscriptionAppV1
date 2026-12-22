/**
 * Lists that stay live: a signal from the database, or polling while signals
 * can't arrive, reloads the list that changed.
 *
 * This façade owns each list's scope identity and lifecycle ordering.
 * Epoch-scoped data lives in `reconciliation.ts`; the page's one channel and
 * the polling live in `subscription.ts`. The passive effects stay here so
 * their registration order, and the order of each phase within them, is fixed.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { EMPTY_REALTIME_DATA, useRealtimeReconciliation } from './reconciliation'
import type {
    RealtimeScopeAccess,
    RuntimeOptions,
    ScopeIdentity,
    UseLiveListOptions,
} from './types'

export type { ConnectionStatus } from './types'
export { useListSignals } from './subscription'
export {
    RealtimeScopeAbortError,
    isRealtimeScopeAbortError,
    runBackgroundRealtimeRefetch,
} from './reconciliation'

/**
 * A list read by `fetchFn` that reloads when asked. Pass its `reloads` to
 * `useListSignals`, which asks when the database says the list changed. The
 * signal `fetchFn` gets aborts a read that takes too long.
 */
export function useLiveList<T extends { id: string }>(
    fetchFn: (signal: AbortSignal) => Promise<T[]>,
    options: UseLiveListOptions<T> = {}
) {
    const {
        enabled = true,
        scopeKey = null,
        initialData = EMPTY_REALTIME_DATA,
    } = options

    const descriptor = JSON.stringify([enabled, scopeKey])
    const [scope, setScope] = useState<ScopeIdentity>(() => ({
        descriptor,
        epoch: 0,
    }))
    let scopeEpoch = scope.epoch
    if (scope.descriptor !== descriptor) {
        scopeEpoch = scope.epoch + 1
        setScope({ descriptor, epoch: scopeEpoch })
    }

    const runtimeRef = useRef<RuntimeOptions<T> | null>(null)
    const committedEpochRef = useRef<number | null>(null)

    useLayoutEffect(() => {
        committedEpochRef.current = scopeEpoch
        return () => {
            if (committedEpochRef.current === scopeEpoch) {
                committedEpochRef.current = null
            }
        }
    }, [scopeEpoch])

    useLayoutEffect(() => {
        runtimeRef.current = {
            epoch: scopeEpoch,
            enabled,
            initialData,
            fetchFn,
        }
    })

    const isMountedRef = useRef(false)
    const initializedEpochRef = useRef(scopeEpoch)
    const scopeAccess = useMemo<RealtimeScopeAccess<T>>(() => ({
        getRuntime: () => runtimeRef.current,
        getCommittedEpoch: () => committedEpochRef.current,
        isMounted: () => isMountedRef.current,
    }), [])

    const {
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
    } = useRealtimeReconciliation<T>({ scopeAccess, scopeEpoch, enabled, initialData })

    const reloads = useMemo(() => ({ requestReload, poll }), [poll, requestReload])

    useEffect(() => {
        isMountedRef.current = true
        return () => {
            isMountedRef.current = false
            const cancelledEpoch = initializedEpochRef.current
            prepareUnmount()
            finishUnmount(cancelledEpoch)
        }
    }, [finishUnmount, prepareUnmount])

    useEffect(() => {
        const previousEpoch = initializedEpochRef.current
        if (previousEpoch === scopeEpoch) return

        prepareScopeChange(previousEpoch, scopeEpoch)
        initializedEpochRef.current = scopeEpoch
        activateScope(scopeEpoch, enabled, initialData)
    }, [
        activateScope,
        enabled,
        initialData,
        prepareScopeChange,
        scopeEpoch,
    ])

    useEffect(() => {
        ensureInitialFetch(scopeEpoch, enabled)
    }, [enabled, ensureInitialFetch, scopeEpoch])

    const exposedState = state.epoch === scopeEpoch
        ? state
        : {
            epoch: scopeEpoch,
            data: enabled ? initialData : EMPTY_REALTIME_DATA,
            isLoading: enabled,
            error: null,
        }

    return {
        data: enabled ? exposedState.data : EMPTY_REALTIME_DATA,
        isLoading: enabled ? exposedState.isLoading : false,
        error: enabled ? exposedState.error : null,
        reloads,
        mutate,
        mutateOptimistically,
        refetch,
        assertCurrentScope,
    }
}
