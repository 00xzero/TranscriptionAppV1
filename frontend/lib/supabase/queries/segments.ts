import { createClient } from '@/infra/supabase/client'
import type { DbClient } from '@/infra/supabase/types'
import type { SegmentTextEdit, Segment } from '@/contracts/db'
import { SegmentSchema, SpeakerSchema, SplitSegmentResultSchema } from '@/contracts/db'
import { requestArgs, callRpc, emptyIfNull, SegmentTextEditsSchema, paginateRows, type PageResult } from './rpc'
import { z } from 'zod'

// ============================================================================
// Transcript Rows
// ============================================================================

const FETCH_ALL_ROWS_SUPPORTED_TABLES = new Set(['segments'])

/**
 * Fetch all rows from a table with pagination to avoid PostgREST's
 * default 1000-row limit which silently truncates large result sets.
 */
export async function paginateAllRows<T extends { id: string }>(
    supabase: DbClient,
    table: 'segments',
    transcriptId: string,
    orderColumn: 'start_ms' = 'start_ms'
): Promise<T[]> {
    return paginateRows<T>((from, to) =>
        supabase
            .from(table)
            .select('*')
            .eq('transcript_id', transcriptId)
            .order(orderColumn, { ascending: true })
            .order('id', { ascending: true }) // tie-breaker for deterministic pagination
            // Cast kept: the caller picks T (a Zod row type), which the builder can't infer.
            .range(from, to) as unknown as PromiseLike<PageResult<T>>
    )
}

/**
 * Fetch all rows from a table with pagination to avoid PostgREST's
 * default 1000-row limit which silently truncates large result sets.
 *
 * Contract:
 * - `orderColumn` must exist on the target table.
 * - Default `orderColumn` is `start_ms`, used by transcript segments.
 * - This helper only supports `segments`; use `paginateAllRows`
 *   directly for other tables with an explicit order column.
 */
async function fetchAllRows<T extends { id: string }>(
    table: 'segments',
    transcriptId: string,
    orderColumn: 'start_ms' = 'start_ms'
): Promise<T[]> {
    const normalizedOrderColumn = orderColumn.trim()

    if (!normalizedOrderColumn) {
        throw new Error(
            `[fetchAllRows] Invalid orderColumn for table "${table}": "${orderColumn}". orderColumn must be a non-empty column name.`
        )
    }

    if (!FETCH_ALL_ROWS_SUPPORTED_TABLES.has(table)) {
        throw new Error(
            `[fetchAllRows] Unsupported table "${table}" for orderColumn "${normalizedOrderColumn}". Supported tables: segments.`
        )
    }

    const supabase = createClient()
    return paginateAllRows<T>(supabase, table, transcriptId, orderColumn)
}

/**
 * Fetch all segments for a transcript.
 */
export async function fetchSegments(transcriptId: string): Promise<Segment[]> {
    return fetchAllRows<Segment>('segments', transcriptId)
}

const EditorSegmentSnapshotSchema = z.object({
    segments: z.array(SegmentSchema),
    speakers: z.array(SpeakerSchema),
})
export type EditorSegmentSnapshot = z.infer<typeof EditorSegmentSnapshotSchema>

/** A transcript's segments and speakers as of one moment; null when it is gone. */
export async function fetchEditorSegmentSnapshot(transcriptId: string): Promise<EditorSegmentSnapshot | null> {
    return callRpc('get_editor_segment_snapshot', { p_transcript_id: transcriptId }, EditorSegmentSnapshotSchema.nullable())
}

const STORED_WORD_COLUMNS = 'id, start_ms, end_ms, text, punctuated_text, order_index'
const SegmentWordSetsSchema = z.array(z.object({
    id: z.guid(),
    revision: z.number().int().nonnegative(),
    words: z.array(z.unknown()),
}))
type SegmentWordSet = z.infer<typeof SegmentWordSetsSchema>[number]

/** Read the embedded words with their parent revision in each page. */
export async function fetchSegmentWordSets(transcriptId: string) {
    const supabase = createClient()
    const rows = await paginateRows<SegmentWordSet>((from, to) =>
        supabase
            .from('segments')
            .select(`id, revision, words(${STORED_WORD_COLUMNS})` as const)
            .eq('transcript_id', transcriptId)
            .order('start_ms', { ascending: true })
            .order('id', { ascending: true })
            .range(from, to)
    )
    return SegmentWordSetsSchema.parse(rows)
}

/**
 * Fetch transcript data for editor display.
 * Returns normalized data structure compatible with editor.
 */
export async function fetchTranscriptData(transcriptId: string): Promise<{
    items: Segment[]
}> {
    const segments = await fetchSegments(transcriptId)
    return { items: segments }
}

/**
 * Write segments' text, all or nothing. Each edit names the revision and the
 * text it expects, so text typed against an old shape, or over a change made
 * elsewhere, is refused (SP002). A segment already holding the new text
 * passes, so a write whose answer was lost can be sent again.
 */
export async function setSegmentTexts(edits: readonly SegmentTextEdit[]): Promise<Segment[]> {
    return callRpc('set_segment_texts_guarded', {
        p_edits: requestArgs(SegmentTextEditsSchema, edits),
    }, emptyIfNull(z.array(SegmentSchema)))
}

export type SplitSegmentRequest = {
    segmentId: string
    expectedRevision: number
    splitWordId: string
    firstText: string
    secondText: string
    newSegmentId: string
    expectedText: string
    expectedSpeakerId: string | null
}

/**
 * Split a segment before one of its words: that word onward, with secondText,
 * becomes the new segment. Returns both rows in display order. Replaying the
 * same request after a lost response returns the split it already made.
 */
export async function splitSegment(request: SplitSegmentRequest): Promise<[Segment, Segment]> {
    const [first, second] = await callRpc('split_segment', {
        p_segment_id: request.segmentId,
        p_expected_revision: request.expectedRevision,
        p_split_word_id: request.splitWordId,
        p_first_text: request.firstText,
        p_second_text: request.secondText,
        p_new_segment_id: request.newSegmentId,
        p_expected_text: request.expectedText,
        p_expected_speaker_id: request.expectedSpeakerId,
    }, SplitSegmentResultSchema)
    return [first, second]
}

export type RejoinSegmentsRequest = {
    segmentId: string
    expectedRevision: number
    nextSegmentId: string
    expectedNextRevision: number
    nextFirstWordId: string
    text: string
    expectedText: string
    expectedNextText: string
    expectedSpeakerId: string | null
    expectedNextSpeakerId: string | null
}

/**
 * Join the segment directly after a segment back into it, under the given
 * text. Returns the joined row. Replaying the same request after a lost
 * response returns the join it already made.
 */
export async function rejoinSegments(request: RejoinSegmentsRequest): Promise<Segment> {
    return callRpc('rejoin_segments', {
        p_segment_id: request.segmentId,
        p_expected_revision: request.expectedRevision,
        p_next_segment_id: request.nextSegmentId,
        p_expected_next_revision: request.expectedNextRevision,
        p_next_first_word_id: request.nextFirstWordId,
        p_text: request.text,
        p_expected_text: request.expectedText,
        p_expected_speaker_id: request.expectedSpeakerId,
        p_expected_next_text: request.expectedNextText,
        p_expected_next_speaker_id: request.expectedNextSpeakerId,
    }, SegmentSchema)
}
