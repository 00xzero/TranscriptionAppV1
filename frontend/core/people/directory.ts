import type { DirectoryPerson, MergePreview, MergePreviewVoice, Organisation, PeopleDirectory, Person, PersonAppearance } from '@/contracts/db'
import { genericSpeakerLabel, UNKNOWN_SPEAKER_LABEL } from '@/core/speakers/labels'
import { compareNames, sameName } from '@/core/names'
import { calendarDay, meetingDay } from '@/core/transcripts/meeting-date'

/**
 * The People directory's list rules (spec §4): search, the organisation
 * filter, hidden people and the orders. Pure, so the list page and its
 * tests share one definition.
 */

/** The organisation filter's value for people with no organisation, beside organisation ids. */
export const NO_ORGANISATION = 'none'

type DatedTranscript = { meeting_date: string | null; created_at: string }
type LastSeen = Pick<DirectoryPerson, 'last_meeting_date' | 'last_undated_at'>

/** What people_directory answers for these transcripts. */
function lastSeenIn(transcripts: readonly DatedTranscript[]): LastSeen {
  let last_meeting_date: string | null = null
  let last_undated_at: string | null = null
  for (const { meeting_date, created_at } of transcripts) {
    if (meeting_date !== null) {
      if (last_meeting_date === null || meeting_date > last_meeting_date) last_meeting_date = meeting_date
    } else if (last_undated_at === null || Date.parse(created_at) > Date.parse(last_undated_at)) {
      last_undated_at = created_at
    }
  }
  return { last_meeting_date, last_undated_at }
}

/** The day of someone's latest meeting, YYYY-MM-DD, or null when there is none to say. In the reader's time zone unless one is given. */
export function lastSeenDay({ last_meeting_date, last_undated_at }: LastSeen, timeZone?: string): string | null {
  const undated = last_undated_at === null ? null : calendarDay(last_undated_at, timeZone)
  if (last_meeting_date === null || undated === null) return last_meeting_date ?? undated
  return undated > last_meeting_date ? undated : last_meeting_date
}

/** Keep a confirmed write visible even if the following directory read fails. */
export function updateDirectoryPerson(data: PeopleDirectory, person: Person, organisation?: Organisation | null): PeopleDirectory {
  const previous = data.people.find((entry) => entry.id === person.id)
  const organisations = organisation
    ? data.organisations.some((entry) => entry.id === organisation.id)
      ? data.organisations.map((entry) => entry.id === organisation.id ? { ...entry, ...organisation } : entry)
      : [...data.organisations, { ...organisation, person_count: 0 }]
    : data.organisations
  const updated = {
    ...previous, ...person,
    organisation_name: organisation?.name ?? organisations.find((entry) => entry.id === person.organisation_id)?.name ?? null,
    transcript_count: previous?.transcript_count ?? 0,
    last_meeting_date: previous?.last_meeting_date ?? null,
    last_undated_at: previous?.last_undated_at ?? null,
  }
  const people = (previous ? data.people.map((entry) => entry.id === person.id ? updated : entry) : [...data.people, updated])
    .map((entry) => organisation && entry.organisation_id === organisation.id
      ? { ...entry, organisation_name: organisation.name } : entry)
  return { people, organisations: organisations.map((entry) => ({
    ...entry, person_count: people.filter((person) => person.organisation_id === entry.id).length,
  })) }
}

/** Shows an organisation's new name on everyone in it. */
export function updateDirectoryOrganisation(data: PeopleDirectory, organisation: Organisation): PeopleDirectory {
  return {
    people: data.people.map((person) => person.organisation_id === organisation.id
      ? { ...person, organisation_name: organisation.name } : person),
    organisations: data.organisations.map((entry) => entry.id === organisation.id ? { ...entry, ...organisation } : entry),
  }
}

/** Takes a deleted organisation off its people. */
export function removeDirectoryOrganisation(data: PeopleDirectory, organisationId: string): PeopleDirectory {
  return {
    people: data.people.map((person) => person.organisation_id === organisationId
      ? { ...person, organisation_id: null, organisation_name: null } : person),
    organisations: data.organisations.filter(({ id }) => id !== organisationId),
  }
}

