import {
    MeetingDaysSchema, SearchAnswerSchema, SearchFiltersSchema, SearchRequestSchema,
    type MeetingDays, type SearchAnswer, type SearchFilters, type SearchRequest,
} from '@/contracts/search'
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
