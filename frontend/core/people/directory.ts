import type { DirectoryPerson, MergePreview, MergePreviewVoice, Organisation, PeopleDirectory, Person } from '@/contracts/db'
import { genericSpeakerLabel, UNKNOWN_SPEAKER_LABEL } from '@/core/speakers/labels'
import { sameName } from '@/core/names'
import { calendarDay, meetingDay } from '@/core/transcripts/meeting-date'

/**
 * The People directory's list rules (spec §4): search, the organisation
 * filter, hidden people and the two orders. Pure, so the list page and its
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

export type DirectoryOrder = 'recent' | 'name'

type ListedPerson = LastSeen & {
  id: string
  name: string
  organisation_id: string | null
  organisation_name: string | null
  hidden: boolean
  created_at: string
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

const compareNames = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' })

/**
 * 'recent': latest meeting day first; a person with none is placed by the day
 * they were created, on the same timeline. 'name': A–Z. Ties go by name, then id.
 */
export function sortDirectory<T extends ListedPerson>(people: readonly T[], order: DirectoryOrder): T[] {
  const byName = (a: T, b: T) => compareNames(a.name, b.name) || a.id.localeCompare(b.id)
  if (order === 'name') return [...people].sort(byName)
  return people
    .map((person) => ({ person, day: lastSeenDay(person) ?? calendarDay(person.created_at) }))
    .sort((a, b) => (a.day === b.day ? byName(a.person, b.person) : a.day < b.day ? 1 : -1))
    .map(({ person }) => person)
}

/**
 * A person's share of the speaking in one transcript, as a whole percentage;
 * null when nobody's speaking time is known.
 */
export function talkShare(talkMs: number, totalMs: number): number | null {
  if (totalMs <= 0) return null
  return Math.round((100 * Math.min(talkMs, totalMs)) / totalMs)
}

/** Latest meeting day first. Within a day, the last one added first, then by id. */
export function sortAppearances<T extends DatedTranscript & { transcript_id: string }>(rows: readonly T[]): T[] {
  return rows
    .map((row) => ({ row, day: meetingDay(row) }))
    .sort((a, b) =>
      (a.day === b.day ? 0 : a.day < b.day ? 1 : -1) ||
      Date.parse(b.row.created_at) - Date.parse(a.row.created_at) ||
      (a.row.transcript_id < b.row.transcript_id ? -1 : 1))
    .map(({ row }) => row)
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
