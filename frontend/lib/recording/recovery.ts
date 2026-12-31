import { startSessionDeletion } from './persistence/deletion'
/**
 * Recovery probe.
 *
 * Scans IndexedDB for an orphaned recording session belonging to the current
 * user and returns the newest one it can *claim* and recover. The chunk stream
 * is authoritative: a candidate is recoverable only if it passes structural
 * validation, meets the estimated bytes floor, is not owned by a live
 * tab, and can be claimed via the session lock (so two tabs can't both recover
 * the same session). The person's own audio is offered however old it is.
 * Below-floor / structurally-invalid orphans are silently
 * deleted; sessions owned/claimed elsewhere are left alone.
 */

import {
  meetsRecoveryFloor,
  sweepExpiredSessions,
  validateChunkStream,
  type PersistedSessionRead,
  type SessionPersistence,
} from './persistence'
import type { SessionClaim, SessionLock } from './lock'
import { getPresence, type RecordingPresence } from './presence'
import type { RecoverableInfo } from './sessionTypes'
import { hasConfirmedHandoffInPage } from './confirmedHandoff'
import { DEFAULT_TRANSCRIPTION_OPTIONS } from '@/contracts/transcription-options'
import { isKnownRecordingCodec } from './recordingIntent'
import { waitForLocalCleanup } from './cleanupDeadline'
import { calendarDay } from '@/core/transcripts/meeting-date'

/** For a session saved before its day was kept: the day by this device's calendar now. */
const dayOf = (time: number | null) => time === null ? null : calendarDay(time)

export interface RecoveryProbeResult {
  info: RecoverableInfo
  claim: SessionClaim
}

/** Resolve a MIME usable for assembling the recovered File, or null. */
function codecMimeFor(row: PersistedSessionRead): string | null {
  if (row.codecMime) return row.codecMime
  if (row.codecExtension === 'webm') return 'audio/webm'
  if (row.codecExtension === 'mp4') return 'audio/mp4'
  return null
}

/**
 * How much captured-but-unpersisted audio (ms) at the tail is enough to warn the
 * user that a recovered recording may be missing its end.
 */
export const TRUNCATION_THRESHOLD_MS = 30_000

/**
 * Decide whether a recovered session likely lost a meaningful tail.
 *
 * Preferred signal: the presence snapshot (localStorage, independent of the IDB
 * write queue) records `lastChunkReceivedAt` for the last chunk the live recorder
 * *received*, which keeps advancing past a persistence downgrade. The persisted
 * row's `lastChunkReceivedAt` freezes at the last *durable* chunk, so a
 * difference means chunks were dropped (unlike `heartbeatAt`, which advances on
 * wall-clock through pauses/uploads). A pause between dropped chunks counts too.
 *
 * Fallback when no matching snapshot survived (private mode, a soft interruption
 * cleared it, or a newer session overwrote it): the durability downgrade flag is the
 * only remaining hint that persistence stopped before the recording ended.
 */
export function assessTruncation(
  row: PersistedSessionRead,
  presence: RecordingPresence | null,
  thresholdMs: number = TRUNCATION_THRESHOLD_MS
): boolean {
  // An interrupted upload has a complete capture; only a capturing-phase orphan can
  // be tail-truncated.
  if (row.phase !== 'capturing') return false

  if (
    presence?.sessionId === row.sessionId &&
    presence.lastChunkReceivedAt != null &&
    row.lastChunkReceivedAt != null
  ) {
    return presence.lastChunkReceivedAt - row.lastChunkReceivedAt > thresholdMs
  }

  return row.armed === false
}

// Null means invalid. Read failures are handled by the probe and leave the row alone.
async function inspectAudio(
  persistence: SessionPersistence,
  row: PersistedSessionRead
): Promise<{ mime: string | null; bytes: number } | null> {
  const seqs = await persistence.listChunkSeqs(row.sessionId)
  const mime = codecMimeFor(row)
  if (!validateChunkStream(seqs).valid) return null
  // The queue can lag its advisory counter. Only scan Blob values when the
  // saved total cannot establish the minimum; actions validate actual bytes.
  if (Number.isFinite(row.bytesSoFar) && meetsRecoveryFloor(row.bytesSoFar)) {
    return { mime, bytes: row.bytesSoFar }
  }
  const { count, totalBytes } = await persistence.chunkStats(row.sessionId)
  return count === seqs.length && meetsRecoveryFloor(totalBytes)
    ? { mime, bytes: totalBytes }
    : null
}

