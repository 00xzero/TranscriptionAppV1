import { ZodError } from 'zod'
import { BeingDeletedError } from '@/lib/transcripts/deleteQueue'
import { classifyProjectLinkWriteRejection, errorCode, isUncertainOutcome } from '@/core/db-errors'

const PROJECT_DUPLICATE_MESSAGE = 'A project with that name already exists here.'
export const PROJECT_MISSING_MESSAGE = 'That project no longer exists.'
const PROJECT_DELETING_MESSAGE = 'That project is being deleted.'
const PROJECT_GENERIC_MESSAGE = 'Something went wrong. Please try again.'
const MOVE_DELETING_MESSAGE = 'Nothing was moved: one or more of these are being deleted. Close this and choose again.'
const MOVE_UNCONFIRMED_MESSAGE = 'We couldn’t confirm the move, so it may have gone through. Try again to make sure.'

/**
 * `rowMissing` is what to say when the row being changed is gone, which only
 * the caller can name, such as the project itself.
 */
export function mapProjectWriteError(error: unknown, rowMissing = PROJECT_GENERIC_MESSAGE): string {
  if (classifyProjectLinkWriteRejection(error) === 'gone') return rowMissing
  switch (errorCode(error)) {
    case '23505':
      return PROJECT_DUPLICATE_MESSAGE
    case '23503':
    case 'PJ001':
      return PROJECT_MISSING_MESSAGE
    case 'PJ002':
      return PROJECT_DELETING_MESSAGE
    default:
      return PROJECT_GENERIC_MESSAGE
  }
}

/** A move that was refused, or whose answer never came. */
export function mapMoveError(error: unknown): string {
  if (error instanceof BeingDeletedError) return MOVE_DELETING_MESSAGE
  return error instanceof ZodError || isUncertainOutcome(error) ? MOVE_UNCONFIRMED_MESSAGE : mapProjectWriteError(error)
}
