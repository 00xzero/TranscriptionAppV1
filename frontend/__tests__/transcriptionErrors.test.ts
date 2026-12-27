/** @vitest-environment node */
import { describe, expect, test } from 'vitest'

import { classifyStartError, engineFailureMessage } from '@/core/transcription/errors'
import type { TranscriptionEngine } from '@/contracts/transcription-options'

describe('classifyStartError', () => {
  const classify = (text: string, engine: TranscriptionEngine = 'deepgram', keyTermsSent = true) =>
    classifyStartError(text, { engine, keyTermsSent })
  const general = { type: 'transcription_error', message: 'Failed to start transcription. Please try again.' }

  test("Soniox's context-too-large refusal is a key-term error", () => {
    expect(classify('Soniox API error: 400 - {"error_type":"invalid_request","message":"Context is too long"}', 'soniox')).toEqual({
      type: 'keyterm_error',
      message: 'Too many key terms for Soniox. Please use fewer or shorter terms.',
    })
  })

  test.each([
    ['deepgram', 'Deepgram API error: 400 - Keyterm limit exceeded. The maximum number of tokens across all keyterms is 500.'],
    ['assemblyai', 'AssemblyAI API error: 400 - {"error":"keyterms_prompt has too many words"}'],
    ['soniox', 'Soniox API error: 422 - {"message":"too many key terms"}'],
  ] as const)('%s refusing too many key terms', (engine, text) => {
    expect(classify(text, engine)).toEqual({
      type: 'keyterm_error', message: 'Too many key terms. Please reduce to fewer terms or shorter phrases.',
    })
  })

  test('a refusal of the terms for another reason', () => {
    expect(classify('AssemblyAI API error: 400 - {"error":"keyterms_prompt is not valid"}', 'assemblyai')).toEqual({
      type: 'keyterm_error', message: 'There was an issue with your key terms. Please review and try again.',
    })
    expect(classify('Speechmatics API error: 400 - Job rejected: transcription_config.additional_vocab: each word can be at most 32 characters', 'speechmatics').type)
      .toBe('keyterm_error')
  })

  test.each([
    ['an outage', 'soniox', 'Soniox API error: 503 - upstream 10.0.0.4 unavailable'],
    ['an outage that names the context', 'soniox', 'Soniox API error: 503 - context deadline exceeded'],
    ['a rate limit', 'deepgram', 'Deepgram API error: 429 - keyterm limit exceeded'],
    ['a refused key', 'deepgram', 'Deepgram API error: 401 - token limit exceeded'],
    ['a refusal about something else', 'assemblyai', 'AssemblyAI API error: 400 - {"error":"API token limit reached"}'],
    ['our own error', 'deepgram', 'Failed to generate media URL: token exceeded, keyterm limit'],
    ["another engine's refusal", 'soniox', 'Deepgram API error: 400 - keyterm limit exceeded'],
    ['a context that only Soniox has', 'deepgram', 'Deepgram API error: 400 - context too long'],
  ] as const)('%s says only that the start failed, never the cause', (_case, engine, text) => {
    expect(classify(text, engine)).toEqual(general)
  })

  test('without key terms nothing is blamed on them', () => {
    expect(classify('Deepgram API error: 400 - keyterm limit exceeded', 'deepgram', false)).toEqual(general)
  })
})

describe('engineFailureMessage', () => {
  test.each([
    ['Bad Request: failed to process audio: corrupt or unsupported data'],
    ['Transcoding failed. File type application/octet-stream (data) may be unsupported.'],
    ['Audio could not be decoded'],
    ['error getting audio duration'],
  ])('a file the engine could not read: %s', (reason) => {
    expect(engineFailureMessage('deepgram', reason)).toBe(
      "Deepgram couldn't read the sound in this file. Check that it plays, or convert it to MP3 or M4A and upload it again."
    )
  })

  test('a file without speech', () => {
    expect(engineFailureMessage('assemblyai', 'language_detection cannot be performed on files with no spoken audio.')).toBe(
      'AssemblyAI found no speech in this file, or it is too short.'
    )
  })

  test.each([['internal: worker 7 lost'], [null]])('any other cause is not repeated: %s', (reason) => {
    expect(engineFailureMessage('soniox', reason)).toBe(
      "Soniox couldn't transcribe this file. Try again, or upload it again and choose another engine."
    )
  })
})
