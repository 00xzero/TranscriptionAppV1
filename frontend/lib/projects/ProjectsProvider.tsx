'use client'

import {
  createContext,
  useContext,
  useMemo,
  type ReactNode,
} from 'react'
import { useAuth } from '@/lib/auth/AuthProvider'
import { useProjectsRealtime, useTranscriptsRealtime } from '@/lib/supabase/hooks'
import { useListSignals, type ConnectionStatus } from '@/lib/supabase/realtime'

type ProjectsData = ReturnType<typeof useProjectsDataValue>
type TranscriptsData = ReturnType<typeof useTranscriptsDataValue>

const ProjectsDataContext = createContext<ProjectsData | null>(null)
const TranscriptsDataContext = createContext<TranscriptsData | null>(null)

function useProjectsDataValue(
  projectData: ReturnType<typeof useProjectsRealtime>,
  authPending: boolean
) {
  return useMemo(() => ({
    projects: projectData.projects,
    tree: projectData.tree,
    projectsLoading: authPending || projectData.isLoading,
    projectError: projectData.error,
    createProject: projectData.createProject,
    renameProject: projectData.renameProject,
    mutateProjects: projectData.mutate,
    refetchProjects: projectData.refetch,
  }), [authPending, projectData])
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
    moveTranscript: transcriptData.moveTranscript,
    addTranscripts: transcriptData.addTranscripts,
    mutateTranscripts: transcriptData.mutate,
    refetchTranscripts: transcriptData.refetch,
  }), [authPending, connectionStatus, transcriptData])
}

export function ProjectsProvider({ children }: { children: ReactNode }) {
  const { userId, ready } = useAuth()
  const enabled = Boolean(userId)
  const projectData = useProjectsRealtime({ userId, enabled })
  const transcriptData = useTranscriptsRealtime({ userId, enabled })
  const connectionStatus = useListSignals(userId, {
    projects: projectData.reloads,
    transcripts: transcriptData.reloads,
  })
  const authPending = !ready && !userId
  const projectsValue = useProjectsDataValue(projectData, authPending)
  const transcriptsValue = useTranscriptsDataValue(transcriptData, connectionStatus, authPending)

  return (
    <ProjectsDataContext.Provider value={projectsValue}>
      <TranscriptsDataContext.Provider value={transcriptsValue}>
        {children}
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
