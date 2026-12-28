'use client'

import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  type ReactNode,
} from 'react'
import type { Project } from '@/contracts/db'
import { branchIds } from '@/core/projects/tree'
import { useAuth } from '@/lib/auth/AuthProvider'
import { deleteProjectRequest, DeleteProjectRequestError } from '@/lib/projects/delete-client'
import { useProjectsRealtime, useTranscriptsRealtime } from '@/lib/supabase/hooks'
import {
  runBackgroundRealtimeRefetch,
  useListSignals,
  type ConnectionStatus,
} from '@/lib/supabase/realtime'
import { BeingDeletedError, isBeingDeleted } from '@/lib/transcripts/deleteQueue'
import { useStartTranscript } from '@/lib/transcripts/useStartTranscript'

type ProjectsData = ReturnType<typeof useProjectsDataValue>
type TranscriptsData = ReturnType<typeof useTranscriptsDataValue>

const ProjectsDataContext = createContext<ProjectsData | null>(null)
const TranscriptsDataContext = createContext<TranscriptsData | null>(null)
// Apart from the list, so that a start redraws only what shows one.
const TranscriptStartsContext = createContext<ReturnType<typeof useStartTranscript> | null>(null)

/**
 * Deletes a project with everything in it, which changes both lists. The rows
 * go at once when it succeeds, or when the project turns out to be gone
 * already. Both lists are read again either way: a delete that failed may
 * have marked the project and removed some of its transcripts. Refused while
 * the delete queue holds a transcript in it: Stop must still be able to keep one.
 */
function useDeleteProject(
  projectData: ReturnType<typeof useProjectsRealtime>,
  transcriptData: ReturnType<typeof useTranscriptsRealtime>
) {
  const { tree, mutate: mutateProjects, refetch: refetchProjects } = projectData
  const { transcripts, mutate: mutateTranscripts, refetch: refetchTranscripts } = transcriptData
  // Read as it runs, so that this stays the same function while the list changes.
  const latest = useRef(transcripts)
  useLayoutEffect(() => { latest.current = transcripts })

  return useCallback(async (project: Project): Promise<void> => {
    const deletedIds = new Set(branchIds(tree, project.id))
    if (latest.current.some(({ id, project_id }) => project_id !== null && deletedIds.has(project_id) && isBeingDeleted(id))) {
      throw new BeingDeletedError()
    }
    try {
      try {
        await deleteProjectRequest(project.id, project.user_id)
      } catch (error) {
        if (!(error instanceof DeleteProjectRequestError && error.gone)) throw error
      }
      mutateProjects((current) => current.filter((item) => !deletedIds.has(item.id)))
      mutateTranscripts((current) =>
        current.filter((item) => !item.project_id || !deletedIds.has(item.project_id))
      )
    } finally {
      runBackgroundRealtimeRefetch(refetchProjects, 'project deletion')
      runBackgroundRealtimeRefetch(refetchTranscripts, 'project deletion')
    }
  }, [mutateProjects, mutateTranscripts, refetchProjects, refetchTranscripts, tree])
}

function useProjectsDataValue(
  projectData: ReturnType<typeof useProjectsRealtime>,
  deleteProject: ReturnType<typeof useDeleteProject>,
  authPending: boolean
) {
  return useMemo(() => ({
    projects: projectData.projects,
    tree: projectData.tree,
    projectsLoading: authPending || projectData.isLoading,
    projectError: projectData.error,
    createProject: projectData.createProject,
    renameProject: projectData.renameProject,
    deleteProject,
    mutateProjects: projectData.mutate,
    refetchProjects: projectData.refetch,
  }), [authPending, deleteProject, projectData])
}

function useTranscriptsDataValue(
  transcriptData: ReturnType<typeof useTranscriptsRealtime>,
  connectionStatus: ConnectionStatus,
  authPending: boolean
) {
  return useMemo(() => ({
    transcripts: transcriptData.transcripts,
    transcriptsLoading: authPending || transcriptData.isLoading,
    transcriptError: transcriptData.error,
    transcriptConnectionStatus: connectionStatus,
    deleteTranscript: transcriptData.deleteTranscript,
    moveTranscripts: transcriptData.moveTranscripts,
    returnTranscripts: transcriptData.returnTranscripts,
    mutateTranscripts: transcriptData.mutate,
    refetchTranscripts: transcriptData.refetch,
  }), [authPending, connectionStatus, transcriptData])
}

export function ProjectsProvider({ children }: { children: ReactNode }) {
  const { userId, ready } = useAuth()
  const enabled = Boolean(userId)
  const projectData = useProjectsRealtime({ userId, enabled })
  const transcriptData = useTranscriptsRealtime({ userId, enabled })
  const deleteProject = useDeleteProject(projectData, transcriptData)
  const connectionStatus = useListSignals(userId, {
    projects: projectData.reloads,
    transcripts: transcriptData.reloads,
  })
  const { starting, startTranscript } = useStartTranscript(transcriptData.refetch)
  const startsValue = useMemo(() => ({ starting, startTranscript }), [starting, startTranscript])
  const authPending = !ready && !userId
  const projectsValue = useProjectsDataValue(projectData, deleteProject, authPending)
  const transcriptsValue = useTranscriptsDataValue(transcriptData, connectionStatus, authPending)

  return (
    <ProjectsDataContext.Provider value={projectsValue}>
      <TranscriptsDataContext.Provider value={transcriptsValue}>
        <TranscriptStartsContext.Provider value={startsValue}>
          {children}
        </TranscriptStartsContext.Provider>
      </TranscriptsDataContext.Provider>
    </ProjectsDataContext.Provider>
  )
}

export function useProjectsData(): ProjectsData {
  const value = useContext(ProjectsDataContext)
  if (!value) throw new Error('useProjectsData must be used within ProjectsProvider')
  return value
}

export function useTranscriptsData(): TranscriptsData {
  const value = useContext(TranscriptsDataContext)
  if (!value) throw new Error('useTranscriptsData must be used within ProjectsProvider')
  return value
}

/** Which transcripts are being started, and how to start one, on any page. */
export function useTranscriptStarts() {
  const value = useContext(TranscriptStartsContext)
  if (!value) throw new Error('useTranscriptStarts must be used within ProjectsProvider')
  return value
}
