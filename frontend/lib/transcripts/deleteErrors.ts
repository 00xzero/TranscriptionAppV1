import { DeleteTranscriptRequestError } from './delete-client'

export const DELETE_TRANSCRIPT_ERROR_MESSAGE = 'Failed to delete transcript. Please try again.'

/** Answers whose text says what happened and whether trying again helps. */
const EXPLAINED = [409, 500, 502]

/**
 * What the delete dialog says about a failed delete: the route's own reason
 * where it is written for a person, else one line for them all.
 */
export function deleteTranscriptErrorMessage(error: unknown): string {
  if (error instanceof DeleteTranscriptRequestError && error.reason && EXPLAINED.includes(error.status)) {
    return error.reason
  }
  return DELETE_TRANSCRIPT_ERROR_MESSAGE
}
