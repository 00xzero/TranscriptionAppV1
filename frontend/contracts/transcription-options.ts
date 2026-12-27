import { z } from 'zod'

// How a transcript is made, chosen in the capture dialog and fixed once the
// transcript exists. What each engine can do is in
// core/transcription/engines/capabilities.ts. Source of truth: the columns of the same names on
// `transcripts`, whose CHECK repeats this language list.

// The engines a transcript can be made with, named by brand in the dialog.
export const TRANSCRIPTION_ENGINES = ['deepgram', 'soniox', 'assemblyai', 'elevenlabs', 'speechmatics'] as const

export const TranscriptionEngineSchema = z.enum(TRANSCRIPTION_ENGINES)

// What each is called with its main model, the one used unless another is chosen.
export const TRANSCRIPTION_ENGINE_LABELS: Record<TranscriptionEngine, string> = {
  deepgram: 'Deepgram Nova-3',
  soniox: 'Soniox v6',
  assemblyai: 'AssemblyAI STT-3.7',
  elevenlabs: 'ElevenLabs Scribe v3',
  speechmatics: 'Speechmatics Enhanced',
}

// The brand alone, where the model would read oddly ("Not available with Soniox").
export const TRANSCRIPTION_ENGINE_BRANDS: Record<TranscriptionEngine, string> = {
  deepgram: 'Deepgram',
  soniox: 'Soniox',
  assemblyai: 'AssemblyAI',
  elevenlabs: 'ElevenLabs',
  speechmatics: 'Speechmatics',
}

// The other models offered, by the name the engine is asked for. `transcripts`
// repeats this list and each one's limits in its CHECKs.
export const TRANSCRIPTION_MODELS = ['nova-3-medical', 'nova-3-pharma', 'whisper-large', 'universal-2', 'melia-1'] as const

export const TranscriptionModelSchema = z.enum(TRANSCRIPTION_MODELS)

export const TRANSCRIPTION_MODEL_ENGINES: Record<TranscriptionModel, TranscriptionEngine> = {
  'nova-3-medical': 'deepgram',
  'nova-3-pharma': 'deepgram',
  'whisper-large': 'deepgram',
  'universal-2': 'assemblyai',
  'melia-1': 'speechmatics',
}

export const TRANSCRIPTION_MODEL_NAMES: Record<TranscriptionModel, string> = {
  'nova-3-medical': 'Nova-3 Medical',
  'nova-3-pharma': 'Nova-3 Pharma',
  'whisper-large': 'Whisper Large',
  'universal-2': 'Universal-2',
  'melia-1': 'Melia 1',
}

// Nova-3 languages offered. `multi` follows audio that switches between ten of
// them (en, es, fr, de, hi, ru, pt, ja, it, nl).
export const TRANSCRIPTION_LANGUAGES = ['en', 'es', 'fr', 'de', 'pt', 'it', 'nl', 'ja', 'hi', 'ru', 'multi'] as const

export const TranscriptionLanguageSchema = z.enum(TRANSCRIPTION_LANGUAGES)

export const TRANSCRIPTION_LANGUAGE_LABELS: Record<TranscriptionLanguage, string> = {
  en: 'English',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  pt: 'Portuguese',
  it: 'Italian',
  nl: 'Dutch',
  ja: 'Japanese',
  hi: 'Hindi',
  ru: 'Russian',
  multi: 'Mixed languages',
}

const OptionFields = z.object({
  engine: TranscriptionEngineSchema,
  // Left out for the engine's main model.
  model: TranscriptionModelSchema.optional(),
  language: TranscriptionLanguageSchema,
  detect_speakers: z.boolean(),
  // Only some engines and languages keep "um" and "uh"; see fillerWordsApply.
  keep_filler_words: z.boolean(),
  mask_profanity: z.boolean(),
})

const modelOfEngine = ({ engine = 'deepgram', model }: { engine?: TranscriptionEngine; model?: TranscriptionModel }) =>
  model === undefined || TRANSCRIPTION_MODEL_ENGINES[model] === engine
const modelOfEngineError = { message: 'The model belongs to another engine.', path: ['model'] }

export const TranscriptionOptionsSchema = OptionFields.refine(modelOfEngine, modelOfEngineError)

// Options saved before the engine could be chosen: queued events, recordings
// waiting in the browser, the last choice a browser remembers, and a tab opened
// before then. Read them through resolveTranscriptionOptions.
export const SavedTranscriptionOptionsSchema = OptionFields.extend({
  engine: TranscriptionEngineSchema.optional(),
}).refine(modelOfEngine, modelOfEngineError)

export type TranscriptionEngine = z.infer<typeof TranscriptionEngineSchema>
export type TranscriptionModel = z.infer<typeof TranscriptionModelSchema>
export type TranscriptionLanguage = z.infer<typeof TranscriptionLanguageSchema>
export type TranscriptionOptions = z.infer<typeof TranscriptionOptionsSchema>
export type SavedTranscriptionOptions = z.infer<typeof SavedTranscriptionOptionsSchema>

export const DEFAULT_TRANSCRIPTION_OPTIONS: TranscriptionOptions = Object.freeze({
  engine: 'deepgram',
  language: 'en',
  detect_speakers: true,
  keep_filler_words: true,
  mask_profanity: false,
})

/**
 * Full options from saved ones. Events queued before the options existed have
 * none and get what every transcript got then; anything saved before the
 * engine could be chosen was made with Deepgram. (Inngest validates event data
 * but hands the handler the unparsed value, so a schema default can't do this.)
 */
export function resolveTranscriptionOptions(options: SavedTranscriptionOptions | undefined): TranscriptionOptions {
  if (!options) return DEFAULT_TRANSCRIPTION_OPTIONS
  return { ...options, engine: options.engine ?? 'deepgram' }
}
