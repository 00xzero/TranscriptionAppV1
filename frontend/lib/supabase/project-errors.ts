import { errorCode } from '@/core/db-errors'

const PROJECT_DUPLICATE_MESSAGE = 'A project with that name already exists here.'
const PROJECT_MISSING_MESSAGE = 'That project no longer exists.'
const PROJECT_DELETING_MESSAGE = 'That project is being deleted.'
const PROJECT_GENERIC_MESSAGE = 'Something went wrong. Please try again.'

export function mapProjectWriteError(error: unknown): string {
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
