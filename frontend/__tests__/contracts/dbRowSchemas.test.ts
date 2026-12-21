/** @jest-environment node */

// The row schemas in contracts/db.ts against the generated database types.
// The checks are types: `npm run typecheck` fails when a schema and its table
// disagree on column names (a renamed, added or dropped column). Jest only
// strips types, so the runtime test just lists what is covered.
import type { z } from 'zod'
import type { Tables } from '@/infra/supabase/types'
import type {
  JobSchema,
  OrganisationSchema,
  PersonSchema,
  ProjectSchema,
  SegmentSchema,
  SpeakerSchema,
  TagSchema,
  TranscriptSchema,
  TranscriptSummarySchema,
  TranscriptTagSchema,
  WatchlistTermSchema,
  WordSchema,
} from '@/contracts/db'

type Keys<S extends z.ZodType> = keyof z.infer<S>
type Only<A, B> = Exclude<A, B>

/** The schema has exactly the table's columns. */
type SameColumns<S extends z.ZodType, T> =
  [Only<Keys<S>, keyof T>, Only<keyof T, Keys<S>>] extends [never, never] ? true : false
/** The schema reads only columns the table has. */
type RealColumns<S extends z.ZodType, T> = [Only<Keys<S>, keyof T>] extends [never] ? true : false

function holds<T extends true>(): T | undefined {
  return undefined
}

const COVERED = [
  'transcripts', 'projects', 'jobs', 'speakers', 'organisations', 'people',
  'segments', 'words', 'tags', 'watchlist', 'transcript_tags',
]

holds<SameColumns<typeof TranscriptSchema, Tables<'transcripts'>>>()
holds<SameColumns<typeof ProjectSchema, Tables<'projects'>>>()
holds<SameColumns<typeof JobSchema, Tables<'jobs'>>>()
holds<SameColumns<typeof SpeakerSchema, Tables<'speakers'>>>()
holds<SameColumns<typeof OrganisationSchema, Tables<'organisations'>>>()
holds<SameColumns<typeof PersonSchema, Tables<'people'>>>()
holds<SameColumns<typeof SegmentSchema, Tables<'segments'>>>()
holds<SameColumns<typeof WordSchema, Tables<'words'>>>()
holds<SameColumns<typeof TagSchema, Tables<'tags'>>>()
holds<SameColumns<typeof WatchlistTermSchema, Tables<'watchlist'>>>()

holds<RealColumns<typeof TranscriptTagSchema, Tables<'transcript_tags'>>>()
holds<RealColumns<typeof TranscriptSummarySchema, Tables<'transcripts'>>>()

// Jest needs one test per file; the checks above are the real ones.
test('lists the tables whose row schemas are checked', () => {
  expect(COVERED).toEqual([
    'transcripts', 'projects', 'jobs', 'speakers', 'organisations', 'people',
    'segments', 'words', 'tags', 'watchlist', 'transcript_tags',
  ])
})
