import { z } from 'zod'
import {
    MeetingDaysSchema, SearchAnswerSchema, SearchFiltersSchema, SearchLineSchema, SearchRequestSchema, TranscriptOpeningSchema,
    type MeetingDays, type SearchAnswer, type SearchFilters, type SearchLine, type SearchRequest, type TranscriptOpening,
} from '@/contracts/search'
import { createClient } from '@/infra/supabase/client'
import { callRpc, requestArgs } from './rpc'

/** Searches the account's finished transcripts. Aborting `signal` drops the request. */
export async function searchTranscripts(request: SearchRequest, signal?: AbortSignal): Promise<SearchAnswer> {
    const checked = requestArgs(SearchRequestSchema, request)
    return callRpc('search_transcripts', {
        p_terms: checked.terms,
        p_filters: checked.filters,
        p_time_zone: checked.timeZone,
        p_near: checked.near ?? false,
        p_transcript_offset: checked.transcriptOffset ?? 0,
        ...(checked.transcriptId ? { p_transcript_id: checked.transcriptId } : {}),
        p_line_offset: checked.lineOffset ?? 0,
    }, SearchAnswerSchema, signal)
}

/** How many meetings each day has, under every filter but the date. */
export async function fetchMeetingDays(filters: SearchFilters, timeZone: string, signal?: AbortSignal): Promise<MeetingDays> {
    return callRpc('search_meeting_days', {
        p_filters: requestArgs(SearchFiltersSchema, filters),
        p_time_zone: timeZone,
    }, MeetingDaysSchema, signal)
}

/** Who spoke in a transcript and how it starts. */
export async function fetchTranscriptOpening(transcriptId: string, signal: AbortSignal): Promise<TranscriptOpening> {
    return callRpc('transcript_opening', { p_transcript_id: transcriptId }, TranscriptOpeningSchema, signal)
}

/**
 * A line as it is now, with the two before it and the two after, in order.
 * Null when it is no longer there, or no longer at that time.
 */
export async function fetchLinesAround(
    transcriptId: string,
    line: Pick<SearchLine, 'id' | 'start_ms'>,
    signal: AbortSignal
): Promise<SearchLine[] | null> {
    const read = (side: 'lt' | 'gt', count: number) => createClient()
        .from('segments')
        .select('id, start_ms, speaker_id, text')
        .eq('transcript_id', transcriptId)
        // Lines are in order of time, then id. The line itself comes with those after it.
        .or(`start_ms.${side}.${line.start_ms},and(start_ms.eq.${line.start_ms},id.${side === 'gt' ? 'gte' : 'lt'}.${line.id})`)
        .order('start_ms', { ascending: side === 'gt' })
        .order('id', { ascending: side === 'gt' })
        .limit(count)
        .abortSignal(signal)
        .throwOnError()
    const [before, after] = await Promise.all([read('lt', 2), read('gt', 3)])
    const lines = z.array(SearchLineSchema)
    const from = lines.parse(after.data)
    return from[0]?.id === line.id ? [...lines.parse(before.data).reverse(), ...from] : null
}
