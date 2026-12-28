import { beforeEach, describe, expect, test, vi } from 'vitest'
import React from 'react'
import { render, renderHook, screen } from '@testing-library/react'
import {
  ProjectsProvider,
  useProjectsData,
  useTranscriptsData,
} from '@/lib/projects/ProjectsProvider'
import { buildProjectTree, transcriptsInProject } from '@/core/projects/tree'
import type { Project, Transcript } from '@/contracts/db'
import { setTestAuth } from '@/__tests__/helpers/auth'
import { holdDeletes } from '@/__tests__/helpers/deletes'
import { deleteProjectRequest } from '@/lib/projects/delete-client'
import { BeingDeletedError, deleteQueue } from '@/lib/transcripts/deleteQueue'

vi.mock('@/lib/auth/AuthProvider', async () => (await import('@/__tests__/helpers/auth')).authProviderMock)

vi.mock('@/lib/projects/delete-client', async (original) => ({ ...await original<object>(), deleteProjectRequest: vi.fn() }))

const mockUseProjectsRealtime = vi.fn()
const mockUseTranscriptsRealtime = vi.fn()
const mockUseListSignals = vi.fn()

vi.mock('@/lib/supabase/hooks', () => ({
  useProjectsRealtime: (...args: unknown[]) => mockUseProjectsRealtime(...args),
  useTranscriptsRealtime: (...args: unknown[]) => mockUseTranscriptsRealtime(...args),
}))

vi.mock('@/lib/supabase/realtime', () => ({
  useListSignals: (...args: unknown[]) => mockUseListSignals(...args),
  runBackgroundRealtimeRefetch: vi.fn(),
}))

const project = (id: string, userId = 'user-a'): Project => ({
  id,
  user_id: userId,
  parent_id: null,
  name: id,
  deleting_at: null,
  created_at: '2026-09-01T00:00:00Z',
  updated_at: '2026-09-01T00:00:00Z',
})

const transcript = (id: string, projectId: string | null): Transcript => ({
  id,
  user_id: 'user-a',
  project_id: projectId,
  title: id,
  status: 'completed',
  source_object_key: null,
  capture_source: null,
  upload_intent_id: null,
  engine: 'deepgram',
  model: null, engine_model: null,
  language: 'en',
  detect_speakers: true,
  keep_filler_words: true,
  mask_profanity: false,
  key_terms: [],
  duration_seconds: null,
  meeting_date: null,
  waveform_object_key: null,
  waveform_status: 'skipped',
  waveform_points_per_second: null,
  waveform_version: null,
  waveform_retries: 0,
  created_at: '2026-09-01T00:00:00Z',
  updated_at: '2026-09-01T00:00:00Z',
})

const projectActions = {
  createProject: vi.fn(),
  renameProject: vi.fn(),
  mutate: vi.fn(),
  refetch: vi.fn(),
  reloads: { requestReload: vi.fn(), poll: vi.fn() },
}

const transcriptActions = {
  deleteTranscript: vi.fn(),
  moveTranscripts: vi.fn(),
  returnTranscripts: vi.fn(),
  mutate: vi.fn(),
  refetch: vi.fn(),
  reloads: { requestReload: vi.fn(), poll: vi.fn() },
}

function mockData(projects: Project[], transcripts: Transcript[]) {
  mockUseProjectsRealtime.mockReturnValue({
    projects,
    tree: buildProjectTree(projects),
    isLoading: false,
    error: null,
    ...projectActions,
  })
  mockUseTranscriptsRealtime.mockReturnValue({
    transcripts,
    isLoading: false,
    error: null,
    ...transcriptActions,
  })
}

function Consumer({ projectId = null }: { projectId?: string | null }) {
  const projectData = useProjectsData()
  const transcriptData = useTranscriptsData()
  const selected = transcriptsInProject(transcriptData.transcripts, projectId)
  return (
    <div>
      <span>{projectData.projectsLoading || transcriptData.transcriptsLoading ? 'loading' : 'settled'}</span>
      <span>{projectData.projects.map((item) => item.id).join(',')}</span>
      <span>{selected.map((item) => item.id).join(',')}</span>
    </div>
  )
}

