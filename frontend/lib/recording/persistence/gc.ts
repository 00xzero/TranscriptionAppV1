import { startSessionDeletion } from './deletion'
import { waitForLocalCleanup } from '../cleanupDeadline'
import type { SessionLock } from '../lock/types'
import type { PersistedSessionRead, SessionPersistence } from './types'

export const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000 // 7 days

/**
 * Sweep parsed rows without disturbing another tab's recording or recovery.
 * The signed-in person's own rows (`keepUserId`) never expire: their audio is
 * offered however old it is, and only they decide to discard it.
 */
export async function sweepExpiredSessions(
  persistence: SessionPersistence,
  lock: SessionLock,
  rows: PersistedSessionRead[],
  keepUserId: string,
  now: number = Date.now(),
  canProceed: () => boolean = () => true
): Promise<{ deleted: number; survivors: PersistedSessionRead[] }> {
  let deleted = 0
  const survivors: PersistedSessionRead[] = []
  for (const row of rows) {
    if (!canProceed()) break
    if (persistence.isDeleting?.(row.sessionId)) continue
    if (row.userId === keepUserId || row.createdAt === null || now - row.createdAt < SESSION_MAX_AGE_MS) {
      survivors.push(row)
      continue
    }
    try {
      if (await lock.isHeld(row.sessionId) || !canProceed()) continue
      const claim = await lock.acquire(row.sessionId)
      if (!claim) continue
      try {
        await waitForLocalCleanup(async (signal) => {
          const current = await persistence.getSession(row.sessionId, signal)
          if (!signal.aborted && canProceed() && current &&
            current.sessionId === row.sessionId && current.userId === row.userId &&
            current.createdAt === row.createdAt &&
            current.createdAt !== null &&
            now - current.createdAt >= SESSION_MAX_AGE_MS) {
            await startSessionDeletion(persistence, row.sessionId, canProceed, signal).ready
            if (!signal.aborted) deleted++
          }
        })
      } finally {
        await claim.release()
      }
    } catch {
      // Best effort. A failed sweep can be retried by a later probe.
    }
  }
  return { deleted, survivors }
}
