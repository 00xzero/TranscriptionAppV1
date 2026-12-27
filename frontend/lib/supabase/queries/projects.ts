import { createClient } from '@/infra/supabase/client'
import { getCurrentUserId } from '@/lib/auth/current-user-id'
import type {
    MoveTranscriptsResult,
    Project,
    ProjectPeople,
    ProjectSpeakerSummary,
    ReturnTranscriptsResult,
} from '@/contracts/db'
import {
    MoveTranscriptsResultSchema,
    ProjectPeopleSchema,
    ProjectSpeakerSummariesResultSchema,
    ReturnTranscriptsResultSchema,
} from '@/contracts/db'
import { callRpc, paginateRows } from './rpc'

// ============================================================================
// Projects
// ============================================================================

export type CreateProjectInput = {
    name: string
    parent_id: string | null
}

export async function fetchProjects(signal: AbortSignal): Promise<Project[]> {
    const supabase = createClient()
    return paginateRows<Project>((from, to) =>
        supabase
            .from('projects')
            .select('*')
            .order('name', { ascending: true })
            .order('id', { ascending: true })
            .abortSignal(signal)
            .range(from, to)
    )
}

export async function createProject(input: CreateProjectInput): Promise<Project> {
    const supabase = createClient()
    const userId = await getCurrentUserId(supabase)
    if (!userId) throw new Error('You must be signed in to create a project.')

    const { data, error } = await supabase
        .from('projects')
        .insert({ ...input, user_id: userId })
        .select()
        .single()

    if (error) throw error
    return data
}

export async function renameProject(id: string, name: string): Promise<Project> {
    const supabase = createClient()
    const { data, error } = await supabase
        .from('projects')
        .update({ name })
        .eq('id', id)
        .select()
        .single()

    if (error) throw error
    return data
}

/** Longer than the database gives a statement, so that a slow answer is still heard. */
const MOVE_LIMIT_MS = 20_000

/**
 * Gives up on a move that hears nothing, which its dialog or its Undo is
 * waiting for. It may have gone through all the same: the error is one of an
 * unknown outcome (`isUncertainOutcome`).
 */
async function withinMoveLimit<T>(send: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const limit = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    // Raced, not only aborted: the wait can also be for a sign-in token, before there is a request to abort.
    const expired = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
            reject(Object.assign(new Error('The move took too long to answer.'), { code: '' }))
            limit.abort()
        }, MOVE_LIMIT_MS)
    })
    try {
        return await Promise.race([send(limit.signal), expired])
    } finally {
        clearTimeout(timer)
    }
}

/**
 * Moves transcripts into a project, or to Unfiled (null), in one statement, and
 * says which project each came from. A missing or marked project refuses the
 * whole call. The rest have moved even when some are missing, so those are
 * reported, not thrown.
 */
export async function moveTranscripts(ids: string[], projectId: string | null): Promise<MoveTranscriptsResult> {
    // A function, so that the ids travel in the request's body: in an address,
    // a few hundred are more than a gateway may accept.
    return withinMoveLimit((signal) => callRpc('move_transcripts', {
        p_ids: [...new Set(ids)],
        p_project_id: projectId,
    }, MoveTranscriptsResultSchema, signal))
}

/**
 * Undoes a move: takes back to `to` only those still in `from`, where the move
 * put them. Null is Unfiled for either. Safe to send again after a lost answer.
 */
export async function returnTranscriptsToProject(
    ids: string[],
    from: string | null,
    to: string | null
): Promise<ReturnTranscriptsResult> {
    return withinMoveLimit((signal) => callRpc('return_transcripts_to_project', {
        p_ids: [...new Set(ids)],
        p_from: from,
        p_to: to,
    }, ReturnTranscriptsResultSchema, signal))
}

export async function fetchProjectBranchTranscriptCount(id: string): Promise<number> {
    const supabase = createClient()
    const { data, error } = await supabase.rpc('project_branch_transcript_count', { p_id: id })

    if (error) throw error
    return data ?? 0
}

/**
 * Speaker avatar summaries for a set of projects, in one request.
 *
 * Deliberately uncapped: the Library asks for at most RECENT_PROJECT_LIMIT ids
 * and the project header for one, so a cap would guard nothing — and silently
 * truncating the input would return incomplete results that look complete.
 *
 * Returns a Map because absent is not the same as zero: a missing key means the
 * project is not the caller's, is being deleted, or is gone, while a present
 * entry with speaker_count 0 means it simply has no speakers yet.
 */
export async function fetchProjectSpeakerSummaries(
    projectIds: string[],
    options: { includeDescendants: boolean; previewLimit?: number }
): Promise<Map<string, ProjectSpeakerSummary>> {
    if (projectIds.length === 0) return new Map()

    const supabase = createClient()
    const { data, error } = await supabase.rpc('project_speaker_summaries', {
        p_project_ids: projectIds,
        p_include_descendants: options.includeDescendants,
        p_preview_limit: options.previewLimit ?? 4,
    })

    if (error) throw error

    const parsed = ProjectSpeakerSummariesResultSchema.safeParse(data ?? [])
    if (!parsed.success) {
        throw new Error('Malformed project_speaker_summaries response')
    }
    return new Map(parsed.data.map((row) => [row.project_id, row]))
}

/**
 * The people and unlinked voices across a project and every project nested in
 * it, for the project page's people dialog. Counted as the whole-branch
 * summary counts them.
 */
export async function fetchProjectPeople(projectId: string): Promise<ProjectPeople> {
    return callRpc('project_people', {
        p_project_id: projectId,
    }, ProjectPeopleSchema)
}
