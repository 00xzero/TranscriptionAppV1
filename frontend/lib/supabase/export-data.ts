/**
 * Shared data-fetching logic for export routes.
 *
 * Centralizes authentication, transcript/segments/speakers fetching,
 * and speaker label resolution for every export format.
 */
import type { DbClient } from '@/infra/supabase/types'
import type { Segment, Transcript } from '@/contracts/db'
import type { ExportSegment } from '@/core/exports'
import {
    resolveSpeakerPresentation,
    type LabelledPerson,
    type LabelledSpeaker,
    type SpeakerPresentation,
} from '@/core/speakers/labels'
import { paginateAllRows } from '@/lib/supabase/queries'
import { getCurrentUser } from '@/lib/auth/current-user.server'

export interface ExportData {
    transcript: Transcript
    exportSegments: ExportSegment[]
    speakers: SpeakerPresentation
}

export interface ExportError {
    error: string
    status: number
}

export type ExportDataResult =
    | { success: true; data: ExportData }
    | { success: false; error: ExportError }

const NOT_FOUND: ExportDataResult = {
    success: false,
    error: { error: 'Transcript not found', status: 404 },
}

// A transcript speaker with its linked person and that person's organisation,
// embedded through the composite owner foreign keys.
type ExportSpeakerRow = LabelledSpeaker & {
    person: { id: string; name: string; organisation: { name: string } | null } | null
}

// One literal, so the typed client can read the embed.
const EXPORT_SPEAKER_COLUMNS =
    'id, ordinal, custom_label, person_id, person:people!speakers_person_owner_fk(id, name, organisation:organisations!people_organisation_owner_fk(name))'

/**
 * Fetch all segments for a transcript with pagination to avoid PostgREST's
 * default 1000-row limit truncating long transcripts.
 */
async function fetchAllTranscriptSegments(
    supabase: DbClient,
    transcriptId: string
): Promise<Segment[]> {
    return paginateAllRows<Segment>(supabase, 'segments', transcriptId, 'start_ms')
}

/**
 * Fetch all data needed for transcript export.
 *
 * Handles authentication check, transcript lookup, segments, and speakers.
 * Returns structured data or error response details.
 */
export async function fetchExportData(
    supabase: DbClient,
    transcriptId: string
): Promise<ExportDataResult> {
    const user = await getCurrentUser(supabase)
    if (!user) {
        return {
            success: false,
            error: { error: 'Unauthorized', status: 401 },
        }
    }

    // Fetch transcript
    const { data: transcript, error: transcriptError } = await supabase
        .from('transcripts')
        .select('*')
        .eq('id', transcriptId)
        .maybeSingle()

    // A read that failed says nothing about the transcript: only an answer with no row means it is gone.
    if (transcriptError) {
        console.error('Error fetching transcript:', transcriptError)
        return {
            success: false,
            error: { error: 'Failed to fetch transcript data', status: 500 },
        }
    }
    if (!transcript) return NOT_FOUND
    // Until it is completed its text is missing or partial.
    if (transcript.status !== 'completed') {
        return {
            success: false,
            error: { error: 'Transcript is not finished', status: 409 },
        }
    }

    // Fetch segments
    let segments: Segment[] = []
    try {
        segments = await fetchAllTranscriptSegments(supabase, transcriptId)
    } catch (error) {
        console.error('Error fetching segments:', error)
        return {
            success: false,
            error: { error: 'Failed to fetch transcript data', status: 500 },
        }
    }

    // Fetch speakers with their linked people
    const { data, error: speakersError } = await supabase
        .from('speakers')
        .select(EXPORT_SPEAKER_COLUMNS)
        .eq('transcript_id', transcriptId)

    if (speakersError) {
        console.error('Error fetching speakers:', speakersError)
        return {
            success: false,
            error: { error: 'Failed to fetch speaker data', status: 500 },
        }
    }

    // Deleted while its text was being read, it may have come back empty or cut short.
    const { data: still, error: stillError } = await supabase
        .from('transcripts')
        .select('id')
        .eq('id', transcriptId)
        .maybeSingle()
    if (stillError) {
        console.error('Error checking the transcript again:', stillError)
        return {
            success: false,
            error: { error: 'Failed to fetch transcript data', status: 500 },
        }
    }
    if (!still) return NOT_FOUND

    const speakers: ExportSpeakerRow[] = data ?? []
    const people: LabelledPerson[] = speakers.flatMap(({ person }) => person
        ? [{ id: person.id, name: person.name, organisation_name: person.organisation?.name ?? null }]
        : [])

    // Convert DB segments to the lean export view model.
    const exportSegments: ExportSegment[] = segments.map((segment: Segment) => ({
        speaker_id: segment.speaker_id,
        start_ms: segment.start_ms,
        end_ms: segment.end_ms,
        text: segment.text,
    }))

    return {
        success: true,
        data: {
            transcript: transcript as Transcript,
            exportSegments,
            // Segments arrive in transcript order, which the resolver needs for
            // first appearance.
            speakers: resolveSpeakerPresentation(speakers, segments, people),
        },
    }
}