/**
 * Apply a confirmed merge before reloading. The guarded preview supplies its
 * appearance union, and `transcripts`, the list the app holds, their dates: if
 * any of the union isn't in it, when they were last seen is left unsaid.
 */
export function mergeDirectoryPeople(
  data: PeopleDirectory,
  survivor: Person,
  preview: MergePreview,
  transcripts: readonly (DatedTranscript & { id: string })[]
): PeopleDirectory {
  const mergedIds = new Set(preview.people.map((person) => person.person_id))
  const updated = updateDirectoryPerson({ ...data, people: data.people.filter((person) => !mergedIds.has(person.id)) }, survivor)
  const transcriptIds = new Set([
    ...preview.survivor_transcript_ids,
    ...preview.people.flatMap((person) => person.transcripts.map((row) => row.transcript_id)),
  ])
  const held = transcripts.filter((transcript) => transcriptIds.has(transcript.id))
  const lastSeen = lastSeenIn(held.length === transcriptIds.size ? held : [])
  const organisationName = [preview.survivor, ...preview.people]
    .find((person) => person.organisation_id === survivor.organisation_id)?.organisation_name ?? null
  return { ...updated, people: updated.people.map((person) => person.id === survivor.id ? {
    ...person, organisation_name: organisationName, transcript_count: transcriptIds.size, ...lastSeen,
  } : person) }
}

type ListedPerson = LastSeen & {
  id: string
  name: string
  organisation_id: string | null
  organisation_name: string | null
  hidden: boolean
}

/** People already called `name`, for the "Create another" wording. None for a blank name. */
export function namesakesOf<T extends { name: string }>(people: readonly T[], name: string): T[] {
  if (!name.trim()) return []
  return people.filter((person) => sameName(person.name, name))
}

/** Case-insensitive substring of the name or the organisation; outer whitespace is ignored. */
export function matchesPersonSearch(
  person: Pick<ListedPerson, 'name' | 'organisation_name'>,
  query: string
): boolean {
  const needle = query.trim().toLocaleLowerCase()
  if (!needle) return true
  return person.name.toLocaleLowerCase().includes(needle) ||
    (person.organisation_name?.toLocaleLowerCase().includes(needle) ?? false)
}

/**
 * The people the list shows. `organisations` holds the selected organisation
 * ids and NO_ORGANISATION; a person in any of them is shown, and with none
 * selected everyone is. Hidden people are left out unless `showHidden` is on.
 */
export function filterDirectory<T extends ListedPerson>(
  people: readonly T[],
  { query, organisations, showHidden }: { query: string; organisations: readonly string[]; showHidden: boolean }
): T[] {
  const selected = new Set(organisations)
  return people.filter((person) =>
    (showHidden || !person.hidden) &&
    (selected.size === 0 || selected.has(person.organisation_id ?? NO_ORGANISATION)) &&
    matchesPersonSearch(person, query))
}

type Sort<K extends string> = { id: K; desc: boolean }

/**
 * The rows in order. One with nothing under that heading (null) comes last in
 * either direction, and `tie` settles equal ones, whichever the direction.
 */
function sortRows<T>(
  rows: readonly T[],
  desc: boolean,
  valueOf: (row: T) => string | number | null,
  tie: (a: T, b: T) => number
): T[] {
  const direction = desc ? -1 : 1
  return rows
    .map((row) => ({ row, value: valueOf(row) }))
    .sort((a, b) => {
      if (a.value === null || b.value === null) return a.value === b.value ? tie(a.row, b.row) : a.value === null ? 1 : -1
      const order = typeof a.value === 'string' && typeof b.value === 'string'
        ? compareNames(a.value, b.value) : Number(a.value) - Number(b.value)
      return direction * order || tie(a.row, b.row)
    })
    .map(({ row }) => row)
}

