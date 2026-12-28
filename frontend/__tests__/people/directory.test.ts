/** @vitest-environment node */
import { describe, expect, test } from 'vitest'

import type { DirectoryPerson, MergePreview, PeopleDirectory } from '@/contracts/db'
import {
  appearanceTotals,
  BY_NAME,
  describeMergeVoice,
  filterDirectory,
  lastSeenDay,
  matchesPersonSearch,
  mergeDirectoryPeople,
  namesakesOf,
  NO_ORGANISATION,
  removeDirectoryOrganisation,
  sortAppearances,
  sortDirectory,
  talkShare,
  updateDirectoryOrganisation,
  type AppearanceSort,
  type PersonSort,
} from '@/core/people/directory'
import { exactByName, matchByName } from '@/core/names'

const person = (overrides: Partial<DirectoryPerson> & { id: string; name: string }): DirectoryPerson => ({
  user_id: 'u1', organisation_id: null, organisation_name: null, preferred_color: '#4F638C', hidden: false,
  created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', transcript_count: 0, last_meeting_date: null, last_undated_at: null,
  ...overrides,
})

const alex = person({ id: 'a', name: 'Alex Morgan', organisation_id: 'acme', organisation_name: 'ACME',
  transcript_count: 2, last_meeting_date: null, last_undated_at: '2026-09-10T00:00:00Z' })
const blair = person({ id: 'b', name: 'blair', transcript_count: 1, last_meeting_date: null, last_undated_at: '2026-09-20T00:00:00Z' })
const casey = person({ id: 'c', name: 'Casey', hidden: true, organisation_id: 'globex', organisation_name: 'Globex',
  transcript_count: 1, last_meeting_date: null, last_undated_at: '2026-09-15T00:00:00Z' })
// Never seen, but created after everyone's last appearance.
const drew = person({ id: 'd', name: 'Drew', created_at: '2026-09-25T00:00:00Z' })
const everyone = [alex, blair, casey, drew]

describe('confirmed directory merges', () => {
  const metadata = (person: DirectoryPerson) => ({ person_id: person.id, name: person.name,
    preferred_color: person.preferred_color, organisation_id: person.organisation_id,
    organisation_name: person.organisation_name })
  const directory: PeopleDirectory = {
    people: everyone,
    organisations: [
      { id: 'acme', name: 'ACME', user_id: 'u1', created_at: '', updated_at: '', person_count: 1 },
      { id: 'globex', name: 'Globex', user_id: 'u1', created_at: '', updated_at: '', person_count: 1 },
    ],
  }

  // The app's own list: z's meeting was long before it was added.
  const listed = [
    { id: 'w', meeting_date: null, created_at: '2026-09-29T12:00:00Z' },
    { id: 'x', meeting_date: '2026-09-28', created_at: '2026-09-28T12:00:00Z' },
    { id: 'y', meeting_date: null, created_at: '2026-09-10T12:00:00Z' },
    { id: 'z', meeting_date: '2026-03-01', created_at: '2026-09-30T12:00:00Z' },
    { id: 'someone else', meeting_date: '2026-12-01', created_at: '2026-12-01T12:00:00Z' },
  ]

  test('removes source identities and counts each overlapping transcript once, last seen at the latest meeting', () => {
    const preview: MergePreview = {
      survivor: metadata(alex), survivor_transcript_ids: ['x', 'y'],
      people: [
        { ...metadata(blair), transcripts: [
          { transcript_id: 'y', title: null, created_at: '2026-09-10T00:00:00Z', voices: [] },
          { transcript_id: 'z', title: null, created_at: '2026-09-30T00:00:00Z', voices: [] },
        ] },
        { ...metadata(casey), transcripts: [
          { transcript_id: 'z', title: null, created_at: '2026-09-30T00:00:00Z', voices: [] },
          { transcript_id: 'w', title: null, created_at: '2026-09-29T00:00:00Z', voices: [] },
        ] },
      ],
    }

    const merged = mergeDirectoryPeople(directory, { ...alex, updated_at: '2026-10-10T00:00:00Z' }, preview, listed)

    expect(merged.people.map((person) => person.id)).toEqual(['a', 'd'])
    expect(merged.people[0]).toMatchObject({
      organisation_id: 'acme', organisation_name: 'ACME', transcript_count: 4,
      last_meeting_date: '2026-09-28', last_undated_at: '2026-09-29T12:00:00Z', updated_at: '2026-10-10T00:00:00Z',
    })
    expect(merged.organisations.map((organisation) => organisation.person_count)).toEqual([1, 0])
    expect(merged.people[1]).toEqual(drew)
    expect(directory.people).toEqual(everyone)
    expect(directory.organisations[1].person_count).toBe(1)
  })

  test('silent source links add no appearances or last-seen date', () => {
    const preview: MergePreview = {
      survivor: metadata(alex), survivor_transcript_ids: ['x', 'y'],
      people: [{ ...metadata(casey), transcripts: [] }],
    }
    const merged = mergeDirectoryPeople(directory, alex, preview, listed)
    expect(merged.people.find((person) => person.id === alex.id)).toMatchObject({
      transcript_count: 2, last_meeting_date: '2026-09-28', last_undated_at: '2026-09-10T12:00:00Z',
    })
    expect(merged.people.some((person) => person.id === casey.id)).toBe(false)

    const empty = mergeDirectoryPeople(directory, alex, { ...preview, survivor_transcript_ids: [] }, listed)
    expect(empty.people.find((person) => person.id === alex.id)).toMatchObject({
      transcript_count: 0, last_meeting_date: null, last_undated_at: null,
    })
  })

  test('a transcript the app has not listed leaves last seen unsaid, not guessed from the others', () => {
    const preview: MergePreview = {
      survivor: metadata(alex), survivor_transcript_ids: ['x', 'y'], people: [{ ...metadata(casey), transcripts: [] }],
    }
    const merged = mergeDirectoryPeople(directory, alex, preview, listed.filter(({ id }) => id !== 'y'))
    expect(merged.people.find((person) => person.id === alex.id)).toMatchObject({
      transcript_count: 2, last_meeting_date: null, last_undated_at: null,
    })
  })
})

