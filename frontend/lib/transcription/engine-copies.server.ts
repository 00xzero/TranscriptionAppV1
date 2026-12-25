/**
 * Copies of a transcript still held by Soniox or AssemblyAI that we have no
 * more use for. A row stays until the engine confirms its copy is gone
 * (lib/inngest/functions/delete-engine-copies.ts). Deleting a transcript queues
 * its jobs' copies too, by a database trigger.
 */

import type { DbClient } from '@/infra/supabase/types'
import type { TranscriptionEngine } from '@/contracts/transcription-options'
import { isReusedRequest } from '@/core/transcription/attempt'

/** Safe to repeat. Deepgram keeps no copy, and a reused result was never a job of its own. */
export async function queueEngineCopy(supabase: DbClient, engine: TranscriptionEngine, requestId: string): Promise<void> {
    if (engine === 'deepgram' || isReusedRequest(requestId)) return
    const { error } = await supabase
        .from('engine_copies_to_delete')
        .upsert({ engine, request_id: requestId }, { onConflict: 'engine,request_id', ignoreDuplicates: true })
    if (error) throw new Error(`Failed to queue ${engine}'s copy of ${requestId} for deletion: ${error.message}`)
}

/**
 * A failed attempt's copy is kept at the engine for the next start to use. Once
 * a result of this transcript is in our own Storage, none of them is needed.
 * Safe to repeat.
 */
export async function queueFailedAttemptsCopies(supabase: DbClient, engine: TranscriptionEngine, transcriptId: string): Promise<void> {
    if (engine === 'deepgram') return
    const { data: failed, error } = await supabase
        .from('jobs')
        .select('engine_request_id')
        .eq('transcript_id', transcriptId)
        .eq('status', 'error')
        .not('engine_request_id', 'is', null)
    if (error) throw new Error(`Failed to read the failed jobs of transcript ${transcriptId}: ${error.message}`)
    for (const { engine_request_id } of failed) {
        if (engine_request_id) await queueEngineCopy(supabase, engine, engine_request_id)
    }
}
