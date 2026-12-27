import { vi } from 'vitest'
import type { Project, Transcript, TranscriptSummary } from '@/contracts/db'
import { buildProjectTree } from '@/core/projects/tree'

const TIMESTAMP = '2026-09-01T12:00:00Z'

export const makeProject = (overrides: Partial<Project> = {}): Project => ({
  id: 'project-a',
  user_id: 'user-1',
  parent_id: null,
  name: 'Project A',
  deleting_at: null,
  created_at: TIMESTAMP,
  updated_at: TIMESTAMP,
  ...overrides,
})

export const makeTranscript = (overrides: Partial<Transcript> = {}): Transcript => ({
  id: 'transcript-a',
  user_id: 'user-1',
  project_id: null,
  title: 'Transcript A',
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
  duration_seconds: 120,
  meeting_date: null,
  waveform_object_key: null,
  waveform_status: 'skipped',
  waveform_points_per_second: null,
  waveform_version: null,
  waveform_retries: 0,
  created_at: TIMESTAMP,
  updated_at: TIMESTAMP,
  ...overrides,
})

/** A settled, error-free project context slice. */
export function projectProviderData(projects: Project[]) {
  return {
    projects,
    tree: buildProjectTree(projects),
    projectsLoading: false,
    projectError: null,
    refetchProjects: vi.fn().mockResolvedValue(undefined),
    createProject: vi.fn(),
    renameProject: vi.fn(),
    deleteProject: vi.fn().mockResolvedValue(undefined),
    mutateProjects: vi.fn(),
  }
}

/** A settled, error-free transcript context slice. */
export function transcriptProviderData(transcripts: TranscriptSummary[]) {
  return {
    transcripts,
    transcriptsLoading: false,
    transcriptError: null,
    transcriptConnectionStatus: 'connected' as const,
    refetchTranscripts: vi.fn().mockResolvedValue(undefined),
    deleteTranscript: vi.fn().mockResolvedValue(undefined),
    moveTranscripts: vi.fn(),
    returnTranscripts: vi.fn(),
    mutateTranscripts: vi.fn(),
  }
}

/** Nothing being started; one object, as the provider's is between starts. */
export const NOTHING_STARTING = { starting: new Set<string>(), startTranscript: vi.fn() }

/** Project and transcript row test ids in document order. */
export function rowTestIds(container: HTMLElement) {
  return [
    ...container.querySelectorAll('[data-testid^="project-row-"], [data-testid^="transcript-row-"]'),
  ].map((row) => row.getAttribute('data-testid'))
}
