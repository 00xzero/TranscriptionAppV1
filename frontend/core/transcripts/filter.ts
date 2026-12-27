/**
 * The filters on a list of transcripts. Within a kind any choice is enough;
 * a second kind narrows further.
 */
import type { TranscriptStatus, TranscriptSummary } from '@/contracts/db'
import { activeBranchIds, branchTotals, type ProjectTree } from '@/core/projects/tree'
import { DATE_PRESETS, searchedDays, type DatePreset } from '@/core/search/date-range'
import { meetingDay } from './meeting-date'

export type TranscriptFilterKind = 'tag' | 'project' | 'status' | 'date'
/** What is chosen of each kind: ids, or the values below. */
export type TranscriptFilters = Readonly<Record<TranscriptFilterKind, readonly string[]>>

export const NO_FILTERS: TranscriptFilters = { tag: [], project: [], status: [], date: [] }

/** Chosen as a project, for the transcripts in none. */
export const UNFILED = 'unfiled'

export const STATUS_FILTERS = [
  { value: 'completed', label: 'Completed' },
  { value: 'in-progress', label: 'In progress' },
  { value: 'failed', label: 'Failed' },
  { value: 'not-started', label: 'Not started' },
] as const
const STATUS_FILTER: Record<TranscriptStatus, (typeof STATUS_FILTERS)[number]['value']> = {
  completed: 'completed', queued: 'in-progress', processing: 'in-progress', error: 'failed', created: 'not-started',
}

/** Search's ready-made ranges, after today alone. */
export const DATE_FILTERS = [
  { value: 'today', label: 'Today' },
  ...DATE_PRESETS.map(({ preset, label }) => ({ value: preset, label })),
] as const

const daysOf = (date: string, today: string) =>
  date === 'today' ? { from: today, to: today } : searchedDays({ preset: date as DatePreset }, today)

/** What a transcript doesn't hold itself. */
export type FilterContext = {
  tree: ProjectTree
  tagsOf: (transcriptId: string) => readonly { id: string }[]
  /** The reader's day, YYYY-MM-DD. */
  today: string
}

type Listed = Pick<TranscriptSummary, 'id' | 'project_id' | 'status' | 'meeting_date' | 'created_at'>

/** Whether a transcript passes. A project takes in the projects inside it. */
export function transcriptFilter(filters: TranscriptFilters, { tree, tagsOf, today }: FilterContext): (transcript: Listed) => boolean {
  const tests: ((transcript: Listed) => boolean)[] = []
  if (filters.tag.length > 0) {
    const tags = new Set(filters.tag)
    tests.push(({ id }) => tagsOf(id).some((tag) => tags.has(tag.id)))
  }
  if (filters.project.length > 0) {
    const projects = new Set(filters.project.flatMap((id) => (id === UNFILED ? [id] : activeBranchIds(tree, id))))
    tests.push(({ project_id }) => projects.has(project_id ?? UNFILED))
  }
  if (filters.status.length > 0) tests.push(({ status }) => filters.status.includes(STATUS_FILTER[status]))
  if (filters.date.length > 0) {
    const ranges = filters.date.map((date) => daysOf(date, today))
    tests.push((transcript) => {
      const day = meetingDay(transcript)
      return ranges.some(({ from, to }) => day >= from && day <= to)
    })
  }
  return (transcript) => tests.every((passes) => passes(transcript))
}

/** How many of these transcripts each choice of a kind would list by itself. */
export function filterCounts(kind: TranscriptFilterKind, transcripts: readonly Listed[], { tree, tagsOf, today }: FilterContext): ReadonlyMap<string, number> {
  const counts = new Map<string, number>()
  const add = (value: string) => counts.set(value, (counts.get(value) ?? 0) + 1)
  switch (kind) {
    case 'tag':
      for (const { id } of transcripts) for (const tag of tagsOf(id)) add(tag.id)
      break
    case 'project':
      for (const [id, total] of branchTotals(tree, transcripts)) counts.set(id, total.transcripts)
      counts.set(UNFILED, transcripts.filter(({ project_id }) => project_id === null).length)
      break
    case 'status':
      for (const { status } of transcripts) add(STATUS_FILTER[status])
      break
    case 'date': {
      const ranges = DATE_FILTERS.map(({ value }) => ({ value, ...daysOf(value, today) }))
      for (const transcript of transcripts) {
        const day = meetingDay(transcript)
        for (const { value, from, to } of ranges) if (day >= from && day <= to) add(value)
      }
    }
  }
  return counts
}
