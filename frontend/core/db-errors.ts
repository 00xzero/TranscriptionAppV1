// What a failed database call means, read from its error code. What to say
// about it stays with each area (lib/people/errors, lib/supabase/project-errors).

/** The database's code for an error, or null when it carries none. */
export function errorCode(error: unknown): string | null {
  if (!error || typeof error !== 'object' || !('code' in error)) return null
  return typeof error.code === 'string' ? error.code : null
}

/** A guarded write refused because what it expected has changed since (SP002). */
export function isConflict(error: unknown): boolean {
  return errorCode(error) === 'SP002'
}

/** Refuses, as the database would (SP002), a write a local check found built on something changed since. */
export const changedSince = (message: string) => ({ code: 'SP002', message })

/** What the write acted on is gone, e.g. the person was merged away in another tab (SP001). */
export function isGone(error: unknown): boolean {
  return errorCode(error) === 'SP001'
}

export function isNotReady(error: unknown): boolean {
  return errorCode(error) === 'SP004'
}

/**
 * No answer came back from the database (a network failure or a lost
 * response), so the write may or may not have happened. postgrest-js reports
 * a failed fetch with an empty code, and a body it can't read as JSON (a
 * gateway's 502 page) as a plain `{ message }` with no code at all. A
 * database refusal always carries a code. An Error with no code was thrown
 * by the app itself, before or after the request.
 */
export function isUncertainOutcome(error: unknown): boolean {
  if (errorCode(error) === '') return true
  return !!error && typeof error === 'object' && !(error instanceof Error) && !('code' in error) && 'message' in error
}

export type ProjectLinkWriteRejection = 'deleting' | 'gone'

export function classifyProjectLinkWriteRejection(
  error: unknown
): ProjectLinkWriteRejection | null {
  switch (errorCode(error)) {
    case 'PJ002':
      return 'deleting'
    case 'PGRST116':
      return 'gone'
    default:
      return null
  }
}

/** A write that named a project which is gone or being deleted. */
export function isProjectGoneError(error: unknown): boolean {
  return ['23503', 'PJ001', 'PJ002'].includes(errorCode(error) ?? '')
}
