import { describe, expect, test } from 'vitest'
import { NEWEST_FIRST, sortTranscripts, titleMatches, type TranscriptSort } from '@/core/transcripts/sort'
import { makeTranscript } from '../projects/fixtures'

const row = (id: string, overrides: Parameters<typeof makeTranscript>[0] = {}) => makeTranscript({ id, ...overrides })
const projects: Record<string, string> = { p1: 'archive', p2: 'Studio' }
const tags: Record<string, string[]> = { a: ['Quote'], b: ['Decision', 'Quote'], c: ['decision'] }
const sort = (rows: ReturnType<typeof row>[], by: TranscriptSort, timeZone = 'UTC') =>
  sortTranscripts(rows, by, {
    project: (id) => projects[id],
    tags: (id) => (tags[id] ?? []).map((name) => ({ name })),
  }, timeZone).map(({ id }) => id)

describe('sortTranscripts', () => {
  test('goes by the meeting’s day, not by when it was added or changed', () => {
    const rows = [
      row('added-last', { created_at: '2026-12-20T09:00:00Z', meeting_date: '2025-03-08' }),
      row('undated', { created_at: '2026-12-10T09:00:00Z' }),
      row('newest', { created_at: '2026-12-01T09:00:00Z', meeting_date: '2026-12-15', updated_at: '2026-12-01T09:00:00Z' }),
    ]
    expect(sort(rows, NEWEST_FIRST)).toEqual(['newest', 'undated', 'added-last'])
    expect(sort(rows, { id: 'date', desc: false })).toEqual(['added-last', 'undated', 'newest'])
  })

  test('takes the day a transcript without one was added in the reader’s time zone', () => {
    const rows = [
      row('late', { created_at: '2026-12-10T23:30:00Z' }),
      row('dated', { created_at: '2026-12-01T00:00:00Z', meeting_date: '2026-12-10' }),
      row('next', { created_at: '2026-12-02T00:00:00Z', meeting_date: '2026-12-11' }),
    ]
    expect(sort(rows, NEWEST_FIRST)).toEqual(['next', 'late', 'dated'])
    expect(sort(rows, NEWEST_FIRST, 'Asia/Tokyo')).toEqual(['late', 'next', 'dated'])
  })

  test('by when each was added, whatever the meeting’s day', () => {
    const rows = [
      row('first', { created_at: '2026-12-01T09:00:00Z', meeting_date: '2026-12-20' }),
      row('last', { created_at: '2026-12-02T10:00:00Z', meeting_date: '2020-01-01' }),
      row('second', { created_at: '2026-12-02T09:00:00Z' }),
    ]
    expect(sort(rows, { id: 'added', desc: true })).toEqual(['last', 'second', 'first'])
    expect(sort(rows, { id: 'added', desc: false })).toEqual(['first', 'second', 'last'])
  })

  test('within a day goes by when each was added, the same way round, then by id', () => {
    const day = { meeting_date: '2026-12-10' }
    const rows = [
      row('b', { ...day, created_at: '2026-12-10T09:00:00Z' }),
      row('late', { ...day, created_at: '2026-12-10T11:00:00Z' }),
      row('a', { ...day, created_at: '2026-12-10T09:00:00Z' }),
    ]
    expect(sort(rows, NEWEST_FIRST)).toEqual(['late', 'a', 'b'])
    expect(sort(rows, { id: 'date', desc: false })).toEqual(['a', 'b', 'late'])
  })

  test('orders names as people do: without case, and numbers by size', () => {
    const rows = [row('1', { title: 'Session 10' }), row('2', { title: 'session 9' }), row('3', { title: 'Élan' })]
    expect(sort(rows, { id: 'title', desc: false })).toEqual(['3', '2', '1'])
    expect(sort(rows, { id: 'title', desc: true })).toEqual(['1', '2', '3'])
  })

  test.each<[TranscriptSort['id'], string[], string[]]>([
    ['title', ['b', 'a', 'c', 'none'], ['c', 'a', 'b', 'none']],
    ['project', ['a', 'c', 'b', 'none'], ['b', 'a', 'c', 'none']],
    ['duration', ['b', 'a', 'c', 'none'], ['c', 'a', 'b', 'none']],
    ['tags', ['c', 'b', 'a', 'none'], ['a', 'b', 'c', 'none']],
  ])('by %s, either way, keeps what has none last and breaks ties by the newest', (id, up, down) => {
    const rows = [
      row('none', { title: null, project_id: null, duration_seconds: null, meeting_date: '2026-12-31' }),
      row('a', { title: 'Mix', project_id: 'p1', duration_seconds: 60, meeting_date: '2026-12-03' }),
      row('b', { title: 'Budget', project_id: 'p2', duration_seconds: 0, meeting_date: '2026-12-02' }),
      row('c', { title: 'Room', project_id: 'p1', duration_seconds: 600, meeting_date: '2026-12-01' }),
    ]
    expect(sort(rows, { id, desc: false })).toEqual(up)
    expect(sort(rows, { id, desc: true })).toEqual(down)
  })

  test('a project that isn’t known yet counts as none', () => {
    const rows = [row('unknown', { project_id: 'gone' }), row('known', { project_id: 'p2' })]
    expect(sort(rows, { id: 'project', desc: false })).toEqual(['known', 'unknown'])
  })
})

test('titleMatches ignores case and the space around what was typed', () => {
  expect(titleMatches({ title: 'Budget for Spring' }, '  spring ')).toBe(true)
  expect(titleMatches({ title: 'Budget' }, 'spring')).toBe(false)
  expect(titleMatches({ title: null }, 'spring')).toBe(false)
  expect(titleMatches({ title: null }, ' ')).toBe(true)
})
