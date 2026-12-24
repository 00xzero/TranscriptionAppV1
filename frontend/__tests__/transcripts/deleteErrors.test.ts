import { expect, test } from 'vitest'
import { DeleteTranscriptRequestError } from '@/lib/transcripts/delete-client'
import { DELETE_TRANSCRIPT_ERROR_MESSAGE, deleteTranscriptErrorMessage } from '@/lib/transcripts/deleteErrors'

const answered = (status: number) => new DeleteTranscriptRequestError(status, { error: `Reason ${status}` })

test.each([409, 500, 502])('%s says why, in the route\'s words', (status) => {
  expect(deleteTranscriptErrorMessage(answered(status))).toBe(`Reason ${status}`)
})

test.each([
  ['a refused request', answered(400)],
  ['a signed-out request', answered(401)],
  ['a lost connection', new TypeError('Failed to fetch')],
  ['an unreadable answer', new DeleteTranscriptRequestError(502, null)],
])('%s keeps the plain line', (_what, error) => {
  expect(deleteTranscriptErrorMessage(error)).toBe(DELETE_TRANSCRIPT_ERROR_MESSAGE)
})