/** YYYY-MM-DD as a number, in the same order. */
const dayNumber = (day: string | null) => (day === null ? null : Number(day.replaceAll('-', '')))

/** What the People table can be ordered by. */
export type PersonSortKey = 'name' | 'organisation' | 'transcripts' | 'lastSeen'
export type PersonSort = Sort<PersonSortKey>
export const BY_NAME: PersonSort = { id: 'name', desc: false }

/** Ties go by name, then id. */
export function sortDirectory<T extends ListedPerson & { transcript_count: number }>(people: readonly T[], sort: PersonSort = BY_NAME): T[] {
  return sortRows(people, sort.desc, (person) => {
    switch (sort.id) {
      case 'name': return person.name
      case 'organisation': return person.organisation_name
      case 'transcripts': return person.transcript_count
      case 'lastSeen': return dayNumber(lastSeenDay(person))
    }
  }, (a, b) => compareNames(a.name, b.name) || (a.id < b.id ? -1 : 1))
}

/**
 * A person's share of the speaking in one transcript, as a whole percentage;
 * null when nobody's speaking time is known.
 */
export function talkShare(talkMs: number, totalMs: number): number | null {
  if (totalMs <= 0) return null
  return Math.round((100 * Math.min(talkMs, totalMs)) / totalMs)
}

/** What the transcripts someone appears in can be ordered by. */
export const APPEARANCE_SORT_KEYS = ['title', 'project', 'date', 'speaking'] as const
export type AppearanceSortKey = (typeof APPEARANCE_SORT_KEYS)[number]
export type AppearanceSort = Sort<AppearanceSortKey>
export const LATEST_FIRST: AppearanceSort = { id: 'date', desc: true }

/**
 * Equal ones go by meeting day, then when they were added, newest first, then
 * by id; by date, the oldest first, a day's own are oldest first too. The
 * rules of `sortTranscripts`.
 */
export function sortAppearances<T extends DatedTranscript & Pick<PersonAppearance, 'transcript_id'> & Partial<PersonAppearance>>(
  rows: readonly T[],
  sort: AppearanceSort = LATEST_FIRST,
  projectName: (projectId: string) => string | undefined = () => undefined
): T[] {
  const newest = sort.id === 'date' && !sort.desc ? -1 : 1
  return sortRows(rows, sort.desc, (row) => {
    switch (sort.id) {
      case 'title': return row.title?.trim() || null
      case 'project': return (row.project_id && projectName(row.project_id)) || null
      case 'date': return dayNumber(meetingDay(row))
      case 'speaking': return row.talk_ms ?? null
    }
  }, (a, b) =>
    newest * (dayNumber(meetingDay(b))! - dayNumber(meetingDay(a))! || Date.parse(b.created_at) - Date.parse(a.created_at)) ||
    (a.transcript_id < b.transcript_id ? -1 : 1))
}

/** `lastSeen` is a calendar day, YYYY-MM-DD. */
export type AppearanceTotals = { transcripts: number; talkMs: number; lastSeen: string | null }

/** The person page's summary, from their appearances. */
export function appearanceTotals(rows: readonly (DatedTranscript & { talk_ms: number })[]): AppearanceTotals {
  return {
    transcripts: rows.length,
    talkMs: rows.reduce((sum, row) => sum + row.talk_ms, 0),
    lastSeen: lastSeenDay(lastSeenIn(rows)),
  }
}

/**
 * How a merge preview names a local voice: its own label, or the detected
 * speakers its segments came from, since a linked speaker's own ordinal names
 * no voice the engine heard.
 */
export function describeMergeVoice(voice: Pick<MergePreviewVoice, 'custom_label' | 'detected_ordinals'>): string {
  if (voice.custom_label) return voice.custom_label
  const sources = voice.detected_ordinals.map((ordinal) =>
    ordinal === null ? UNKNOWN_SPEAKER_LABEL : genericSpeakerLabel(ordinal))
  return sources.length > 0 ? `From ${sources.join(', ')}` : UNKNOWN_SPEAKER_LABEL
}