describe('search (spec §4)', () => {
  test.each([
    ['alex', true], ['  MORGAN ', true], ['ex mo', true], ['acme', true], ['cme', true],
    ['globex', false], ['zed', false], ['', true], ['   ', true],
  ])('%j matches Alex Morgan at ACME: %s', (query, expected) => {
    expect(matchesPersonSearch(alex, query)).toBe(expected)
  })

  test('a person without an organisation matches on name only', () => {
    expect(matchesPersonSearch(blair, 'acme')).toBe(false)
    expect(matchesPersonSearch(blair, 'BLA')).toBe(true)
  })
})

describe('confirmed organisation changes', () => {
  const data: PeopleDirectory = { people: everyone, organisations: [
    { id: 'acme', user_id: 'u1', name: 'ACME', created_at: '', updated_at: '', person_count: 1 },
    { id: 'globex', user_id: 'u1', name: 'Globex', created_at: '', updated_at: '', person_count: 1 },
  ] }

  test('a new name shows on everyone in it', () => {
    const renamed = updateDirectoryOrganisation(data, { id: 'acme', user_id: 'u1', name: 'Acme Ltd', created_at: '', updated_at: '' })
    expect(renamed.people.map((entry) => entry.organisation_name)).toEqual(['Acme Ltd', null, 'Globex', null])
    expect(renamed.organisations.map(({ name, person_count }) => [name, person_count])).toEqual([['Acme Ltd', 1], ['Globex', 1]])
  })

  test('a deleted one comes off its people, who all stay', () => {
    const left = removeDirectoryOrganisation(data, 'acme')
    expect(left.people.map((entry) => [entry.organisation_id, entry.organisation_name]))
      .toEqual([[null, null], [null, null], ['globex', 'Globex'], [null, null]])
    expect(left.organisations.map(({ id }) => id)).toEqual(['globex'])
  })
})

