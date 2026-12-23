import { createClient } from '@/infra/supabase/client'
import { getCurrentUserId } from '@/lib/auth/current-user-id'
import type { Project, ProjectPeople, ProjectSpeakerSummary } from '@/contracts/db'
import { ProjectPeopleSchema, ProjectSpeakerSummariesResultSchema } from '@/contracts/db'
import { UuidSchema } from '@/contracts/primitives'
import { z } from 'zod'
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

export async function moveTranscriptToProject(
    transcriptId: string,
    projectId: string | null
): Promise<string> {
    const supabase = createClient()
    const { data, error } = await supabase
        .from('transcripts')
        .update({ project_id: projectId })
        .eq('id', transcriptId)
        .select('id')
        .single()

    if (error) throw error
    if (!data || data.id !== transcriptId) {
        throw new Error('The transcript could not be moved because it is no longer available.')
    }
    return data.id
}

export type AddTranscriptsResult = {
    addedIds: string[]
    missingIds: string[]
}

/**
 * Adds transcripts to a project in one statement. Database errors (a missing or
 * marked project) reject the whole statement, so ids absent from the result are
 * rows RLS cannot see: in practice, transcripts deleted after they were selected.
 * The visible rows have already committed, so missing ids are reported, not thrown.
 */
export async function addTranscriptsToProject(
    ids: string[],
    projectId: string
): Promise<AddTranscriptsResult> {
    const uniqueIds = [...new Set(ids)]
    if (uniqueIds.length === 0) return { addedIds: [], missingIds: [] }

    // A function, so that the ids travel in the request's body: in an address,
    // a few hundred are more than a gateway may accept.
    const movedIds = new Set(await callRpc('move_transcripts_to_project', {
        p_ids: uniqueIds,
        p_project_id: projectId,
    }, z.array(UuidSchema)))
    return {
        addedIds: uniqueIds.filter((id) => movedIds.has(id)),
        missingIds: uniqueIds.filter((id) => !movedIds.has(id)),
    }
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
