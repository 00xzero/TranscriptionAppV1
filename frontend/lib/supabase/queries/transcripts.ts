import { createClient } from '@/infra/supabase/client'
import type { Transcript, TranscriptSummary, TranscriptUpdate } from '@/contracts/db'
import { TranscriptSchema, TranscriptSummarySchema, WaveformStatusSchema } from '@/contracts/db'
import { callRpc, paginateRows } from './rpc'
import { z } from 'zod'

// ============================================================================
// Transcripts
// ============================================================================

// A literal so Supabase can type the projection; tests pin it to the schema's keys.
const TRANSCRIPT_SUMMARY_COLUMNS =
    'id, project_id, title, status, duration_seconds, created_at, updated_at'
const TranscriptSummariesSchema = z.array(TranscriptSummarySchema)

/**
 * Fetch the compact transcript index for the current user.
 */
export async function fetchTranscriptSummaries(): Promise<TranscriptSummary[]> {
    const supabase = createClient()
    const rows = await paginateRows<{ id: string }>((from, to) =>
        supabase
            .from('transcripts')
            .select(TRANSCRIPT_SUMMARY_COLUMNS)
            .order('created_at', { ascending: false })
            .order('id', { ascending: true })
            .range(from, to)
    )
    return TranscriptSummariesSchema.parse(rows)
}


/**
 * Fetch a single transcript by ID.
 */
export async function fetchTranscriptById(id: string): Promise<Transcript | null> {
    const supabase = createClient()
    const { data, error } = await supabase
        .from('transcripts')
        .select('*')
        .eq('id', id)
        .single()

    if (error) {
        if (error.code === 'PGRST116') return null // Not found
        throw error
    }
    // Unchecked, as before: status, engine and language are text columns held
    // by CHECKs, so the generated row says string where Transcript is narrower.
    return data as Transcript
}

export async function fetchTranscriptWaveformStatus(id: string) {
    const { data, error } = await createClient()
        .from('transcripts')
        .select('waveform_status')
        .eq('id', id)
        .single()
    if (error) throw error
    return WaveformStatusSchema.parse(data?.waveform_status)
}

/**
 * Fetch error info for a transcript's latest failed job.
 */
export async function fetchJobError(transcriptId: string): Promise<{
    error: string
    error_type: string
} | null> {
    const supabase = createClient()
    const { data, error } = await supabase
        .from('jobs')
        .select('error_message, error_type')
        .eq('transcript_id', transcriptId)
        .eq('status', 'error')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()

    if (error || !data) return null

    if (!data.error_message) return null

    return {
        error: data.error_message,
        error_type: data.error_type || 'transcription_error',
    }
}

/**
 * Update a transcript.
 */
export async function updateTranscript(
    id: string,
    updates: TranscriptUpdate
): Promise<Transcript> {
    const supabase = createClient()
    const { data, error } = await supabase
        .from('transcripts')
        .update(updates)
        .eq('id', id)
        .select()
        .single()

    if (error) throw error
    // Unchecked, as before (see fetchTranscriptById).
    return data as Transcript
}

/**
 * Set a transcript's title, expecting the title it replaces. A title changed
 * elsewhere since is refused (SP002); already holding the new title passes, so
 * a save whose answer was lost can be sent again.
 */
export async function updateTranscriptTitleGuarded(
    id: string,
    expectedTitle: string | null,
    title: string | null
): Promise<Transcript> {
    return callRpc('update_transcript_title_guarded', {
        p_transcript_id: id,
        p_expected_title: expectedTitle,
        p_title: title,
    }, TranscriptSchema)
}
