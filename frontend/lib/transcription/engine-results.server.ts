/**
 * What an engine's callback does to our records: store its result and link it
 * to the job, or fail the job. Both name one exact job attempt and repeat
 * their checks in the write itself, since the job can change after it was
 * read: a result for one attempt never touches another, a failed job is never
 * linked, and a job with a linked result is never failed. Passing a result on
 * twice is harmless: save_transcript_segments refuses all but the running job.
 */

import type { DbClient } from '@/infra/supabase/types'
import type { Json } from '@/infra/supabase/database.types'
import { sendInngestEvent } from '@/infra/inngest/client'
import { getTranscriptionResultPath } from '@/infra/supabase/storage-files'
import {
    removeTranscriptionResult,
    uploadTranscriptionResult,
} from '@/infra/supabase/transcription-results.server'
import type { Attempt, EngineCallback } from '@/core/transcription/attempt'
import { causeToKeep, withoutAddresses } from '@/core/transcription/diagnosis'
import { readAttempt } from '@/lib/transcription/attempt.server'

/**
 * A callback that carries its whole result (Deepgram's): store it at the exact
 * job attempt's own key, then pass it to Inngest (deepgram/callback), which
 * links it and hands it off with retries of its own (lib/inngest/functions/
 * handle-deepgram-callback.ts). A request cut off at any point holds nothing
 * up: the engine's retry finds the file stored and sends the same event.
 *
 * Only a callback whose request the job already carries writes the job's file
 * (two requests started for one job would otherwise compete for it): until
 * then it is `not_ready`, for the engine to retry. The job is read again after
 * the upload, so a file uploaded while its transcript was being deleted is
 * removed here; a delete after that read is caught by the delete route's own
 * sweep. Throws when a read, the upload, a removal or the send fails, so the
 * engine retries.
 */
export async function stageDeepgramResult({ supabase, callback, rawBody }: {
    supabase: DbClient
    /** Names the owner too, whose folder the result goes in. */
    callback: Required<EngineCallback>
    /** The validated result, exactly as the engine sent it. */
    rawBody: string
}): Promise<'passed_on' | 'not_ready' | 'ignored'> {
    const { transcriptId, jobId, requestId, userId } = callback
    const resultKey = getTranscriptionResultPath(userId, transcriptId, jobId)

    const { state: before } = await readAttempt(supabase, callback)
    if (before === 'not_ready') return 'not_ready'
    if (before === 'gone') {
        // An earlier delivery may have uploaded before the delete and failed
        // to clean up; removing a file that is not there is fine.
        await removeTranscriptionResult(supabase, resultKey, 'stageDeepgramResult')
        return 'ignored'
    }
    // A result that comes after its job was given up on is kept, not passed on:
    // starting the transcript again uses it (reuse-result.server.ts).
    if (before !== 'active' && before !== 'failed') return 'ignored'

    await uploadTranscriptionResult(supabase, resultKey, rawBody)

    const { state: after } = await readAttempt(supabase, callback)
    if (after === 'gone') {
        await removeTranscriptionResult(supabase, resultKey, 'stageDeepgramResult')
        return 'ignored'
    }
    // Changed during the upload (failed, finished by another delivery): the
    // file stays in the transcript's own folder, and nothing is passed on.
    if (after !== 'active') return 'ignored'

    await sendInngestEvent({
        name: 'deepgram/callback',
        // A redelivery of the same result becomes the same event.
        id: `deepgram-callback:${requestId}`,
        data: { transcriptId, jobId, requestId, userId },
    })
    return 'passed_on'
}

/** `stored`: our copy is stored and linked, by this call or an earlier one. Otherwise, why it was not. */
export type StoreOutcome = 'stored' | Exclude<Attempt['state'], 'active' | 'not_ready'>

/**
 * Store an attempt's result and link it to its job. Safe to repeat: a result
 * linked already is neither fetched nor stored again. Throws when it should be
 * tried again.
 */
export async function storeEngineResult({ supabase, callback, fetchBody }: {
    supabase: DbClient
    callback: EngineCallback
    /** The validated result, exactly as the engine sent it; null when it is at the job's key already. */
    fetchBody: (() => Promise<string>) | null
}): Promise<StoreOutcome> {
    const { transcriptId, jobId } = callback
    const before = await readAttempt(supabase, callback)
    if (before.state === 'not_ready') throw notReady(callback)
    if (before.state !== 'active') return before.state
    if (before.resultObjectKey) return 'stored'

    const resultKey = getTranscriptionResultPath(before.ownerId, transcriptId, jobId)
    if (fetchBody) await uploadTranscriptionResult(supabase, resultKey, await fetchBody())

    const { data: linked, error } = await supabase
        .from('jobs')
        .update({ result_object_key: resultKey })
        .eq('id', jobId)
        .eq('transcript_id', transcriptId)
        .eq('engine_request_id', before.requestId)
        .eq('status', 'processing')
        .select('id')
    if (error) throw new Error(`Failed to link the result of job ${jobId}: ${error.message}`)
    if (linked.length > 0) return 'stored'

    // The attempt changed during the upload. Its file stays in the
    // transcript's own folder, unless the transcript itself is gone: its delete
    // may have swept the folder before this upload landed.
    const { state: after } = await readAttempt(supabase, callback)
    if (after === 'active' || after === 'not_ready') throw new Error(`Job ${jobId} refused its result; trying again`)
    if (after === 'gone') await removeLeftBehind(supabase, resultKey)
    return after
}

