/** Which options a recording and an upload start with, and what is remembered of them. */
import { act, renderHook } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'

import { DEFAULT_TRANSCRIPTION_OPTIONS, type TranscriptionOptions } from '@/contracts/transcription-options'
import { useCaptureForm } from '@/components/CaptureModal/useCaptureForm'
import { readTranscriptionPreferences, saveRecordingPreferences, saveTranscriptionPreferences } from '@/lib/capture/transcriptionPreferences'

vi.mock('@/lib/capture/useCapture', () => ({ useCapture: () => ({ resetError: vi.fn(), progress: 'idle' }) }))
vi.mock('@/lib/recording/guardedNavigation', () => ({ useGuardedNavigate: () => ({ push: vi.fn() }) }))
vi.mock('@/lib/projects/ProjectsProvider', () => ({ useProjectsData: () => ({ tree: [], projectsLoading: false, projectError: null }) }))

const speechmatics: TranscriptionOptions = { ...DEFAULT_TRANSCRIPTION_OPTIONS, engine: 'speechmatics', language: 'es', mask_profanity: true }
const soniox: TranscriptionOptions = { ...DEFAULT_TRANSCRIPTION_OPTIONS, engine: 'soniox', language: 'fr' }

const open = (defaultOptions: TranscriptionOptions | null = null) => renderHook(() => useCaptureForm({
  isCaptureModalOpen: true, closeCaptureModal: vi.fn(), savedKeyTerms: [], defaultOptions,
})).result

beforeEach(() => window.localStorage.clear())

test('a recording shares the upload\'s options while their engine can record', () => {
  saveTranscriptionPreferences(soniox)
  const form = open()
  expect(form.current.recordingOptions).toEqual(soniox)
  act(() => form.current.setRecordingOptions({ ...soniox, language: 'de' }))
  expect(form.current.transcriptionOptions.language).toBe('de')
})

test('after an upload with Speechmatics, a recording starts with Deepgram and the same other options', () => {
  saveTranscriptionPreferences(speechmatics)
  const form = open()
  expect(form.current.transcriptionOptions).toEqual(speechmatics)
  expect(form.current.recordingOptions).toEqual({ ...speechmatics, engine: 'deepgram' })
})

test('or with the options last recorded with', () => {
  saveRecordingPreferences(soniox)
  saveTranscriptionPreferences(speechmatics)
  expect(open().current.recordingOptions).toEqual(soniox)
})

test('defaults from Settings come before what was last recorded with', () => {
  saveRecordingPreferences(soniox)
  expect(open(speechmatics).current.recordingOptions).toEqual({ ...speechmatics, engine: 'deepgram' })
})

test('changing and starting that recording leaves the upload choice as it was', () => {
  saveTranscriptionPreferences(speechmatics)
  const form = open()
  act(() => form.current.setRecordingOptions(soniox))
  expect(form.current.recordingOptions).toEqual(soniox)
  expect(form.current.transcriptionOptions).toEqual(speechmatics)

  saveRecordingPreferences(form.current.recordingOptions)
  expect(readTranscriptionPreferences()).toEqual(speechmatics)
  expect(open().current.recordingOptions).toEqual(soniox)
})

test('an engine picked for an upload but never used does not hold back what was recorded with', () => {
  const form = open()
  act(() => form.current.setTranscriptionOptions(speechmatics))
  act(() => form.current.setRecordingOptions(soniox))
  saveRecordingPreferences(form.current.recordingOptions)
  const next = open().current
  expect([next.transcriptionOptions, next.recordingOptions]).toEqual([soniox, soniox])
})

test('what was chosen for the recording stays when the upload\'s engine is changed after it', () => {
  const form = open()
  act(() => form.current.setRecordingOptions(soniox))
  act(() => form.current.setTranscriptionOptions(speechmatics))
  expect(form.current.recordingOptions).toEqual(soniox)
  act(() => form.current.setTranscriptionOptions(DEFAULT_TRANSCRIPTION_OPTIONS))
  expect(form.current.recordingOptions).toEqual(soniox)
})

test('with nothing chosen for the recording, it follows the upload\'s language', () => {
  const form = open()
  act(() => form.current.setTranscriptionOptions(speechmatics))
  act(() => form.current.setTranscriptionOptions({ ...speechmatics, language: 'it' }))
  expect(form.current.recordingOptions).toMatchObject({ engine: 'deepgram', language: 'it' })
})

test('a recording made with the defaults from Settings leaves the last upload\'s choice as it was', () => {
  saveTranscriptionPreferences(speechmatics)
  const form = open(DEFAULT_TRANSCRIPTION_OPTIONS)
  saveRecordingPreferences(form.current.recordingOptions)
  // Remembering turned on again.
  expect(open().current.transcriptionOptions).toEqual(speechmatics)
})
