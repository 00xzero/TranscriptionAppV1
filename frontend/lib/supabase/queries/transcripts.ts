import { createClient } from '@/infra/supabase/client'
import type { Transcript, TranscriptSummary } from '@/contracts/db'
import { TranscriptSchema, TranscriptSummarySchema, WaveformStatusSchema } from '@/contracts/db'
import { callRpc, paginateRows } from './rpc'
import { z } from 'zod'

// ============================================================================
// Transcripts
// ============================================================================

// A literal so Supabase can type the projection; tests pin it to the schema's keys.
const TRANSCRIPT_SUMMARY_COLUMNS =
    'id, project_id, title, status, source_object_key, duration_seconds, meeting_date, created_at, updated_at'
const TranscriptSummariesSchema = z.array(TranscriptSummarySchema)

/**
 * Fetch the compact transcript index for the current user.
 */
export async function fetchTranscriptSummaries(signal: AbortSignal): Promise<TranscriptSummary[]> {
    const supabase = createClient()
    const rows = await paginateRows<{ id: string }>((from, to) =>
        supabase
            .from('transcripts')
            .select(TRANSCRIPT_SUMMARY_COLUMNS)
            .order('created_at', { ascending: false })
            .order('id', { ascending: true })
            .abortSignal(signal)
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

export type JobError = { error: string; error_type: string }

/**
 * The message of each transcript's latest failed job, by transcript id. One
 * with no failed job, or whose job stored no message, is left out. The jobs
 * are embedded, one each, so a transcript's older failures can't crowd others
 * out of the API's row limit. The ids travel in the address: ask for a long
 * list in parts.
 */
export async function fetchJobErrors(transcriptIds: readonly string[]): Promise<Map<string, JobError>> {
    const { data, error } = await createClient()
        .from('transcripts')
        .select('id, jobs(error_message, error_type)')
        .in('id', transcriptIds)
        .eq('jobs.status', 'error')
        .order('created_at', { referencedTable: 'jobs', ascending: false })
        .limit(1, { referencedTable: 'jobs' })
    if (error) throw error

    const errors = new Map<string, JobError>()
    for (const { id, jobs: [job] } of data) {
        if (!job?.error_message) continue
        errors.set(id, { error: job.error_message, error_type: job.error_type || 'transcription_error' })
    }
    return errors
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

/**
 * Set the day of a transcript's meeting, or null for the day it was added,
 * expecting the one it replaces. Refused and resent as a title is.
 */
export async function setTranscriptMeetingDate(
    id: string,
    expectedDate: string | null,
    meetingDate: string | null
): Promise<Transcript> {
    return callRpc('set_transcript_meeting_date', {
        p_transcript_id: id,
        p_expected_date: expectedDate,
        p_meeting_date: meetingDate,
    }, TranscriptSchema)
}