/** A retry could not find this file again (its owner went with the transcript), so a failure is logged with the path. */
async function removeLeftBehind(supabase: DbClient, resultKey: string): Promise<void> {
    try {
        await removeTranscriptionResult(supabase, resultKey, 'storeEngineResult')
    } catch (error) {
        console.error(`[engine-results] ${resultKey} may be left behind by a deleted transcript:`, error instanceof Error ? error.message : error)
    }
}

function failure(message: string, detail: string) {
    const now = new Date().toISOString()
    return {
        status: 'error',
        finished_at: now,
        updated_at: now,
        error_message: message,
        error_type: 'transcription_error',
        error_detail: causeToKeep(detail),
    }
}

/**
 * The job's history, which transition_job_status keeps for the writes that go
 * through it. A write of its own, so losing it never undoes the failure.
 */
async function recordFailure(supabase: DbClient, jobId: string, from: string, context: string, detail: string): Promise<void> {
    const { error } = await supabase
        .from('job_events')
        .insert({ job_id: jobId, from_status: from, to_status: 'error', metadata: { context, detail: causeToKeep(detail) } })
    if (error) console.error(`[engine-results] Failed to record that job ${jobId} failed:`, error)
}

/**
 * Fail a job that has no request at an engine yet, only while it still has the
 * status it was read with: one that has started since is left alone. False
 * when it had moved on.
 */
export async function failUnstartedJob({ supabase, jobId, status, message, detail }: {
    supabase: DbClient
    jobId: string
    status: string
    /** What the person is told. */
    message: string
    /** The cause, for us. */
    detail: string
}): Promise<boolean> {
    const { data: failed, error } = await supabase
        .from('jobs')
        .update(failure(message, detail))
        .eq('id', jobId)
        .eq('status', status)
        .select('id')
    if (error) throw new Error(`Failed to fail job ${jobId}: ${error.message}`)
    if (failed.length === 0) return false
    await recordFailure(supabase, jobId, status, 'failUnstartedJob', detail)
    return true
}

/**
 * `recorded`: this call failed the job. `linked`: its result arrived first, so
 * it is not a failure. Otherwise, why there was nothing to fail.
 */
export type FailOutcome = 'recorded' | 'linked' | Exclude<Attempt['state'], 'active'>

/**
 * Fail exactly the attempt a callback names, unless a result is linked to it.
 * The write holds the checks again, so a result linked since the read wins.
 * Throws when it should be tried again.
 */
export async function failAttempt({ supabase, callback, message, detail }: {
    supabase: DbClient
    callback: EngineCallback
    /** What the person is told. */
    message: string
    /** The cause, for us. */
    detail: string
}): Promise<FailOutcome> {
    const { transcriptId, jobId } = callback
    const attempt = await readAttempt(supabase, callback)
    if (attempt.state !== 'active') return attempt.state
    if (attempt.resultObjectKey) return 'linked'

    const { data: failed, error } = await supabase
        .from('jobs')
        .update(failure(message, detail))
        .eq('id', jobId)
        .eq('transcript_id', transcriptId)
        .eq('engine_request_id', attempt.requestId)
        .eq('status', 'processing')
        .is('result_object_key', null)
        .select('id')
    if (error) throw new Error(`Failed to fail job ${jobId}: ${error.message}`)
    if (failed.length === 0) throw new Error(`Job ${jobId} changed while it was being failed; trying again`)
    await recordFailure(supabase, jobId, 'processing', 'failAttempt', detail)
    return 'recorded'
}

/**
 * The same for a callback that names only its request (Deepgram's errors): the
 * job is the one that carries it, never whichever job happens to be running.
 * `not_ready` also when no job carries it yet.
 */
export async function failRequest({ supabase, requestId, message, detail }: {
    supabase: DbClient
    requestId: string
    message: string
    detail: string
}): Promise<FailOutcome> {
    const { data: job, error } = await supabase
        .from('jobs')
        .select('id, transcript_id')
        .eq('engine_request_id', requestId)
        .maybeSingle()
    if (error) throw new Error(`Failed to find the job of request ${requestId}: ${error.message}`)
    if (!job) return 'not_ready'
    return failAttempt({ supabase, callback: { transcriptId: job.transcript_id, jobId: job.id, requestId }, message, detail })
}

export function notReady({ jobId, requestId }: EngineCallback): Error {
    return new Error(`Job ${jobId} has not saved request ${requestId} yet`)
}

/** Record trouble that fails no job, for us to look at (scripts/list-failures.ts). Never throws. */
export async function recordFailedEvent(supabase: DbClient, event: {
    event_name: string
    event_data: Json
    error_message: string
    transcript_id?: string | null
    job_id?: string | null
}): Promise<void> {
    const { error } = await supabase
        .from('failed_events')
        .insert({ ...event, error_message: withoutAddresses(event.error_message).slice(0, 1000) })
    if (error) console.error(`[engine-results] Failed to record ${event.event_name}:`, error)
}
