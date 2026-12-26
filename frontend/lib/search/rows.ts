/** What the search dialog lists, as rows the arrow keys move through. */
import type { SearchLine, SearchTranscript } from '@/contracts/search'
import type { DirectoryOrganisation, DirectoryPerson, Project, TranscriptSummary } from '@/contracts/db'
import { byNameStart, nameMatches } from '@/core/search/names'
import type { SearchResults } from './useSearchAnswer'

/** The least a transcript's row and preview need, wherever it came from. */
export type RowTranscript = Pick<SearchTranscript, 'id' | 'title' | 'meeting_date' | 'created_at'> & { duration_seconds?: number | null }

export type SearchRow = { key: string } & (
  | { kind: 'recent'; typed: string }
  | { kind: 'transcript'; transcript: RowTranscript }
  | { kind: 'project'; project: Project }
  | { kind: 'person'; person: DirectoryPerson }
  | { kind: 'organisation'; organisation: DirectoryOrganisation }
  // A transcript with lines that match, above those lines.
  | { kind: 'group'; transcript: SearchTranscript }
  | { kind: 'line'; transcript: SearchTranscript; line: SearchLine }
  | { kind: 'more-lines'; transcript: SearchTranscript; count: number }
  | { kind: 'unnamed'; count: number }
  | { kind: 'more-transcripts' }
)
export type RowSection = { heading: string | null; rows: SearchRow[] }

const MAX_JUMPS = 4
const NEWEST = 5
/** How many more of a transcript's lines one click lists. */
const MORE_LINES = 10

export const lineKey = (transcriptId: string, lineId: string) => `line:${transcriptId}:${lineId}`
const transcriptRow = (transcript: RowTranscript): SearchRow => ({ key: `transcript:${transcript.id}`, kind: 'transcript', transcript })

/** Before anything is typed or filtered. */
export function idleSections(recent: readonly string[], transcripts: readonly TranscriptSummary[]): RowSection[] {
  const newest = transcripts.filter(({ status }) => status === 'completed').slice(0, NEWEST)
  return [
    { heading: 'Recent searches', rows: recent.map((typed) => ({ key: `recent:${typed}`, kind: 'recent' as const, typed })) },
    { heading: 'Newest transcripts', rows: newest.map(transcriptRow) },
  ].filter(({ rows }) => rows.length > 0)
}

export type JumpTargets = {
  projects: readonly Project[]
  people: readonly DirectoryPerson[]
  organisations: readonly DirectoryOrganisation[]
}

/** Projects, people and organisations whose name matches, whatever the filters. */
export function namedRows({ typed, request, answer }: SearchResults, targets: JumpTargets): SearchRow[] {
  const matching = <T extends { name: string }>(entries: readonly T[]) =>
    byNameStart(entries.filter(({ name }) => nameMatches(name, request.terms, answer.terms)), typed)
  return [
    ...matching(targets.projects.filter((project) => !project.deleting_at))
      .map((project) => ({ key: `project:${project.id}`, kind: 'project' as const, project })),
    ...matching(targets.people.filter((person) => !person.hidden))
      .map((person) => ({ key: `person:${person.id}`, kind: 'person' as const, person })),
    ...matching(targets.organisations)
      .map((organisation) => ({ key: `organisation:${organisation.id}`, kind: 'organisation' as const, organisation })),
  ]
}

/** Pages to go straight to. Those of projects, people and organisations pass no filter, so they are left out while there is one. */
function jumpRows(results: SearchResults, targets: JumpTargets): SearchRow[] {
  const named = Object.keys(results.request.filters).length > 0 ? [] : namedRows(results, targets)
  return [...named, ...results.answer.titles.map(transcriptRow)].slice(0, MAX_JUMPS)
}

const inOrder = (a: SearchLine, b: SearchLine) => a.start_ms - b.start_ms || (a.id < b.id ? -1 : 1)

/** How far each transcript is opened up: how many of the lines read so far are listed. */
export type Opened = ReadonlyMap<string, number>

/**
 * The matching lines a transcript shows: its best few, and the first `opened`
 * of those read. The best few can come later in the meeting than that, and stay
 * listed all the same.
 */
