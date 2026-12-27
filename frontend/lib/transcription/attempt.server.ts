/** Reads the rows core/transcription/attempt.ts decides from. */

import type { DbClient } from '@/infra/supabase/types'
import { classifyAttempt, type Attempt, type EngineCallback } from '@/core/transcription/attempt'

/** Throws when the rows cannot be read, so the caller is retried rather than guess. */
export async function readAttempt(supabase: DbClient, callback: EngineCallback): Promise<Attempt> {
    const [transcript, job] = await Promise.all([
        supabase.from('transcripts').select('user_id').eq('id', callback.transcriptId).maybeSingle(),
        supabase
            .from('jobs')
            .select('transcript_id, status, engine_request_id, engine_failure_id, result_object_key')
            .eq('id', callback.jobId)
            .maybeSingle(),
    ])
    const error = transcript.error ?? job.error
    if (error) throw new Error(`Failed to read job ${callback.jobId}: ${error.message}`)
    return classifyAttempt({ transcript: transcript.data, job: job.data }, callback)
}