export async function probeRecoverableSessions(
  persistence: SessionPersistence,
  lock: SessionLock,
  userId: string,
  now: number = Date.now(),
  excludeSessionId: string | null = null,
  readPresence: () => RecordingPresence | null = () => getPresence().read(),
  canProceed: () => boolean = () => true
): Promise<RecoveryProbeResult | null> {
  let rows: PersistedSessionRead[]
  try {
    const listed = await persistence.listSessions()
    rows = (await sweepExpiredSessions(persistence, lock, listed, userId, now, canProceed)).survivors
  } catch {
    return null
  }

  const candidates = rows
    .filter((row) => row.userId === userId && row.sessionId !== excludeSessionId &&
      !persistence.isDeleting?.(row.sessionId))
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
  const valid: string[] = []
  const isEligible = (row: PersistedSessionRead | null): row is PersistedSessionRead =>
    row !== null && row.userId === userId
  const cleanupOnly = (row: PersistedSessionRead) =>
    row.phase === 'cleanup' || Boolean(row.cleanupOnly && row.cleanupOnly !== 'unrecognised') ||
    hasConfirmedHandoffInPage(row.sessionId, userId)

  // Give cleanup a bounded attempt before taking the modal claim. The adapter
  // can hold only one claim, and a busy or stalled row can be retried later.
  for (const row of candidates) {
    if (!canProceed()) return null
    if (persistence.isDeleting?.(row.sessionId)) continue
    try {
      if (await lock.isHeld(row.sessionId) || !canProceed()) continue
      if (!cleanupOnly(row) && await inspectAudio(persistence, row)) {
        valid.push(row.sessionId)
        continue
      }
      if (!canProceed()) return null
      const claim = await lock.acquire(row.sessionId)
      if (!claim) continue
      try {
        await waitForLocalCleanup(async (signal) => {
          const current = await persistence.getSession(row.sessionId)
          if (signal.aborted || !canProceed() || !isEligible(current)) return
          if (!cleanupOnly(current) && await inspectAudio(persistence, current)) return
          if (signal.aborted || !canProceed()) return
          await startSessionDeletion(persistence, row.sessionId, canProceed, signal).ready
        })
      } finally {
        await claim.release()
      }
    } catch {
      // Failed reads and unavailable rows can be retried by a later probe.
    }
  }

  let presence: RecordingPresence | null = null
  try {
    presence = readPresence()
  } catch {
    // Truncation assessment falls back to persisted metadata.
  }

  for (const [index, sessionId] of valid.entries()) {
    if (!canProceed()) return null
    if (persistence.isDeleting?.(sessionId)) continue
    let claim: SessionClaim | null = null
    let keepClaim = false
    try {
      claim = await lock.acquire(sessionId)
      if (!claim || !canProceed()) continue
      const row = await persistence.getSession(sessionId)
      if (!isEligible(row) || cleanupOnly(row) || !canProceed()) continue
      const audio = await inspectAudio(persistence, row)
      if (!audio || !canProceed()) continue
      keepClaim = true
      return {
        claim,
        info: {
          sessionId,
          uploadIntentId: row.uploadIntentId,
          projectId: row.projectId,
          title: row.title,
          generatedTitle: row.generatedTitle,
          keyTerms: row.keyTerms,
          transcriptionOptions: row.transcriptionOptions ?? DEFAULT_TRANSCRIPTION_OPTIONS,
          exportOnly: row.transcriptionOptions === null || !isKnownRecordingCodec(audio.mime) ||
            row.cleanupOnly === 'unrecognised',
          codecMime: audio.mime,
          codecExtension: row.codecExtension,
          bytesSoFar: audio.bytes,
          createdAt: row.createdAt ?? now,
          startedOn: row.startedOn ?? dayOf(row.startedAt ?? row.createdAt),
          remainingCount: valid.length - index - 1,
          mayBeTruncated: assessTruncation(row, presence),
        },
      }
    } catch {
      // Continue to other rows.
    } finally {
      if (claim && !keepClaim) await claim.release().catch(() => {})
    }
  }
  return null
}
