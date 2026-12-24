// What the capture dialog says about a file before anything is uploaded.
import { describe, expect, test } from 'vitest'
import { MAX_FILE_SIZE_BYTES, validateFile } from '@/lib/capture/upload'

function file(name: string, type: string, size = 1000): File {
  const made = new File(['x'], name, { type })
  Object.defineProperty(made, 'size', { value: size })
  return made
}

describe('validateFile', () => {
  test.each([
    ['a sound file', file('call.mp3', 'audio/mpeg')],
    ['a video', file('call.mp4', 'video/mp4')],
    ['a file the browser has no type for', file('CALL.M4A', '')],
    ['a file of exactly the largest size', file('call.mp3', 'audio/mpeg', MAX_FILE_SIZE_BYTES)],
  ])('accepts %s', (_what, chosen) => {
    expect(validateFile(chosen)).toBeNull()
  })

  test.each([
    ['an empty file', file('call.wav', 'audio/wav', 0), /empty/],
    ['a file over the largest size', file('call.mp3', 'audio/mpeg', MAX_FILE_SIZE_BYTES + 1), /too large/],
    ['a file that is not sound or video', file('notes.txt', 'text/plain'), /Unsupported file type/],
  ])('refuses %s and says why', (_what, chosen, reason) => {
    expect(validateFile(chosen)).toMatch(reason)
  })
})