describe('filterDirectory', () => {
  const filter = (options: Partial<Parameters<typeof filterDirectory>[1]>) =>
    filterDirectory(everyone, { query: '', organisations: [], showHidden: false, ...options })
      .map((entry) => entry.id)

  test('hidden people are left out unless Show hidden is on', () => {
    expect(filter({})).toEqual(['a', 'b', 'd'])
    expect(filter({ showHidden: true })).toEqual(['a', 'b', 'c', 'd'])
  })

  test('filters by one organisation, or by none', () => {
    expect(filter({ organisations: ['acme'] })).toEqual(['a'])
    expect(filter({ organisations: ['globex'] })).toEqual([])
    expect(filter({ organisations: ['globex'], showHidden: true })).toEqual(['c'])
    expect(filter({ organisations: [NO_ORGANISATION] })).toEqual(['b', 'd'])
  })

  test('several selected show anyone in any of them', () => {
    expect(filter({ organisations: ['acme', 'globex'], showHidden: true })).toEqual(['a', 'c'])
    expect(filter({ organisations: ['acme', NO_ORGANISATION] })).toEqual(['a', 'b', 'd'])
    // An organisation no one belongs to adds no one.
    expect(filter({ organisations: ['acme', 'initech'] })).toEqual(['a'])
  })

  test('combines search with the other filters', () => {
    expect(filter({ query: 'a', organisations: [NO_ORGANISATION] })).toEqual(['b'])
    expect(filter({ query: 'globex', showHidden: true })).toEqual(['c'])
  })
})

describe('lastSeenDay', () => {
  const seen = (last_meeting_date: string | null, last_undated_at: string | null, zone = 'UTC') =>
    lastSeenDay({ last_meeting_date, last_undated_at }, zone)

  test('is the later of the newest meeting date and the day the newest undated transcript was added', () => {
    expect(seen('2026-09-10', '2026-09-20T12:00:00Z')).toBe('2026-09-20')
    expect(seen('2026-09-21', '2026-09-20T12:00:00Z')).toBe('2026-09-21')
    expect(seen('2026-09-10', null)).toBe('2026-09-10')
    expect(seen(null, '2026-09-20T12:00:00Z')).toBe('2026-09-20')
    expect(seen(null, null)).toBeNull()
  })

  test('which is later can depend on where the reader is', () => {
    expect(seen('2026-09-20', '2026-09-20T20:00:00Z', 'Asia/Tokyo')).toBe('2026-09-21')
    expect(seen('2026-09-20', '2026-09-20T20:00:00Z', 'America/Los_Angeles')).toBe('2026-09-20')
  })
})

test('appearances run from the latest meeting, and within a day from the last one added', () => {
  const row = (transcript_id: string, meeting_date: string | null, created_at: string) => ({ transcript_id, meeting_date, created_at })
  expect(sortAppearances([
    row('old meeting, added last', '2026-01-05', '2026-09-30T12:00:00Z'),
    row('b', '2026-09-20', '2026-09-20T12:00:00Z'),
    row('a', '2026-09-20', '2026-09-20T12:00:00Z'),
    row('undated', null, '2026-09-21T12:00:00Z'),
    row('same day, added later', '2026-09-20', '2026-09-22T12:00:00Z'),
  ]).map(({ transcript_id }) => transcript_id))
    .toEqual(['undated', 'same day, added later', 'a', 'b', 'old meeting, added last'])
})

test('appearances go by any heading, what is empty last either way, and ties by the latest meeting', () => {
  const row = (transcript_id: string, title: string | null, project_id: string | null, meeting_date: string, talk_ms: number) =>
    ({ transcript_id, title, project_id, meeting_date, created_at: '2026-09-30T12:00:00Z', talk_ms, transcript_talk_ms: 0 })
  const rows = [
    row('a', 'Session 10', 'p2', '2026-09-01', 5_000),
    row('b', null, null, '2026-09-02', 9_000),
    row('c', 'session 9', 'p1', '2026-09-03', 5_000),
  ]
  const by = (sort: AppearanceSort) =>
    sortAppearances(rows, sort, (id) => ({ p1: 'Alpha', p2: 'Beta' })[id]).map(({ transcript_id }) => transcript_id).join('')
  expect(by({ id: 'title', desc: false })).toBe('cab')
  expect(by({ id: 'title', desc: true })).toBe('acb')
  expect(by({ id: 'project', desc: false })).toBe('cab')
  expect(by({ id: 'project', desc: true })).toBe('acb')
  expect(by({ id: 'date', desc: false })).toBe('abc')
  expect(by({ id: 'speaking', desc: true })).toBe('bca')
  expect(by({ id: 'speaking', desc: false })).toBe('cab')
})

