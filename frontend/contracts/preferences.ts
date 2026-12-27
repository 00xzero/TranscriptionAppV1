import { z } from 'zod'
import { KeyTermSchema, MAX_KEY_TERMS } from '@/contracts/api'
import { UuidSchema } from '@/contracts/primitives'
import {
  DEFAULT_TRANSCRIPTION_OPTIONS,
  TranscriptionEngineSchema,
  TranscriptionLanguageSchema,
  type TranscriptionOptions,
} from '@/contracts/transcription-options'

/** The speeds the player offers, and the ones a transcript can start at. */
export const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const
/** How far the J and L keys may move, in seconds. */
export const SKIP_SECONDS = [2, 5, 10, 15] as const
/** How dates and times are written: `automatic` leaves each place its own wording, in the reader's locale. */
export const DATE_FORMATS = ['automatic', 'day-first', 'month-first', 'iso'] as const
export const TIME_FORMATS = ['automatic', '12-hour', '24-hour'] as const

/** The columns a table of transcripts can have after the title, in the order they start in. */
export const TRANSCRIPT_COLUMNS = ['date', 'project', 'duration', 'tags', 'added'] as const
export type TranscriptColumn = (typeof TRANSCRIPT_COLUMNS)[number]

/** Every column once, in the order chosen, each shown or not. */
const TranscriptColumnsSchema = z
  .array(z.object({ id: z.enum(TRANSCRIPT_COLUMNS), shown: z.boolean() }))
  .refine((columns) => columns.length === TRANSCRIPT_COLUMNS.length &&
    TRANSCRIPT_COLUMNS.every((id) => columns.some((column) => column.id === id)))
export type TranscriptColumnChoice = z.infer<typeof TranscriptColumnsSchema>[number]

const oneOf = <const T extends readonly number[]>(values: T) =>
  z.number().refine((value): value is T[number] => values.includes(value))

/**
 * What a person chose, in Settings or in a table's Columns menu. A value that can't be read falls back on its
 * own, so one bad value never loses the others.
 */
export const PreferencesSchema = z.object({
  textSize: z.enum(['small', 'normal', 'large', 'extra-large']).catch('normal'),
  textFont: z.enum(['sans', 'serif']).catch('sans'),
  textWidth: z.enum(['narrow', 'normal', 'wide']).catch('normal'),
  startingSpeed: oneOf(PLAYBACK_RATES).catch(1),
  skipSeconds: oneOf(SKIP_SECONDS).catch(2),
  followAudio: z.boolean().catch(true),
  dateFormat: z.enum(DATE_FORMATS).catch('automatic'),
  timeFormat: z.enum(TIME_FORMATS).catch('automatic'),
  /** Capture starts with the options this browser used last. Off: with the defaults below. */
  rememberLastOptions: z.boolean().catch(true),
  defaultEngine: TranscriptionEngineSchema.catch(DEFAULT_TRANSCRIPTION_OPTIONS.engine),
  defaultLanguage: TranscriptionLanguageSchema.catch(DEFAULT_TRANSCRIPTION_OPTIONS.language),
  defaultDetectSpeakers: z.boolean().catch(DEFAULT_TRANSCRIPTION_OPTIONS.detect_speakers),
  defaultKeepFillerWords: z.boolean().catch(DEFAULT_TRANSCRIPTION_OPTIONS.keep_filler_words),
  defaultMaskProfanity: z.boolean().catch(DEFAULT_TRANSCRIPTION_OPTIONS.mask_profanity),
  /** Where a capture is filed unless it is opened from inside a project. Null is Unfiled. */
  defaultProjectId: UuidSchema.nullable().catch(null),
  /** Filled in whenever something is captured. */
  keyTerms: z.array(KeyTermSchema).max(MAX_KEY_TERMS).catch([]),
  /** The projects whose Sub-projects table was closed. It starts open everywhere else. */
  closedSubprojects: z.array(UuidSchema).catch([]),
  /** The tables of transcripts. Chosen from their Columns menu, not in Settings. */
  transcriptColumns: TranscriptColumnsSchema.catch(
    TRANSCRIPT_COLUMNS.map((id) => ({ id, shown: id !== 'added' }))),
})

export type Preferences = z.infer<typeof PreferencesSchema>
export type DateFormat = Preferences['dateFormat']
export type TimeFormat = Preferences['timeFormat']

export const DEFAULT_PREFERENCES: Preferences = PreferencesSchema.parse({})

/** The options set as defaults in Settings, as a transcript takes them. */
export const defaultTranscriptionOptions = (preferences: Preferences): TranscriptionOptions => ({
  engine: preferences.defaultEngine,
  language: preferences.defaultLanguage,
  detect_speakers: preferences.defaultDetectSpeakers,
  keep_filler_words: preferences.defaultKeepFillerWords,
  mask_profanity: preferences.defaultMaskProfanity,
})
