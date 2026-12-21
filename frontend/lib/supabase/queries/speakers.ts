import { createClient } from '@/infra/supabase/client'
import type { Speaker, SegmentSpeakerChange, SegmentSpeakerAssignment } from '@/contracts/db'
import { ReassignSegmentsResultSchema, SpeakerSchema } from '@/contracts/db'
import { requestArgs, callRpc, emptyIfNull, SegmentSpeakerChangesSchema } from './rpc'

// ============================================================================
// Speakers
// ============================================================================

/**
 * Fetch all speakers for a transcript.
 */
export async function fetchSpeakers(transcriptId: string): Promise<Speaker[]> {
    const supabase = createClient()
    const { data, error } = await supabase
        .from('speakers')
        .select('*')
        .eq('transcript_id', transcriptId)
        // Only for a stable order: labels and colours follow first appearance
        // in the transcript, not this list.
        .order('ordinal', { ascending: true })

    if (error) throw error
    return data || []
}

/**
 * Rename a speaker that has a transcript-local label. `expectedCustomLabel` is
 * the value last read; the database refuses the write if it has changed since.
 */
export async function setSpeakerCustomLabel(
    speakerId: string,
    expectedCustomLabel: string,
    customLabel: string
): Promise<Speaker> {
    return callRpc('set_speaker_custom_label', {
        p_speaker_id: speakerId,
        p_expected_custom_label: expectedCustomLabel,
        p_custom_label: customLabel,
    }, SpeakerSchema)
}

/**
 * Reassign segments of one transcript, all or nothing. Each change names the
 * speaker the segment is expected to hold and its new speaker.
 */
export async function reassignSegments(
    transcriptId: string,
    changes: SegmentSpeakerChange[]
): Promise<SegmentSpeakerAssignment[]> {
    return callRpc('reassign_segments', {
        p_transcript_id: transcriptId,
        p_changes: requestArgs(SegmentSpeakerChangesSchema, changes),
    }, emptyIfNull(ReassignSegmentsResultSchema))
}
