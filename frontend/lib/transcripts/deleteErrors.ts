import { DeleteTranscriptRequestError } from './delete-client'

/** For a delete whose answer never came: it may have gone through. */
export const DELETE_UNCONFIRMED_MESSAGE = 'We couldn’t confirm that the transcript was deleted. Try again to make sure.'

/** Answers whose text says what happened and whether trying again helps. */
const EXPLAINED = [409, 500, 502]

/**
 * Why the route refused to delete a transcript, in its own words, which are
 * written for a person. Null when there is no telling whether it is deleted:
 * no answer came, or one that isn't about the transcript, such as a gateway's.
 */
export function deleteRefusal(error: unknown): string | null {
  return error instanceof DeleteTranscriptRequestError && EXPLAINED.includes(error.status) ? error.reason : null
}