describe('ProjectsProvider', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setTestAuth({ userId: 'user-a', ready: true })
    mockData([project('project-a')], [transcript('transcript-a', 'project-a')])
  })

  test('owns one realtime hook per table regardless of consumer count', () => {
    render(
      <ProjectsProvider>
        <Consumer />
        <Consumer />
      </ProjectsProvider>
    )

    expect(mockUseProjectsRealtime).toHaveBeenCalledTimes(1)
    expect(mockUseTranscriptsRealtime).toHaveBeenCalledTimes(1)
    expect(mockUseProjectsRealtime).toHaveBeenCalledWith({
      userId: 'user-a',
      enabled: true,
    })
    expect(mockUseTranscriptsRealtime).toHaveBeenCalledWith({
      userId: 'user-a',
      enabled: true,
    })
    expect(mockUseListSignals).toHaveBeenCalledWith(
      'user-a',
      { projects: projectActions.reloads, transcripts: transcriptActions.reloads }
    )
  })

  test('provides the realtime data directly to consumers', () => {
    render(
      <ProjectsProvider>
        <Consumer projectId="project-a" />
      </ProjectsProvider>
    )

    expect(screen.getByText('settled')).toBeInTheDocument()
    expect(screen.getByText('project-a')).toBeInTheDocument()
    expect(screen.getByText('transcript-a')).toBeInTheDocument()
  })

  test('calls disabled table hooks and settles empty without a user', () => {
    setTestAuth({ userId: null, ready: true })
    mockData([], [])

    render(
      <ProjectsProvider>
        <Consumer />
      </ProjectsProvider>
    )

    expect(screen.getByText('settled')).toBeInTheDocument()
    expect(mockUseProjectsRealtime).toHaveBeenCalledWith({ userId: null, enabled: false })
    expect(mockUseTranscriptsRealtime).toHaveBeenCalledWith({ userId: null, enabled: false })
    expect(mockUseListSignals).toHaveBeenCalledWith(
      null,
      { projects: projectActions.reloads, transcripts: transcriptActions.reloads }
    )
  })

  test('reports loading while authentication is unresolved with disabled table hooks', () => {
    setTestAuth({ userId: null, ready: false })
    mockData([], [])

    render(
      <ProjectsProvider>
        <Consumer />
      </ProjectsProvider>
    )

    expect(screen.getByText('loading')).toBeInTheDocument()
    expect(mockUseProjectsRealtime).toHaveBeenCalledWith({ userId: null, enabled: false })
    expect(mockUseTranscriptsRealtime).toHaveBeenCalledWith({ userId: null, enabled: false })
  })

  test('a project isn’t deleted while the queue holds a transcript anywhere in it', async () => {
    const outer = project('outer')
    const other = project('other')
    mockData([outer, { ...project('inner'), parent_id: 'outer' }, other], [transcript('t1', 'inner'), transcript('t2', 'other'), transcript('t3', null)])
    const { deleteProject } = renderHook(useProjectsData, { wrapper: ProjectsProvider }).result.current
    holdDeletes('t1', 't3')
    try {
      await expect(deleteProject(outer)).rejects.toBeInstanceOf(BeingDeletedError)
      expect(deleteProjectRequest).not.toHaveBeenCalled()
      await deleteProject(other)
      expect(deleteProjectRequest).toHaveBeenCalledWith('other', 'user-a')
    } finally {
      deleteQueue.close()
    }
    await deleteProject(outer)
    expect(deleteProjectRequest).toHaveBeenCalledWith('outer', 'user-a')
  })

  test('passes hook callbacks through without provider wrappers', () => {
    function CallbackConsumer() {
      const projectData = useProjectsData()
      const transcriptData = useTranscriptsData()
      return (
        <span data-testid="callbacks-unwrapped">
          {String(
            projectData.createProject === projectActions.createProject &&
            projectData.refetchProjects === projectActions.refetch &&
            transcriptData.deleteTranscript === transcriptActions.deleteTranscript &&
            transcriptData.refetchTranscripts === transcriptActions.refetch
          )}
        </span>
      )
    }

    render(
      <ProjectsProvider>
        <CallbackConsumer />
      </ProjectsProvider>
    )

    expect(screen.getByTestId('callbacks-unwrapped')).toHaveTextContent('true')
  })
})
