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
