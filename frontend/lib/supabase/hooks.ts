/**
 * The Library's transcripts and projects lists: live lists plus the changes a
 * person can make to them, shown at once and reconciled with the server.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { runBackgroundRealtimeRefetch, useLiveList } from './realtime'
import {
    fetchTranscriptSummaries,
    fetchProjects,
    createProject as createProjectQuery,
    renameProject as renameProjectQuery,
    moveTranscripts as moveTranscriptsQuery,
    returnTranscriptsToProject,
} from './queries'
import { buildProjectTree } from '@/core/projects/tree'
import { deleteTranscriptRequest } from '@/lib/transcripts/delete-client'
import { BeingDeletedError, isBeingDeleted, useDeletes } from '@/lib/transcripts/deleteQueue'
import { randomId } from '@/lib/ids'
import type {
    MoveTranscriptsResult,
    ReturnTranscriptsResult,
    TranscriptSummary,
    Project,
} from '@/contracts/db'
import type { CreateProjectInput } from './queries'

// ============================================================================
// Transcripts Hook
// ============================================================================

/** Re-insert a transcript in created_at-desc order unless it is already present. */
function restoreTranscript(
    transcripts: TranscriptSummary[],
    transcript: TranscriptSummary
): TranscriptSummary[] {
    if (transcripts.some((t) => t.id === transcript.id)) return transcripts

    const createdAt = Date.parse(transcript.created_at)
    const index = transcripts.findIndex((t) => Date.parse(t.created_at) < createdAt)
    return index === -1
        ? [...transcripts, transcript]
        : [...transcripts.slice(0, index), transcript, ...transcripts.slice(index)]
}

export type RealtimeHookOptions = {
    enabled?: boolean
    userId: string | null
}

export function useTranscriptsRealtime(options: RealtimeHookOptions) {
    const { enabled = true, userId } = options

    const {
        data,
        isLoading,
        error,
        reloads,
        mutate,
        mutateOptimistically,
        refetch,
        assertCurrentScope,
    } = useLiveList<TranscriptSummary>(fetchTranscriptSummaries, { enabled, scopeKey: userId })

    // Those the delete queue has confirmed stay out of the list, whatever an
    // older read answers. Nothing here waits for the queue or discards a read.
    const { deleted } = useDeletes()
    const transcripts = useMemo(() => {
        const left = deleted.size > 0 ? data.filter(({ id }) => !deleted.has(id)) : data
        return left.length === data.length ? data : left
    }, [data, deleted])
    useEffect(() => {
        // As a signal: they come in bursts too.
        if (deleted.size > 0) reloads.requestReload('signal')
    }, [deleted, reloads])

    // The editor's delete, whose dialog waits for the answer. The row goes at once.
    const deleteTranscript = useCallback(
        async (id: string) => {
            assertCurrentScope()
            if (!userId) throw new Error('You must be signed in to delete a transcript.')

            // Snapshot synchronously: a state updater may run after the request settles.
            const removed = data.find((t) => t.id === id)
            const settleOptimistic = mutateOptimistically(
                (current) => current.filter((t) => t.id !== id)
            )

            try {
                await deleteTranscriptRequest(id, userId)
                assertCurrentScope()
                runBackgroundRealtimeRefetch(refetch, 'transcript deletion')
            } catch (err) {
                assertCurrentScope()
                // Restore only the removed row so concurrent realtime changes survive.
                if (removed) mutate((current) => restoreTranscript(current, removed))
                // A delete can commit and still lose its response; reconcile with the server.
                runBackgroundRealtimeRefetch(refetch, 'transcript deletion failure')
                throw err
            } finally {
                settleOptimistic()
            }
        },
        [assertCurrentScope, data, mutate, mutateOptimistically, refetch, userId]
    )

    // Read when a write is made: an Undo is pressed long after the render its function came from.
    const latest = useRef(data)
    useLayoutEffect(() => { latest.current = data })

    /**
     * Shows the transcripts in `before` under `projectId` at once, while `send`
     * moves them. If that fails they go back to where `before` had them, as do
     * those the answer says `stayed`; the missing ones leave the list. It is
     * then read again, and stays due until a read succeeds, because an answer
     * that was lost says nothing of what happened.
     */
    const relocate = useCallback(
        async <R extends { missing: string[] }>(
            before: ReadonlyMap<string, string | null>,
            projectId: string | null,
            send: () => Promise<R>,
            stayed: (result: R) => readonly string[]
        ): Promise<R> => {
            const settleOptimistic = mutateOptimistically((current) =>
                current.map((transcript) =>
                    before.has(transcript.id) && transcript.project_id !== projectId
                        ? { ...transcript, project_id: projectId }
                        : transcript
                )
            )
            const putBack = (ids: ReadonlySet<string>) => mutate((current) =>
                current.map((transcript) =>
                    ids.has(transcript.id) && before.has(transcript.id) && transcript.project_id === projectId
                        ? { ...transcript, project_id: before.get(transcript.id) ?? null }
                        : transcript
                )
            )

            try {
                const result = await send()
                assertCurrentScope()
                const back = stayed(result)
                if (back.length > 0) putBack(new Set(back))
                if (result.missing.length > 0) {
                    // Deleted since they were chosen; the signal may not have reached this tab yet.
                    const missing = new Set(result.missing)
                    mutate((current) => current.filter((transcript) => !missing.has(transcript.id)))
                }
                return result
            } catch (err) {
                assertCurrentScope()
                putBack(new Set(before.keys()))
                throw err
            } finally {
                settleOptimistic()
                reloads.requestReload('write')
            }
        },
        [assertCurrentScope, mutate, mutateOptimistically, reloads]
    )

    /** Moves transcripts into a project, or to Unfiled (null), and says where each came from. */
    const moveTranscripts = useCallback(
        async (ids: string[], projectId: string | null): Promise<MoveTranscriptsResult> => {
            assertCurrentScope()
            if (!userId) throw new Error('You must be signed in to move transcripts.')
            if (ids.length === 0) return { moved: [], already_there: [], missing: [] }
            if (ids.some(isBeingDeleted)) throw new BeingDeletedError()

            const chosen = new Set(ids)
            const before = new Map(latest.current.flatMap(({ id, project_id }) =>
                chosen.has(id) ? [[id, project_id] as const] : []))
            return relocate(before, projectId, () => moveTranscriptsQuery(ids, projectId), () => [])
        },
        [assertCurrentScope, relocate, userId]
    )

    /** Undoes a move: takes those still in `from` back to `to`. Safe to send again. */
    const returnTranscripts = useCallback(
        async (ids: string[], from: string | null, to: string | null): Promise<ReturnTranscriptsResult> => {
            assertCurrentScope()
            if (!userId) throw new Error('You must be signed in to move transcripts.')

            const chosen = new Set(ids)
            const before = new Map(latest.current.flatMap(({ id, project_id }) =>
                chosen.has(id) && project_id === from ? [[id, project_id] as const] : []))
            return relocate(before, to, () => returnTranscriptsToProject(ids, from, to), (result) => result.elsewhere)
        },
        [assertCurrentScope, relocate, userId]
    )

    return useMemo(() => ({
        transcripts,
        isLoading,
        error,
        reloads,
        mutate,
        refetch,
        deleteTranscript,
        moveTranscripts,
        returnTranscripts,
    }), [
        transcripts,
        deleteTranscript,
        error,
        isLoading,
        moveTranscripts,
        mutate,
        refetch,
        reloads,
        returnTranscripts,
    ])
}