describe('sortDirectory', () => {
  const order = (sort: PersonSort, people = everyone) => sortDirectory(people, sort).map((entry) => entry.id).join('')

  test('by name to begin with, ignoring case', () => {
    expect(sortDirectory([drew, casey, blair, alex]).map((entry) => entry.name)).toEqual(['Alex Morgan', 'blair', 'Casey', 'Drew'])
    expect(order({ id: 'name', desc: true })).toBe('dcba')
  })

  test('by organisation, with those in none last either way', () => {
    expect(order({ id: 'organisation', desc: false })).toBe('acbd')
    expect(order({ id: 'organisation', desc: true })).toBe('cabd')
  })

  test('by how many transcripts, ties by name', () => {
    expect(order({ id: 'transcripts', desc: true })).toBe('abcd')
    expect(order({ id: 'transcripts', desc: false })).toBe('dbca')
  })

  test('last seen goes by the meeting, not by when it was added, with those never seen last either way', () => {
    const backdated = person({ id: 'e', name: 'Eden', transcript_count: 1, last_meeting_date: '2026-02-01' })
    expect(order({ id: 'lastSeen', desc: true }, [backdated, ...everyone])).toBe('bcaed')
    expect(order({ id: 'lastSeen', desc: false }, [backdated, ...everyone])).toBe('eacbd')
  })

  test('namesakes keep one order, by id', () => {
    const sams = ['2', '1'].map((id) => person({ id, name: 'Sam' }))
    expect(order(BY_NAME, sams)).toBe('12')
    expect(order({ id: 'transcripts', desc: true }, sams)).toBe('12')
  })
})

describe('namesakes (Create another)', () => {
  test('matches the whole name, trimmed and ignoring case', () => {
    expect(namesakesOf(everyone, '  BLAIR ').map((entry) => entry.id)).toEqual(['b'])
    expect(namesakesOf(everyone, 'Alex')).toEqual([])
  })

  test('a hidden namesake still counts', () => {
    expect(namesakesOf(everyone, 'casey').map((entry) => entry.id)).toEqual(['c'])
  })

  test('a blank name has none', () => {
    expect(namesakesOf([person({ id: 'x', name: ' ' })], '  ')).toEqual([])
  })
})

describe('organisation type-ahead', () => {
  const organisations = [{ id: 'acme', name: 'ACME' }, { id: 'globex', name: 'Globex Corp' }]

  test('matches substrings ignoring case, and lists every organisation for a blank query', () => {
    expect(matchByName(organisations, 'corp').map((entry) => entry.id)).toEqual(['globex'])
    expect(matchByName(organisations, ' ').map((entry) => entry.id)).toEqual(['acme', 'globex'])
  })

  test('an exact name ignoring case is reused, not created again', () => {
    expect(exactByName(organisations, ' acme ')?.id).toBe('acme')
    expect(exactByName(organisations, 'acm')).toBeUndefined()
    expect(exactByName(organisations, '')).toBeUndefined()
  })
})

describe('describeMergeVoice', () => {
  test('a voice with its own label keeps it', () => {
    expect(describeMergeVoice({ custom_label: 'Sam (typo)', detected_ordinals: [2] })).toBe('Sam (typo)')
  })

  // A linked speaker's own ordinal names no voice Deepgram heard.
  test('an unlabelled voice is described by the detected speakers its segments came from', () => {
    expect(describeMergeVoice({ custom_label: null, detected_ordinals: [1, 3] })).toBe('From Speaker 1, Speaker 3')
    expect(describeMergeVoice({ custom_label: null, detected_ordinals: [2, null] }))
      .toBe('From Speaker 2, Unknown speaker')
  })
})

describe('speaking time', () => {
  test('the share is a whole percentage of everyone\'s speaking time, or nothing when none is known', () => {
    expect(talkShare(150_000, 600_000)).toBe(25)
    expect(talkShare(1_000, 300_000)).toBe(0)
    expect(talkShare(600_000, 600_000)).toBe(100)
    // Never above everyone's total, however the lengths were measured.
    expect(talkShare(700_000, 600_000)).toBe(100)
    expect(talkShare(0, 0)).toBeNull()
  })

  test('the summary totals transcripts and speaking time, with the latest meeting', () => {
    expect(appearanceTotals([
      { meeting_date: null, created_at: '2026-09-10T12:00:00Z', talk_ms: 60_000 },
      { meeting_date: '2026-03-01', created_at: '2026-09-20T12:00:00Z', talk_ms: 30_000 },
    ])).toEqual({ transcripts: 2, talkMs: 90_000, lastSeen: '2026-09-10' })
    expect(appearanceTotals([])).toEqual({ transcripts: 0, talkMs: 0, lastSeen: null })
  })
})
