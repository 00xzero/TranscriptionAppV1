/** @jest-environment node */

import { classifyStartError, engineFailureMessage } from '@/core/transcription/errors'

describe('classifyStartError', () => {
  test("Soniox's context-too-large refusal is a key-term error", () => {
    expect(classifyStartError('Soniox API error: 400 - {"error_type":"invalid_request","message":"Context is too long"}')).toEqual({
      type: 'keyterm_error',
      message: 'Too many key terms for Soniox. Please use fewer or shorter terms.',
    })
  })

  test('any other refusal says only that the start failed, never the cause', () => {
    expect(classifyStartError('Soniox API error: 503 - upstream 10.0.0.4 unavailable')).toEqual({
      type: 'transcription_error',
      message: 'Failed to start transcription. Please try again.',
    })
  })

  test("Deepgram's key-term limit is still recognised", () => {
    expect(classifyStartError('keyterm limit exceeded').type).toBe('keyterm_error')
  })
})

describe('engineFailureMessage', () => {
  test.each([
    ['Bad Request: failed to process audio: corrupt or unsupported data'],
    ['Transcoding failed. File type application/octet-stream (data) may be unsupported.'],
    ['Audio could not be decoded'],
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
