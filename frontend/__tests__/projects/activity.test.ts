import { describe, expect, test } from 'vitest'
import { selectRecentProjects } from '@/core/projects/activity'
import { buildProjectTree } from '@/core/projects/tree'
import type { Project, Transcript } from '@/contracts/db'

const project = (id: string, updatedAt: string): Project => ({
  id,
  user_id: '00000000-0000-4000-8000-000000000001',
  parent_id: null,
  name: id,
  deleting_at: null,
  created_at: updatedAt,
  updated_at: updatedAt,
})

const transcript = (id: string, projectId: string, updatedAt: string): Transcript => ({
  id,
  user_id: '00000000-0000-4000-8000-000000000001',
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
  created_at: updatedAt,
  updated_at: updatedAt,
})

describe('selectRecentProjects', () => {
  const root = (id: string, updatedAt: string, parentId: string | null = null): Project => ({
    ...project(id, updatedAt),
    parent_id: parentId,
  })

  const treeOf = (projects: Project[]) => buildProjectTree(projects)

  const select = (projects: Project[], transcripts: Transcript[], limit = 6) =>
    selectRecentProjects({ tree: treeOf(projects), transcripts, limit })

  test('emits ground-level projects only, never nested ones', () => {
    const projects = [root('root', '2026-09-01T00:00:00Z'), root('child', '2026-09-09T00:00:00Z', 'root')]

    const cards = select(projects, [])

    expect(cards.map((card) => card.project.id)).toEqual(['root'])
  })

  test('lifts a root by its descendant project activity', () => {
    const projects = [
      root('quiet', '2026-09-05T00:00:00Z'),
      root('stale-parent', '2026-09-01T00:00:00Z'),
      root('busy-child', '2026-09-20T00:00:00Z', 'stale-parent'),
    ]

    expect(select(projects, []).map((card) => card.project.id)).toEqual([
      'stale-parent',
      'quiet',
    ])
  })

  test('lifts a root by transcript activity anywhere in its branch', () => {
    const projects = [
      root('quiet', '2026-09-05T00:00:00Z'),
      root('parent', '2026-09-01T00:00:00Z'),
      root('child', '2026-09-02T00:00:00Z', 'parent'),
    ]
    const transcripts = [transcript('t1', 'child', '2026-09-25T00:00:00Z')]

    const cards = select(projects, transcripts)

    expect(cards.map((card) => card.project.id)).toEqual(['parent', 'quiet'])
    expect(cards[0].lastActivityAt).toBe('2026-09-25T00:00:00Z')
  })

  test('totals transcripts and nested projects across the active branch', () => {
    const projects = [
      root('parent', '2026-09-01T00:00:00Z'),
      root('child', '2026-09-02T00:00:00Z', 'parent'),
      root('grandchild', '2026-09-03T00:00:00Z', 'child'),
    ]
    const transcripts = [
      transcript('t1', 'parent', '2026-09-04T00:00:00Z'),
      transcript('t2', 'child', '2026-09-05T00:00:00Z'),
      transcript('t3', 'grandchild', '2026-09-06T00:00:00Z'),
    ]

    const [card] = select(projects, transcripts)

    expect(card.transcriptCount).toBe(3)
    expect(card.nestedProjectCount).toBe(2)
  })

  test('ignores deleting roots, deleting descendants and their transcripts', () => {
    const deletingAt = '2026-09-15T00:00:00Z'
    const projects = [
      { ...root('gone', '2026-09-30T00:00:00Z'), deleting_at: deletingAt },
      root('kept', '2026-09-01T00:00:00Z'),
      { ...root('doomed-child', '2026-09-29T00:00:00Z', 'kept'), deleting_at: deletingAt },
    ]
    const transcripts = [
      transcript('t1', 'kept', '2026-09-02T00:00:00Z'),
      transcript('t2', 'doomed-child', '2026-09-28T00:00:00Z'),
    ]

    const cards = select(projects, transcripts)

    expect(cards.map((card) => card.project.id)).toEqual(['kept'])
    expect(cards[0].transcriptCount).toBe(1)
    expect(cards[0].nestedProjectCount).toBe(0)
    expect(cards[0].lastActivityAt).toBe('2026-09-02T00:00:00Z')
  })

  test('caps the result and breaks ties on id', () => {
    const projects = Array.from({ length: 8 }, (_unused, index) =>
      root(`p${index}`, '2026-09-01T00:00:00Z')
    )

    const cards = select(projects, [], 6)

    expect(cards).toHaveLength(6)
    expect(cards.map((card) => card.project.id)).toEqual(['p0', 'p1', 'p2', 'p3', 'p4', 'p5'])
    expect(select(projects, [], 0)).toEqual([])
  })
})
