import { describe, expect, test } from 'vitest'
import { buildProjectTree } from '@/core/projects/tree'
import { filterCounts, NO_FILTERS, transcriptFilter, UNFILED, type TranscriptFilters } from '@/core/transcripts/filter'
import { makeProject, makeTranscript } from '../projects/fixtures'

const tree = buildProjectTree([
  makeProject({ id: 'studio', name: 'Studio' }),
  makeProject({ id: 'mixes', name: 'Mixes', parent_id: 'studio' }),
  makeProject({ id: 'going', name: 'Going', parent_id: 'studio', deleting_at: '2026-12-01T00:00:00Z' }),
  makeProject({ id: 'other', name: 'Other' }),
])
const tags: Record<string, string[]> = { a: ['quote'], b: ['quote', 'decision'], c: ['decision'] }
const context = { tree, tagsOf: (id: string) => (tags[id] ?? []).map((tag) => ({ id: tag })), today: '2026-12-27' }
const ROWS = [
  makeTranscript({ id: 'a', project_id: 'studio', status: 'completed', meeting_date: '2026-12-27' }),
  makeTranscript({ id: 'b', project_id: 'mixes', status: 'queued', meeting_date: '2026-12-21' }),
  makeTranscript({ id: 'c', project_id: 'other', status: 'processing', meeting_date: '2026-12-20' }),
  makeTranscript({ id: 'd', project_id: null, status: 'error', meeting_date: '2025-12-31' }),
  makeTranscript({ id: 'e', project_id: 'going', status: 'created', meeting_date: '2024-12-31' }),
]
const listed = (filters: Partial<TranscriptFilters>) =>
  ROWS.filter(transcriptFilter({ ...NO_FILTERS, ...filters }, context)).map(({ id }) => id).join('')

describe('transcriptFilter', () => {
  test('with nothing chosen lists everything', () => expect(listed({})).toBe('abcde'))

  test.each<[string, Partial<TranscriptFilters>, string]>([
    ['one tag', { tag: ['quote'] }, 'ab'],
    ['any of several tags', { tag: ['quote', 'decision'] }, 'abc'],
    ['a project with those inside it, but not one being deleted', { project: ['studio'] }, 'ab'],
    ['a project inside another', { project: ['mixes'] }, 'b'],
    ['Unfiled beside a project', { project: [UNFILED, 'other'] }, 'cd'],
    ['queued and transcribing together', { status: ['in-progress'] }, 'bc'],
    ['failed or not started', { status: ['failed', 'not-started'] }, 'de'],
    ['today', { date: ['today'] }, 'a'],
    ['the last seven days, today included', { date: ['week'] }, 'ab'],
    ['last year', { date: ['last-year'] }, 'd'],
  ])('%s', (_name, filters, expected) => expect(listed(filters)).toBe(expected))

  test('a second kind narrows further', () => {
    expect(listed({ tag: ['quote', 'decision'], project: ['studio'] })).toBe('ab')
    expect(listed({ tag: ['quote', 'decision'], project: ['studio'], status: ['completed'] })).toBe('a')
    expect(listed({ tag: ['quote'], date: ['last-year'] })).toBe('')
  })
})

test.each(['tag', 'project', 'status', 'date'] as const)('each %s is counted as it would list', (kind) => {
  const counts = filterCounts(kind, ROWS, context)
  expect(counts.size).toBeGreaterThan(1)
  for (const [value, count] of counts) {
    if (value === 'going') continue // Never offered.
    expect(count, value).toBe(listed({ [kind]: [value] }).length)
  }
})
