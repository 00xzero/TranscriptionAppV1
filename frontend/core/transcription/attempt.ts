/**
 * Where one job attempt stands for a callback that names it: the only place
 * that decides it. Pure: lib/transcription/attempt.server.ts reads the rows.
 * It says what to do next, never that a write is safe: the rows can change
 * after they were read, so every write repeats its checks in its own WHERE.
 */

/** What a callback names: a job attempt, and the engine's request for it. */
export interface EngineCallback {
    transcriptId: string
    jobId: string
    /** The engine's id for the job; for a failure, the one its callback names (jobs.engine_failure_id). */
    requestId: string
    /** The transcript's owner, when the callback names one (Deepgram's does): it must be right. */
    userId?: string
}

/**
 * The same without a request, only for a Deepgram result stored at the job's
 * own key: it is the job's, whichever of its starts it came from.
 */
export type NamedAttempt = Omit<EngineCallback, 'requestId'> & { requestId?: string }

/**
 * The request id of a job that runs on an earlier attempt's result
 * (lib/transcription/reuse-result.server.ts). No engine knows it.
 */
const REUSED_PREFIX = 'reused:'
export const reusedRequestId = (jobId: string): string => `${REUSED_PREFIX}${jobId}`
export const isReusedRequest = (requestId: string): boolean => requestId.startsWith(REUSED_PREFIX)

export interface AttemptRows {
    transcript: { user_id: string } | null
    job: {
        transcript_id: string
        status: string
        engine_request_id: string | null
        engine_failure_id: string | null
        result_object_key: string | null
    } | null
}

export type Attempt =
    /** The transcript was deleted: nothing is left to keep a result for. */
    | { state: 'gone' }
    /** No such job, another transcript's, or an owner who isn't the transcript's: touch nothing. */
    | { state: 'stale' }
    /** A start nothing will ever read: the job runs another request, or failed without saving this one. */
    | { state: 'orphaned' }
    | { state: 'done' }
    | { state: 'failed' }
    /** The start has not saved its request id yet: it could still be another start's. */
    | { state: 'not_ready' }
    /**
     * Ours and running. `requestId` is the job's own, also when the callback
     * named its failure id. `resultObjectKey` is set once a result is stored
     * and linked.
     */
    | { state: 'active'; requestId: string; ownerId: string; resultObjectKey: string | null }

export function classifyAttempt({ transcript, job }: AttemptRows, callback: NamedAttempt): Attempt {
    if (!transcript) return { state: 'gone' }
    if (!job || job.transcript_id !== callback.transcriptId) return { state: 'stale' }
    if (callback.userId !== undefined && callback.userId !== transcript.user_id) return { state: 'stale' }
    // Before the status: an orphaned start is one even when the job has since failed.
    if (callback.requestId !== undefined && job.engine_request_id && ![job.engine_request_id, job.engine_failure_id].includes(callback.requestId)) return { state: 'orphaned' }
    if (job.status === 'completed') return { state: 'done' }
    // A failed job without a request id was given up on while the engine had
    // taken the start: its answer was lost, so nothing of ours names it.
    if (job.status === 'error') return { state: job.engine_request_id ? 'failed' : 'orphaned' }
    // A job starts processing and gets its request id in one write.
    if (job.status !== 'processing' || !job.engine_request_id) return { state: 'not_ready' }
    return { state: 'active', requestId: job.engine_request_id, ownerId: transcript.user_id, resultObjectKey: job.result_object_key }
}
