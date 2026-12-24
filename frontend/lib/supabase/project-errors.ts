import { classifyProjectLinkWriteRejection, errorCode } from '@/core/db-errors'

const PROJECT_DUPLICATE_MESSAGE = 'A project with that name already exists here.'
export const PROJECT_MISSING_MESSAGE = 'That project no longer exists.'
const PROJECT_DELETING_MESSAGE = 'That project is being deleted.'
const PROJECT_GENERIC_MESSAGE = 'Something went wrong. Please try again.'
export const TRANSCRIPT_MISSING_MESSAGE = 'That transcript no longer exists.'

/**
 * `rowMissing` is what to say when the row being changed is gone, which only
 * the caller can name: the project itself, or the transcript being moved.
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
