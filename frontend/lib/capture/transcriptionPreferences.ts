import {
  DEFAULT_TRANSCRIPTION_OPTIONS,
  SavedTranscriptionOptionsSchema,
  resolveTranscriptionOptions,
  type TranscriptionOptions,
} from '@/contracts/transcription-options'
import { canRecordWith } from '@/core/transcription/engines/capabilities'

// The options of the last transcript this browser began, offered again the next
// time the capture dialog opens. Per browser, like the preferred microphone.
export const TRANSCRIPTION_PREFERENCES_KEY = 'capture.transcriptionOptions'
// Those of the last recording, for when the ones above are of an engine that
// takes only uploads.
export const RECORDING_PREFERENCES_KEY = 'capture.recordingOptions'

function readOptions(key: string): TranscriptionOptions | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return null
    // A choice saved before the engine could be chosen is kept, with Deepgram.
    const parsed = SavedTranscriptionOptionsSchema.safeParse(JSON.parse(raw))
    return parsed.success ? resolveTranscriptionOptions(parsed.data) : null
  } catch {
    return null
  }
}

function saveOptions(key: string, options: TranscriptionOptions): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(key, JSON.stringify(options))
  } catch {
    // localStorage may be disabled — non-fatal
  }
}

export const readTranscriptionPreferences = () => readOptions(TRANSCRIPTION_PREFERENCES_KEY) ?? DEFAULT_TRANSCRIPTION_OPTIONS

export const saveTranscriptionPreferences = (options: TranscriptionOptions) => saveOptions(TRANSCRIPTION_PREFERENCES_KEY, options)

/** Null when nothing was recorded in this browser yet. */
export const readRecordingPreferences = () => readOptions(RECORDING_PREFERENCES_KEY)

/**
 * After a recording has begun. Uploads start with these options too, unless
 * their choice is of an engine that can't record: that one stays. One picked
 * here but never used is no choice, so the saved one counts as well.
 */
export function saveRecordingPreferences(recorded: TranscriptionOptions, uploadOptions: TranscriptionOptions): void {
  saveOptions(RECORDING_PREFERENCES_KEY, recorded)
  if (canRecordWith(uploadOptions) || canRecordWith(readTranscriptionPreferences())) saveTranscriptionPreferences(recorded)
}