// ============================================================================
// Projects Hook
// ============================================================================

export function useProjectsRealtime(options: RealtimeHookOptions) {
    const { enabled = true, userId } = options
    const renameVersionsRef = useRef(new Map<string, number>())
    const {
        data,
        isLoading,
        error,
        reloads,
        mutate,
        mutateOptimistically,
        refetch,
        assertCurrentScope,
    } = useLiveList<Project>(fetchProjects, { enabled, scopeKey: userId })
    const tree = useMemo(() => buildProjectTree(data), [data])

    const createProject = useCallback(
        async (input: CreateProjectInput) => {
            assertCurrentScope()
            if (!userId) throw new Error('You must be signed in to create a project.')

            const now = new Date().toISOString()
            const optimisticId = randomId()
            const optimisticProject: Project = {
                id: optimisticId,
                user_id: userId,
                parent_id: input.parent_id,
                name: input.name.trim(),
                deleting_at: null,
                created_at: now,
                updated_at: now,
            }
            const settleOptimistic = mutateOptimistically(
                (current) => [...current, optimisticProject]
            )

            try {
                const created = await createProjectQuery({
                    ...input,
                    name: optimisticProject.name,
                })
                assertCurrentScope()
                mutate((current) => [
                    ...current.filter(
                        (project) => project.id !== optimisticId && project.id !== created.id
                    ),
                    created,
                ])
                return created
            } catch (err) {
                assertCurrentScope()
                mutate((current) => current.filter((project) => project.id !== optimisticId))
                runBackgroundRealtimeRefetch(refetch, 'project creation failure')
                throw err
            } finally {
                settleOptimistic()
            }
        },
        [assertCurrentScope, mutate, mutateOptimistically, refetch, userId]
    )

    const renameProject = useCallback(
        async (id: string, name: string) => {
            assertCurrentScope()
            if (!userId) throw new Error('You must be signed in to rename a project.')

            const previous = data.find((project) => project.id === id)
            const nextName = name.trim()
            const requestVersion = (renameVersionsRef.current.get(id) ?? 0) + 1
            renameVersionsRef.current.set(id, requestVersion)
            const settleOptimistic = mutateOptimistically((current) =>
                current.map((project) =>
                    project.id === id ? { ...project, name: nextName } : project
                )
            )

            try {
                const renamed = await renameProjectQuery(id, nextName)
                assertCurrentScope()
                if (renameVersionsRef.current.get(id) === requestVersion) {
                    mutate((current) =>
                        current.map((project) => (project.id === id ? renamed : project))
                    )
                }
                return renamed
            } catch (err) {
                assertCurrentScope()
                if (renameVersionsRef.current.get(id) === requestVersion) {
                    if (previous) {
                        mutate((current) =>
                            current.map((project) =>
                                project.id === id && project.name === nextName
                                    ? { ...project, name: previous.name }
                                    : project
                            )
                        )
                    }
                    runBackgroundRealtimeRefetch(refetch, 'project rename failure')
                }
                throw err
            } finally {
                settleOptimistic()
            }
        },
        [assertCurrentScope, data, mutate, mutateOptimistically, refetch, userId]
    )

    return useMemo(() => ({
        projects: data,
        tree,
        isLoading,
        error,
        reloads,
        createProject,
        renameProject,
        mutate,
        refetch,
    }), [
        createProject,
        data,
        error,
        isLoading,
        mutate,
        refetch,
        reloads,
        renameProject,
        tree,
    ])
}
