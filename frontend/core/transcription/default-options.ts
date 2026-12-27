import type { Preferences } from '@/contracts/preferences'
import { TRANSCRIPTION_MODEL_ENGINES, type TranscriptionOptions } from '@/contracts/transcription-options'
import { engineChoice, languageForChoice } from './engines/capabilities'

/**
 * The options set as defaults in Settings, as a transcript takes them. Two tabs
 * can save a model and a language that don't go together, and such an upload is
 * refused, so the language is English where the model can't follow the saved one.
 */
export function defaultTranscriptionOptions(preferences: Preferences): TranscriptionOptions {
  const { defaultEngine: engine, defaultModel } = preferences
  const model = defaultModel && TRANSCRIPTION_MODEL_ENGINES[defaultModel] === engine ? defaultModel : undefined
  return {
    engine,
    ...(model ? { model } : {}),
    language: languageForChoice(engineChoice({ engine, model }), preferences.defaultLanguage),
    detect_speakers: preferences.defaultDetectSpeakers,
    keep_filler_words: preferences.defaultKeepFillerWords,
    mask_profanity: preferences.defaultMaskProfanity,
  }
}
