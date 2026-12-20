import { startSessionDeletion } from './persistence/deletion'
import type { CaptureUploadOutcome } from '@/contracts/capture'
import type { SessionPersistence, SessionWriteQueue } from './persistence'
import { startLocalCleanup } from './cleanupDeadline'

// If local storage cannot confirm either write, keep the row out of submission
// for the rest of this page.
// After reload it can safely reconcile through its original upload intent.
const confirmedInPage = new Map<string, string>()

export function hasConfirmedHandoffInPage(sessionId: string, userId: string): boolean {
  return confirmedInPage.get(sessionId) === userId
}

export function cleanUpConfirmedHandoff(
  persistence: SessionPersistence,
  sessionId: string,
  userId: string,
  outcome: CaptureUploadOutcome,
  queue?: SessionWriteQueue | null
) {
  confirmedInPage.set(sessionId, userId)
  return startLocalCleanup(async (signal) => {
    await queue?.seal(signal)
    if (signal.aborted) return
    try {
      await persistence.patchSession(sessionId, { cleanupOnly: outcome, phase: 'cleanup' }, signal)
      confirmedInPage.delete(sessionId)
    } catch {
      // Deletion can still succeed even if writing the marker failed.
    }
    if (signal.aborted) return
    try {
      await startSessionDeletion(persistence, sessionId, undefined, signal).ready
      confirmedInPage.delete(sessionId)
    } catch {
      // A later probe can retry cleanup under a new claim.
    }
  })
}
