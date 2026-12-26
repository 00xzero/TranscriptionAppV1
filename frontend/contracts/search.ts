/**
 * Recall search: what the browser asks search_transcripts and
 * search_meeting_days for, and what they answer.
 */
import { z } from 'zod'
import { SpeakerSchema } from './db'
import { UuidSchema } from './primitives'

const day = z.iso.date()

/** Limits the database also holds (search_terms). */
export const MAX_SEARCH_TERMS = 12
export const MAX_SEARCH_LENGTH = 200
/** Tags, people or organisations in one search. The database refuses more. */
export const MAX_FILTER_CHOICES = 200

/** One thing every matching line must say. */
export const SearchTermSchema = z.union([
  // Any of a word's forms. An unfinished one may be the start of a word.
  z.strictObject({ word: z.string().min(1), forms: z.array(z.string()).max(40), unfinished: z.boolean() }),
  // Exactly these words, in this order.
  z.strictObject({ phrase: z.string().min(1) }),
  // Compared as plain text: Japanese, which has no spaces.
  z.strictObject({ plain: z.string().min(1) }),
])
export type SearchTerm = z.infer<typeof SearchTermSchema>

/** A key left out is no filter; an empty list matches nothing. */
export const SearchFiltersSchema = z.strictObject({
  project_id: UuidSchema.optional(),
  tag_ids: z.array(UuidSchema).max(MAX_FILTER_CHOICES).optional(),
  // Said by any of these people, or anyone now in these organisations.
  person_ids: z.array(UuidSchema).max(MAX_FILTER_CHOICES).optional(),
  organisation_ids: z.array(UuidSchema).max(MAX_FILTER_CHOICES).optional(),
  from: day.optional(),
  to: day.optional(),
  include_unnamed: z.boolean().optional(),
})
export type SearchFilters = z.infer<typeof SearchFiltersSchema>

export const SearchRequestSchema = z.strictObject({
  terms: z.array(SearchTermSchema).max(MAX_SEARCH_TERMS),
  filters: SearchFiltersSchema,
  timeZone: z.string().min(1),
  /** Try the closest spellings of words found nowhere. Slow: only once typing has stopped. */
  near: z.boolean().optional(),
  transcriptOffset: z.number().int().nonnegative().optional(),
  /** One meeting's matching lines, in order, instead of the best of each. */
  transcriptId: UuidSchema.optional(),
  lineOffset: z.number().int().nonnegative().optional(),
})
export type SearchRequest = z.infer<typeof SearchRequestSchema>

/** What a term was taken to mean, in the order asked. */
export const SearchMeaningSchema = z.union([
  z.object({ word: z.string(), found: z.literal(true), words: z.array(z.string()), spelled: z.boolean().optional() }),
  z.object({ word: z.string(), found: z.literal(true), prefix: z.string() }),
  // Not found, or punctuation alone, which asks for nothing.
  z.object({ word: z.string(), found: z.boolean() }),
  z.object({ phrase: z.string(), found: z.boolean() }),
  z.object({ plain: z.string(), found: z.boolean() }),
])
export type SearchMeaning = z.infer<typeof SearchMeaningSchema>

export const SearchLineSchema = z.object({
  id: UuidSchema,
  start_ms: z.number().int(),
  speaker_id: UuidSchema.nullable(),
  text: z.string(),
})
export type SearchLine = z.infer<typeof SearchLineSchema>

const SearchTitleSchema = z.object({
  id: UuidSchema,
  title: z.string().nullable(),
  meeting_date: z.string().nullable(),
  created_at: z.string(),
})

const totals = { line_count: z.number().int(), transcript_count: z.number().int() }

const SearchSpeakerSchema = SpeakerSchema.pick({ id: true, transcript_id: true, ordinal: true, custom_label: true, person_id: true })
  .extend({ talk_ms: z.number() })

export const SearchAnswerSchema = z.object({
  ...totals,
  terms: z.array(SearchMeaningSchema),
  transcripts: z.array(SearchTitleSchema.extend({
    duration_seconds: z.number().nullable(),
    line_count: z.number().int(),
    lines: z.array(SearchLineSchema),
  })),
  titles: z.array(SearchTitleSchema),
  // Everyone with a line in those transcripts, in the order they first speak.
  speakers: z.array(SearchSpeakerSchema),
  // Matching lines of voices nobody has named; null without a people filter.
  unnamed_line_count: z.number().int().nullable(),
  // What there is without the filters, when they leave nothing: said, and whether any title matches.
  unfiltered: z.object({ ...totals, title_match: z.boolean() }).nullable(),
})
export type SearchAnswer = z.infer<typeof SearchAnswerSchema>
export type SearchTranscript = SearchAnswer['transcripts'][number]
export type SearchSpeaker = SearchAnswer['speakers'][number]

/** Who spoke in a transcript, in the order they first speak, and its first lines (transcript_opening). */
export const TranscriptOpeningSchema = z.object({ speakers: z.array(SearchSpeakerSchema), lines: z.array(SearchLineSchema) })
export type TranscriptOpening = z.infer<typeof TranscriptOpeningSchema>

/** The answer's page sizes (search_transcripts). */
export const SEARCH_PAGE = 20
export const SEARCH_LINES_PAGE = 100

export const MeetingDaysSchema = z.array(z.object({ day, count: z.number().int() }))
export type MeetingDays = z.infer<typeof MeetingDaysSchema>
