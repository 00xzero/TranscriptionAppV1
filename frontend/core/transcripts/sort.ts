import type { TranscriptSummary } from '@/contracts/db'
import type { TranscriptColumn } from '@/contracts/preferences'
import { meetingDay } from './meeting-date'

/** What a list of transcripts can be ordered by. */
export type TranscriptSortKey = 'title' | TranscriptColumn
export type TranscriptSort = { id: TranscriptSortKey; desc: boolean }

export const NEWEST_FIRST: TranscriptSort = { id: 'date', desc: true }

/** What a row doesn't hold itself: names by id, undefined when there is none to show. */
export type TranscriptNames = {
  project: (projectId: string) => string | undefined
  /** A transcript's tags, in the order they are shown. */
  tags: (transcriptId: string) => readonly { name: string }[]
}

// One for every comparison: making one is what makes sorting names slow.
const names = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })

const compare = (a: string | number, b: string | number) =>
  typeof a === 'string' && typeof b === 'string' ? names.compare(a, b) : Number(a) - Number(b)

/**
 * The transcripts in order. One with nothing under that heading (no title,
 * project, duration or tags) comes last in either direction. Equal ones go by
 * meeting day, then when they were added, newest first; then by id, so the
 * order never changes from one read to the next. Sorted by date, the oldest
 * first, a day's own are oldest first too.
 */
export function sortTranscripts<T extends TranscriptSummary>(
  transcripts: readonly T[],
  sort: TranscriptSort,
  nameOf: TranscriptNames,
  timeZone?: string
): T[] {
  const valueOf = (transcript: T): string | number | null => {
    switch (sort.id) {
      case 'title': return transcript.title?.trim() || null
      case 'project': return (transcript.project_id && nameOf.project(transcript.project_id)) || null
      case 'duration': return transcript.duration_seconds
      case 'tags': return nameOf.tags(transcript.id).map((tag) => tag.name).join('\n') || null
      case 'added': return Date.parse(transcript.created_at)
      // The day alone decides, below.
      case 'date': return 0
    }
  }
  const direction = sort.desc ? -1 : 1
  const dayDirection = sort.id === 'date' ? direction : -1

  return transcripts
    .map((transcript) => ({
      transcript,
      value: valueOf(transcript),
      day: meetingDay(transcript, timeZone),
      added: Date.parse(transcript.created_at),
    }))
    .sort((a, b) => {
      if (a.value === null || b.value === null) {
        if (a.value !== b.value) return a.value === null ? 1 : -1
      } else {
        const order = compare(a.value, b.value)
        if (order) return direction * order
      }
      if (a.day !== b.day) return a.day < b.day ? -dayDirection : dayDirection
      return dayDirection * (a.added - b.added) || (a.transcript.id < b.transcript.id ? -1 : 1)
    })
    .map(({ transcript }) => transcript)
}

/** Whether a title holds what was typed, whatever the case; everything matches nothing typed. */
export function titleMatches(transcript: Pick<TranscriptSummary, 'title'>, query: string): boolean {
  const needle = query.trim().toLocaleLowerCase()
  return !needle || (transcript.title ?? '').toLocaleLowerCase().includes(needle)
}
