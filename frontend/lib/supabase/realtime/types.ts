/**
 * Internal types shared by the realtime façade and its modules.
 */

export type ConnectionStatus = 'connected' | 'connecting' | 'disconnected'

export type ListTable = 'transcripts' | 'projects'

export interface UseLiveListOptions<T> {
    /** Disable all fetching and retries */
    enabled?: boolean
    /** Whose list this is: a change drops the data and starts afresh */
    scopeKey?: string | null
    /** Initial data to display while loading */
    initialData?: T[]
}

export type ReloadReason = 'signal' | 'connected' | 'write'

/** What the signal channel, and a write that must be followed, ask of a list. Stable within a scope. */
export interface ListReloads {
    /**
     * The list changed elsewhere (`signal`), changes may have been missed
     * (`connected`), or this tab changed it (`write`). It stays due until a
     * read that started later succeeds.
     */
    requestReload: (reason: ReloadReason) => void
    /** An ordinary read, unless one is already running or due. */
    poll: () => void
}

export interface RealtimeState<T> {
    epoch: number
    data: T[]
    isLoading: boolean
    error: Error | null
}

export interface FetchWaiter {
    epoch: number
    minimumSequence: number
    resolve: () => void
    reject: (error: Error) => void
}

export interface ActiveFetch {
    epoch: number
    sequence: number
    revision: number
    superseded: boolean
    /** The latest reload request this read started after. */
    reloadRequest: number
    /** Aborts the request and its time limit, when nobody wants the answer. */
    cancel: () => void
}

export interface PendingFetch {
    epoch: number
    freshnessRequired: boolean
    firstChangeAt: number
    lastChangeAt: number
    /** After failed reads: not before this, whatever is asked for meanwhile. */
    retryAt: number | null
}

/** Reloads asked for by signals and connects, until a read answers them. */
export interface ReloadRequests {
    epoch: number
    requested: number
    answered: number
    /** Failed reads in a row while a reload was due. */
    failures: number
}

export interface ScopedTimeout {
    epoch: number
    timeout: ReturnType<typeof setTimeout>
}

export interface ScopedRevision {
    epoch: number
    value: number
}

export interface RuntimeOptions<T> {
    epoch: number
    enabled: boolean
    initialData: T[]
    fetchFn: (signal: AbortSignal) => Promise<T[]>
}

export interface ScopeIdentity {
    descriptor: string
    epoch: number
}

/**
 * Read-only view of façade-owned scope state. Referentially stable for the
 * lifetime of the hook, so modules may list it as a callback dependency.
 */
export interface RealtimeScopeAccess<T> {
    getRuntime: () => RuntimeOptions<T> | null
    getCommittedEpoch: () => number | null
    isMounted: () => boolean
}