function shownLines(transcript: SearchTranscript, read: readonly SearchLine[] = [], opened = 0): readonly SearchLine[] {
  const lines = new Map([...transcript.lines, ...read.slice(0, opened)].map((line) => [line.id, line]))
  return [...lines.values()].sort(inOrder)
}

/**
 * Opens a transcript up by the next few lines read that aren't listed yet: how
 * far that is, and the first of them. `short` when more has to be read to add as many as it should.
 */
export function openFurther(transcript: SearchTranscript, read: readonly SearchLine[] = [], opened = 0): { opened: number; first?: SearchLine; short: boolean } {
  const listed = new Set(shownLines(transcript, read, opened).map(({ id }) => id))
  const added = read.map((line, at) => ({ line, at })).filter(({ line }) => !listed.has(line.id)).slice(0, MORE_LINES)
  return {
    opened: added.length ? added.at(-1)!.at + 1 : opened,
    first: added[0]?.line,
    short: added.length < MORE_LINES && listed.size + added.length < transcript.line_count,
  }
}

/** Opened as far as the chosen line, where lines that match only since then have moved it further down. */
export function openThrough(opened: Opened, { answer, lines }: SearchResults, chosen: string | null): Opened {
  const transcript = answer.transcripts.find(({ id }) => chosen?.startsWith(lineKey(id, '')))
  if (!transcript) return opened
  const isChosen = ({ id }: SearchLine) => lineKey(transcript.id, id) === chosen
  const count = (lines[transcript.id]?.findIndex(isChosen) ?? -1) + 1
  if (count <= (opened.get(transcript.id) ?? 0) || transcript.lines.some(isChosen)) return opened
  return new Map(opened).set(transcript.id, count)
}

function lineRows(transcript: SearchTranscript, read: readonly SearchLine[] | undefined, opened: number | undefined): SearchRow[] {
  const shown = shownLines(transcript, read, opened)
  const left = transcript.line_count - shown.length
  return [
    { key: `group:${transcript.id}`, kind: 'group', transcript },
    ...shown.map((line) => ({ key: lineKey(transcript.id, line.id), kind: 'line' as const, transcript, line })),
    ...(left > 0 ? [{ key: `more:${transcript.id}`, kind: 'more-lines' as const, transcript, count: left }] : []),
  ]
}

export function resultSections(results: SearchResults, opened: Opened, targets: JumpTargets): RowSection[] {
  const { answer, request, lines } = results
  const more: SearchRow[] = answer.transcripts.length < answer.transcript_count ? [{ key: 'more-transcripts', kind: 'more-transcripts' }] : []
  if (request.terms.length === 0) return [{ heading: null, rows: [...answer.transcripts.map(transcriptRow), ...more] }]

  const jumps = jumpRows(results, targets)
  const unnamed = request.filters.include_unnamed ? 0 : answer.unnamed_line_count ?? 0
  return [
    { heading: 'Jump to', rows: jumps },
    {
      heading: jumps.length ? 'What was said' : null,
      rows: [
        ...answer.transcripts.flatMap((transcript) => lineRows(transcript, lines[transcript.id], opened.get(transcript.id))),
        ...more,
      ],
    },
    { heading: null, rows: unnamed ? [{ key: 'unnamed', kind: 'unnamed' as const, count: unnamed }] : [] },
  ].filter(({ rows }) => rows.length > 0)
}

/** The row to start on: something to open, not a heading or a button. */
export function firstRow(rows: readonly SearchRow[]): SearchRow | undefined {
  return rows.find(({ kind }) => kind !== 'group' && kind !== 'more-lines' && kind !== 'more-transcripts' && kind !== 'unnamed') ?? rows[0]
}

/** A transcript's matching lines in order, as far as they are known: all of them once there are `line_count`. */
export function knownLines({ lines }: SearchResults, transcript: SearchTranscript): readonly SearchLine[] {
  const read = lines[transcript.id]
  const all = shownLines(transcript, read, read?.length)
  // Fewer than all of them may have a gap before the best few.
  return all.length >= transcript.line_count ? all : read ?? []
}

/** Whether the search found nothing at all, titles and names included. */
export const foundNothing = (sections: readonly RowSection[]) =>
  !sections.some(({ rows }) => rows.some(({ kind }) => kind !== 'unnamed'))

