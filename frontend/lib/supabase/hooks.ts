/**
 * The Library's transcripts and projects lists: live lists plus the changes a
 * person can make to them, shown at once and reconciled with the server.
 */
import { useCallback, useMemo, useRef } from 'react'
import { runBackgroundRealtimeRefetch, useLiveList } from './realtime'
import {
    fetchTranscriptSummaries,
    fetchProjects,
    createProject as createProjectQuery,
    renameProject as renameProjectQuery,
    moveTranscriptToProject,
    addTranscriptsToProject,
} from './queries'
import { buildProjectTree } from '@/core/projects/tree'
import { deleteTranscriptRequest } from '@/lib/transcripts/delete-client'
import { randomId } from '@/lib/ids'
import type {
    TranscriptSummary,
    Project,
} from '@/contracts/db'
import type { AddTranscriptsResult, CreateProjectInput } from './queries'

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
    const fetchFn = useCallback(() => fetchTranscriptSummaries(), [])

    const {
        data,
        isLoading,
        error,
        reloads,
        mutate,
        mutateOptimistically,
        refetch,
        assertCurrentScope,
    } = useLiveList<TranscriptSummary>(fetchFn, { enabled, scopeKey: userId })

    // Action: Delete transcript with optimistic update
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

    const moveTranscript = useCallback(
        async (id: string, projectId: string | null) => {
            assertCurrentScope()
            if (!userId) throw new Error('You must be signed in to move a transcript.')

            const previous = data.find((transcript) => transcript.id === id)
            const settleOptimistic = mutateOptimistically((current) =>
                current.map((transcript) =>
                    transcript.id === id ? { ...transcript, project_id: projectId } : transcript
                )
            )

            try {
                await moveTranscriptToProject(id, projectId)
                assertCurrentScope()
                runBackgroundRealtimeRefetch(refetch, 'transcript move')
            } catch (err) {
                assertCurrentScope()
                if (previous) {
                    mutate((current) =>
                        current.map((transcript) =>
                            transcript.id === id && transcript.project_id === projectId
                                ? { ...transcript, project_id: previous.project_id }
                                : transcript
                        )
                    )
                }
                runBackgroundRealtimeRefetch(refetch, 'transcript move failure')
                throw err
            } finally {
                settleOptimistic()
            }
        },
        [assertCurrentScope, data, mutate, mutateOptimistically, refetch, userId]
    )

    const addTranscripts = useCallback(
        async (ids: string[], projectId: string): Promise<AddTranscriptsResult> => {
            assertCurrentScope()
            if (!userId) throw new Error('You must be signed in to add transcripts.')

            const idSet = new Set(ids)
            if (idSet.size === 0) return { addedIds: [], missingIds: [] }
            const previousProjects = new Map(
                data
                    .filter((transcript) => idSet.has(transcript.id))
                    .map((transcript) => [transcript.id, transcript.project_id])
            )

            const settleOptimistic = mutateOptimistically((current) =>
                current.map((transcript) =>
                    idSet.has(transcript.id)
                        ? { ...transcript, project_id: projectId }
                        : transcript
                )
            )

            let result: AddTranscriptsResult
            try {
                result = await addTranscriptsToProject(ids, projectId)
            } catch (err) {
                assertCurrentScope()
                mutate((current) =>
                    current.map((transcript) => {
                        const previousProjectId = previousProjects.get(transcript.id)
                        return previousProjects.has(transcript.id) &&
                            transcript.project_id === projectId
                            ? { ...transcript, project_id: previousProjectId ?? null }
                            : transcript
                    })
                )
                runBackgroundRealtimeRefetch(refetch, 'batch transcript move failure')
                throw err
            } finally {
                settleOptimistic()
            }

            assertCurrentScope()

            if (result.missingIds.length > 0) {
                // Deleted since they were selected; the signal may not have reached this tab yet.
                const missingIds = new Set(result.missingIds)
                mutate((current) => current.filter((transcript) => !missingIds.has(transcript.id)))
            }
            runBackgroundRealtimeRefetch(refetch, 'batch transcript move')
            return result
        },
        [assertCurrentScope, data, mutate, mutateOptimistically, refetch, userId]
    )

    return useMemo(() => ({
        transcripts: data,
        isLoading,
        error,
        reloads,
        mutate,
        refetch,
        deleteTranscript,
        moveTranscript,
        addTranscripts,
    }), [
        addTranscripts,
        data,
        deleteTranscript,
        error,
        isLoading,
        moveTranscript,
        mutate,
        refetch,
        reloads,
    ])
}

// ============================================================================
// Projects Hook
// ============================================================================

export function useProjectsRealtime(options: RealtimeHookOptions) {
    const { enabled = true, userId } = options
    const renameVersionsRef = useRef(new Map<string, number>())
    const fetchFn = useCallback(() => fetchProjects(), [])
    const {
        data,
        isLoading,
        error,
        reloads,
        mutate,
        mutateOptimistically,
        refetch,
        assertCurrentScope,
    } = useLiveList<Project>(fetchFn, { enabled, scopeKey: userId })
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
