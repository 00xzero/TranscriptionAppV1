/**
 * A failed transcript started again: the result an earlier attempt already had
 * is copied to the new job, so the engine is neither asked nor paid twice. The
 * options are fixed on the transcript, but a start can leave out its key terms:
 * a result made then lacks them, and is still used rather than paid for again.
 *
 * Whatever can't be read throws. Not knowing whether there is a result is no
 * reason to pay for another, so the caller tries again, or fails the start.
 */

import type { DbClient } from '@/infra/supabase/types'
import type { TranscriptionEngine } from '@/contracts/transcription-options'
import { getTranscriptionResultPath, RESULTS_BUCKET } from '@/infra/supabase/storage-files'
import {
    downloadTranscriptionResult,
    removeTranscriptionResult,
    uploadTranscriptionResult,
} from '@/infra/supabase/transcription-results.server'
import { isReusedRequest, reusedRequestId } from '@/core/transcription/attempt'
import { getEngine } from '@/lib/transcription/engines.server'
import { readSourceRow } from '@/lib/media/source-row'

type JobOwner = { userId: string; transcriptId: string; jobId: string }

/** After this many reuses in a row have failed, the result itself is the trouble: the engine is asked afresh. */
const MAX_REUSES = 3
/** How many failed jobs the engine is asked about; every one's stored result counts. */
const MAX_ENGINE_LOOKUPS = 5

/** The request id to run this job under, with the result stored at the job's key; null when there is none to reuse. */
export async function reuseEarlierResult(
    supabase: DbClient,
    { engine, userId, transcriptId, jobId }: JobOwner & { engine: TranscriptionEngine }
): Promise<string | null> {
    const { data: files, error: listError } = await supabase.storage
        .from(RESULTS_BUCKET)
        .list(`${userId}/${transcriptId}`, { limit: 1000 })
    if (listError) throw new Error(`Failed to list the results of transcript ${transcriptId}: ${listError.message}`)
    const stored = new Set(files.map(({ name }) => name))
    // Copied already, by a run of this step whose answer was lost.
    if (stored.has(`${jobId}.json.gz`)) return reusedRequestId(jobId)

    const { data, error } = await supabase
        .from('jobs')
        .select('id, engine_request_id')
        .eq('transcript_id', transcriptId)
        .eq('status', 'error')
        .order('created_at', { ascending: false })
    if (error) throw new Error(`Failed to read the earlier jobs of transcript ${transcriptId}: ${error.message}`)
    const failed = data
    const requestIds = failed.flatMap((job) => job.engine_request_id ?? [])
    if (requestIds.length >= MAX_REUSES && requestIds.slice(0, MAX_REUSES).every(isReusedRequest)) return null

    const body = await earlierResult()
    if (body === null) return null
    await uploadTranscriptionResult(supabase, getTranscriptionResultPath(userId, transcriptId, jobId), body)
    return reusedRequestId(jobId)

    async function earlierResult(): Promise<string | null> {
        // Also one that never got a request id: it timed out just after the copy.
        const kept = failed.find((job) => stored.has(`${job.id}.json.gz`))
        if (kept) return downloadTranscriptionResult(supabase, getTranscriptionResultPath(userId, transcriptId, kept.id))

        const { status, fetchResult } = getEngine(engine)
        if (!status || !fetchResult) return null
        const asked = requestIds.filter((requestId) => !isReusedRequest(requestId)).slice(0, MAX_ENGINE_LOOKUPS)
        for (const requestId of asked) {
            // One still running was given up on after hours of waiting, so it
            // is not waited for again.
            if (await status(requestId) === 'completed') return fetchResult(requestId)
        }
        return null
    }
}

/** A copy made while its transcript was being deleted would outlive it. Does nothing while the transcript exists. */
export async function removeResultOfDeletedTranscript(
    supabase: DbClient,
    { userId, transcriptId, jobId }: JobOwner
): Promise<void> {
    if (await readSourceRow(supabase, transcriptId)) return
    await removeTranscriptionResult(supabase, getTranscriptionResultPath(userId, transcriptId, jobId), 'reuseEarlierResult')
}
