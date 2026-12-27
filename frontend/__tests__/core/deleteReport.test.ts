import { expect, test } from 'vitest'
import { deleteReport } from '@/core/transcripts/delete'

test.each([
  [['Kickoff'], 0, 'Deleted “Kickoff”'],
  [['Kickoff', 'Review'], 0, 'Deleted 2 transcripts'],
  [['Kickoff'], 3, 'Stopped. Deleted 1, kept 3.'],
  [[], 2, 'Stopped. Kept 2.'],
  // All of it went wrong, which the notices say.
  [[], 0, null],
])('deleting %j and keeping %i says %j', (titles, kept, said) => {
  expect(deleteReport({ deleted: titles.map((title) => ({ title })), kept })).toBe(said)
})
