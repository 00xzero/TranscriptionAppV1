import { describe, expect, test } from 'vitest'
import {
  activeBranchIds,
  ancestorsOf,
  branchIds,
  branchTotals,
  collapsedPathLabel,
  buildProjectTree,
  collapseBreadcrumbs,
  descendantCount,
  isProjectAvailable,
  pathLabel,
  siblingNameTaken,
  transcriptCountsByProject,
  transcriptsInProject,
} from '@/core/projects/tree'
import type { Project, Transcript } from '@/contracts/db'
import { transcriptProjectLabel } from '@/components/Projects/format'

const project = (id: string, name: string, parentId: string | null = null): Project => ({
  id,
  user_id: '00000000-0000-4000-8000-000000000001',
  parent_id: parentId,
  name,
  deleting_at: null,
  created_at: '2026-09-01T00:00:00Z',
  updated_at: '2026-09-01T00:00:00Z',
})

const transcript = (
  id: string,
  projectId: string | null,
  updatedAt: string
): Transcript => ({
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

describe('project tree helpers', () => {
  test('builds sorted roots and children and treats orphans as roots', () => {
    const tree = buildProjectTree([
      project('b', 'beta'),
      project('a', 'Alpha'),
      project('c', 'charlie', 'a'),
      project('d', 'Bravo', 'a'),
      project('orphan', 'Orphan', 'missing'),
    ])

    expect(tree.roots.map((item) => item.id)).toEqual(['a', 'b', 'orphan'])
    expect(tree.childrenOf.get('a')?.map((item) => item.id)).toEqual(['d', 'c'])
    expect(tree.byId.get('c')?.name).toBe('charlie')
  })

  test('returns paths and branch data in hierarchy order', () => {
    const tree = buildProjectTree([
      project('root', 'Work'),
      project('child', 'Client A', 'root'),
      project('leaf', 'Interviews', 'child'),
    ])

    expect(ancestorsOf(tree, 'leaf')?.map((item) => item.id)).toEqual(['root', 'child'])
    expect(ancestorsOf(tree, 'missing')).toBeNull()
    expect(branchIds(tree, 'root')).toEqual(['root', 'child', 'leaf'])
    expect(descendantCount(tree, 'root')).toBe(2)
    expect(pathLabel(tree, 'leaf')).toBe('Work / Client A / Interviews')
    expect(pathLabel(tree, 'missing')).toBe('')
  })

  test('never repeats nodes when malformed input contains a cycle', () => {
    const tree = buildProjectTree([
      project('a', 'A', 'b'),
      project('b', 'B', 'a'),
    ])

    expect(branchIds(tree, 'a')).toEqual(['a', 'b'])
    expect(ancestorsOf(tree, 'a')?.map((item) => item.id)).toEqual(['b'])
    expect(pathLabel(tree, 'a')).toBe('B / A')
  })

  test('checks normalized sibling names and supports rename exclusion', () => {
    const tree = buildProjectTree([
      project('root', ' Work '),
      project('child', 'Client A', 'root'),
    ])

    expect(siblingNameTaken(tree, null, 'work')).toBe(true)
    expect(siblingNameTaken(tree, 'root', ' client a ')).toBe(true)
    expect(siblingNameTaken(tree, 'root', 'CLIENT A', 'child')).toBe(false)
  })

  test('matches PostgreSQL lower(name) behavior for Unicode and case edges', () => {
    const tree = buildProjectTree([
      project('ascii', 'I'),
      project('dotted', 'İ'),
      project('accented', 'É'),
      project('eszett', 'ß'),
      project('sigma', 'Σ'),
    ])

    expect(siblingNameTaken(tree, null, 'i')).toBe(true)
    expect(siblingNameTaken(tree, null, 'i̇')).toBe(true)
    expect(siblingNameTaken(tree, null, 'é')).toBe(true)
    expect(siblingNameTaken(tree, null, 'SS')).toBe(false)
    expect(siblingNameTaken(tree, null, 'ς')).toBe(false)
  })

  test('collapses only the middle breadcrumb segment', () => {
    const crumbs = ['root', 'a', 'b', 'c', 'leaf']
    expect(collapseBreadcrumbs(crumbs, 3)).toEqual({
      leading: ['root'],
      collapsed: ['a', 'b'],
      trailing: ['c', 'leaf'],
    })
    expect(collapseBreadcrumbs(crumbs, 5)).toEqual({
      leading: crumbs,
      collapsed: [],
      trailing: [],
    })
  })

  test('derives sorted project lists and direct counts from shared transcripts', () => {
    const transcripts = [
      transcript('older', 'project-a', '2026-09-01T00:00:00Z'),
      transcript('newer', 'project-a', '2026-09-03T00:00:00Z'),
      transcript('other', 'project-b', '2026-09-02T00:00:00Z'),
      transcript('unfiled', null, '2026-09-04T00:00:00Z'),
    ]

    expect(transcriptsInProject(transcripts, 'project-a').map((item) => item.id)).toEqual([
      'newer',
      'older',
    ])
    expect(transcriptsInProject(transcripts, null).map((item) => item.id)).toEqual(['unfiled'])
    expect(transcriptCountsByProject(transcripts)).toEqual(
      new Map([
        ['project-a', 2],
        ['project-b', 1],
      ])
    )
  })
})

describe('activeBranchIds', () => {
  const deleting = (p: Project): Project => ({ ...p, deleting_at: '2026-09-15T00:00:00Z' })

  test('walks the whole branch when nothing is being deleted', () => {
    const tree = buildProjectTree([
      project('root', 'Root'),
      project('child', 'Child', 'root'),
      project('grandchild', 'Grandchild', 'child'),
    ])

    expect(activeBranchIds(tree, 'root').sort()).toEqual(['child', 'grandchild', 'root'])
  })

  test('returns nothing when the root itself is being deleted', () => {
    const tree = buildProjectTree([
      deleting(project('root', 'Root')),
      project('child', 'Child', 'root'),
    ])

    expect(activeBranchIds(tree, 'root')).toEqual([])
  })

  test('prunes a deleting subtree rather than only its top node', () => {
    const tree = buildProjectTree([
      project('root', 'Root'),
      deleting(project('child', 'Child', 'root')),
      project('grandchild', 'Grandchild', 'child'),
      project('kept', 'Kept', 'root'),
    ])

    expect(activeBranchIds(tree, 'root').sort()).toEqual(['kept', 'root'])
  })

  test('treats a project whose parent is absent as its own branch root', () => {
    const tree = buildProjectTree([project('orphan', 'Orphan', 'missing-parent')])

    expect(tree.roots.map((item) => item.id)).toEqual(['orphan'])
    expect(activeBranchIds(tree, 'orphan')).toEqual(['orphan'])
  })

  test('returns nothing for an unknown id', () => {
    expect(activeBranchIds(buildProjectTree([]), 'nope')).toEqual([])
  })
})

describe('isProjectAvailable', () => {
  const tree = buildProjectTree([
    project('kept', 'Kept'),
    { ...project('going', 'Going'), deleting_at: '2026-09-15T00:00:00Z' },
  ])

  test('a project in the tree that is not being deleted is available', () => {
    expect(isProjectAvailable(tree, 'kept')).toBe(true)
  })

  test('a project being deleted is not', () => {
    expect(isProjectAvailable(tree, 'going')).toBe(false)
  })

  test('an unknown id is not', () => {
    expect(isProjectAvailable(tree, 'missing')).toBe(false)
  })
})

describe('collapsedPathLabel', () => {
  const deepTree = buildProjectTree([
    project('a', 'Alpha'),
    project('b', 'Beta', 'a'),
    project('c', 'Gamma', 'b'),
    project('d', 'Delta', 'c'),
  ])

  test('a ground-level project is just its own name', () => {
    expect(collapsedPathLabel(deepTree, 'a')).toBe('Alpha')
  })

  test('one level of nesting shows both names', () => {
    expect(collapsedPathLabel(deepTree, 'b')).toBe('Alpha / Beta')
  })

  test('deeper nesting elides the middle', () => {
    expect(collapsedPathLabel(deepTree, 'c')).toBe('Alpha / … / Gamma')
    expect(collapsedPathLabel(deepTree, 'd')).toBe('Alpha / … / Delta')
  })

  test('an unknown id has no path', () => {
    expect(collapsedPathLabel(deepTree, 'missing')).toBe('')
  })
})

describe('collapsedPathLabel relative to a project', () => {
  const deepTree = buildProjectTree([
    project('a', 'Alpha'),
    project('b', 'Beta', 'a'),
    project('c', 'Gamma', 'b'),
    project('d', 'Delta', 'c'),
  ])

  test('starts below the project it is seen from', () => {
    expect(collapsedPathLabel(deepTree, 'b', 2, 'a')).toBe('Beta')
    expect(collapsedPathLabel(deepTree, 'c', 2, 'a')).toBe('Beta / Gamma')
    expect(collapsedPathLabel(deepTree, 'd', 2, 'a')).toBe('Beta / … / Delta')
  })

  test('a project that is not an ancestor leaves the whole path', () => {
    expect(collapsedPathLabel(deepTree, 'b', 2, 'd')).toBe('Alpha / Beta')
  })
})

describe('transcriptProjectLabel relative to a project', () => {
  const tree = buildProjectTree([project('a', 'Alpha'), project('b', 'Beta', 'a')])

  test("the project's own transcripts need no label", () => {
    expect(transcriptProjectLabel(tree, 'a', 'a')).toBeNull()
  })

  test('a nested transcript names only the path below, with the full path to hover', () => {
    expect(transcriptProjectLabel(tree, 'b', 'a')).toEqual({ label: 'Beta', full: 'Alpha / Beta' })
  })

  test('without a project to see from, the label is unchanged', () => {
    expect(transcriptProjectLabel(tree, 'b')).toEqual({ label: 'Alpha / Beta', full: 'Alpha / Beta' })
    expect(transcriptProjectLabel(tree, null)).toEqual({ label: 'Unfiled', full: 'Unfiled' })
  })
})

describe('what a project holds', () => {
  const projects = [
    project('root', 'Root'),
    project('child', 'Child', 'root'),
    project('leaf', 'Leaf', 'child'),
    { ...project('going', 'Going', 'root'), deleting_at: '2026-09-02T00:00:00Z' },
    project('inside-going', 'Inside going', 'going'),
  ]
  const filed = ['root', 'child', 'leaf', 'leaf', 'going', 'inside-going', 'inside-going', null]
  const totals = branchTotals(
    buildProjectTree(projects),
    // The later in the list, the later its meeting: the 1st to the 8th.
    filed.map((id, n) => ({ ...transcript(`t${n}`, id, '2026-09-01T00:00:00Z'), meeting_date: `2026-08-0${n + 1}` }))
  )

  test('counts everything inside it, at any depth', () => {
    expect(totals.get('leaf')).toEqual({ transcripts: 2, projects: 0, latestDay: '2026-08-04' })
    expect(totals.get('child')).toEqual({ transcripts: 3, projects: 1, latestDay: '2026-08-04' })
  })

  test('leaves out a project being deleted, with what is inside that', () => {
    expect(totals.get('root')).toEqual({ transcripts: 4, projects: 2, latestDay: '2026-08-04' })
    // Its own row still says what is left of it.
    expect(totals.get('going')).toEqual({ transcripts: 3, projects: 1, latestDay: '2026-08-07' })
  })

  test('dates a transcript with no meeting date by the day it was added, and an empty project not at all', () => {
    const days = branchTotals(buildProjectTree(projects), [
      { project_id: 'leaf', meeting_date: null, created_at: '2026-09-05T12:00:00Z' },
      { project_id: 'leaf', meeting_date: '2026-09-04', created_at: '2026-09-09T12:00:00Z' },
    ])
    expect(days.get('root')?.latestDay).toBe('2026-09-05')
    expect(days.get('going')?.latestDay).toBeNull()
  })
})
