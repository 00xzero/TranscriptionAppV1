import { expect, test } from 'vitest'
import { DeleteTranscriptRequestError } from '@/lib/transcripts/delete-client'
import { deleteRefusal } from '@/lib/transcripts/deleteErrors'

const answered = (status: number) => new DeleteTranscriptRequestError(status, { error: `Reason ${status}` })

test.each([409, 500, 502])('%s says why, in the route\'s words', (status) => {
  expect(deleteRefusal(answered(status))).toBe(`Reason ${status}`)
})

test.each([
  ['a signed-out request', answered(401)],
  ['a lost connection', new TypeError('Failed to fetch')],
  ['an unreadable answer', new DeleteTranscriptRequestError(502, null)],
  ['a route the database gave no answer', new DeleteTranscriptRequestError(502, { error: 'No answer', unconfirmed: true })],
])('%s is no refusal: it may be deleted', (_what, error) => {
  expect(deleteRefusal(error)).toBeNull()
})
