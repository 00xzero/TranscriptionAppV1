import { abandonCaptureSubmission } from '@/lib/capture/submission'
/**
 * Transition kernel + shared session primitives.
 *
 * This is the layer the orchestration modules (upload, recovery) and the
 * recorder lifecycle all build on: snapshot selectors, the `dispatch` funnel and
 * its ordered transition-effect table, the generic transition wrappers, the
 * best-effort lock-release helpers, and ordered terminal cleanup. It depends only
 * on the low-level store/runtime/transitions and the presence publisher; it never
 * imports upload, recovery, or the lifecycle module, which keeps the dependency
 * graph acyclic.
 */

import { getOwnerLock, type SessionClaim } from './lock'
import { publishPresence } from './sessionPresence'
import { clearPresenceForSession } from './presence'
import { isRecordingAccountCurrent, isRecordingPageStopped } from './sessionIdentity'
import {
  clearInterruptedSessionRuntime,
  clearTerminalSessionRuntime,
  disposeController,
  getLiveRecorderFromStore,
} from './sessionRuntime'
import {
  clearIntervalIfRunning,
  setSnapshot,
  setTickObserver,
  startIntervalIfNeeded,
  store,
} from './sessionStore'
import {
  TRANSITION_SPECS,
  canTransition,
  isInFlightState,
  isRetryableError,
  type SnapshotTransitionAction,
} from './sessionTransitions'
import { IDLE_SNAPSHOT, type SessionSnapshot } from './sessionTypes'
import { waitForLocalCleanup } from './cleanupDeadline'

// ----------------------------------------------------------------------------
// Selectors
// ----------------------------------------------------------------------------

export function getLiveRecorder(): MediaRecorder | null {
  return getLiveRecorderFromStore(store)
}

export function getElapsedActiveMs(
  snap: SessionSnapshot,
  now: number = Date.now()
): number {
  return Math.max(0, snap.pausedAccumulatedMs + getActiveSegmentMs(snap, now))
}

export function getActiveSegmentMs(
  snap: SessionSnapshot,
  now: number = Date.now()
): number {
  return snap.state === 'recording' && snap.lastResumeAt != null
    ? Math.max(0, now - snap.lastResumeAt)
    : 0
}

// A capture is "in flight" — recording, finishing, uploading, or finished but
// holding a recording that can still be retried. Used both to guard against
// starting a second capture and to warn before navigating away.
export function isRecordingSessionActive(snapshot: SessionSnapshot): boolean {
  return isInFlightState(snapshot.state) || isRetryableError(snapshot)
}

export function hasUnsavedRecording(): boolean {
  return isRecordingSessionActive(store.snapshot)
}

// Auth/context boundary guard (Phase 3): sign-out and account/workspace switches
// are blocked until the user resolves any active, recoverable, or retryable
// recording artifact. Broader than `hasUnsavedRecording` because `recoverable`
// audio is already persisted but must still be saved/transcribed or discarded
// before leaving the user/context it belongs to.
export function hasUnresolvedRecordingArtifact(): boolean {
  return (
    isRecordingSessionActive(store.snapshot) ||
    store.snapshot.state === 'recoverable'
  )
}

// ----------------------------------------------------------------------------
// Lock release + terminal cleanup
// ----------------------------------------------------------------------------

// Release session ownership, swallowing errors. Lock release is always
// best-effort: a failed release must never block a terminal/recovery flow.
export async function releaseSessionLockQuietly(claim: SessionClaim | null): Promise<void> {
  try {
    await claim?.release()
  } catch {
    // ignore — best-effort
  }
}

// Release the global per-browser owner lock, swallowing errors (best-effort).
export async function releaseOwnerLockQuietly(): Promise<void> {
  try {
    await getOwnerLock().release()
  } catch {
    // ignore — best-effort
  }
}

// Terminal cleanup waits for committed prefix removal before releasing ownership.
// A failed first batch also releases ownership, leaving intact audio for recovery.
// Full deletion is detached; old background work must not mutate a new session.
const liveReleases = new WeakMap<SessionClaim, Promise<void>>()

export function releaseLiveOwnership(claim: SessionClaim | null): Promise<void> {
  if (!claim || store.runtime.sessionClaim !== claim) return Promise.resolve()
  const pending = liveReleases.get(claim)
  if (pending) return pending
  const release = (async () => {
    clearPresenceForSession(claim.sessionId)
    await releaseSessionLockQuietly(claim)
    await releaseOwnerLockQuietly()
    if (store.runtime.sessionClaim === claim) store.runtime.sessionClaim = null
  })()
  liveReleases.set(claim, release)
  return release
}

let terminalCleanup: Promise<void> | null = null

export function waitForTerminalCleanup(): Promise<boolean> | undefined {
  const pending = terminalCleanup
  return pending ? waitForLocalCleanup(() => pending) : undefined
}

function finalizeTerminalCleanup(canDelete?: () => boolean): Promise<void> {
  if (terminalCleanup) return terminalCleanup
  const claim = store.runtime.sessionClaim
  terminalCleanup = clearTerminalSessionRuntime(store, clearIntervalIfRunning, canDelete)
    .then(() => releaseLiveOwnership(claim))
    .finally(() => { terminalCleanup = null })
  return terminalCleanup
}

// Persist pause/resume timing from the POST-transition snapshot. `dispatch()`
// folds `pausedAccumulatedMs` and clears/sets `lastResumeAt` inside setSnapshot,
// so reading before it returns would persist stale values.
function persistTimingPatch(): void {
  store.runtime.writeQueue?.enqueueMetadata({
    pausedAccumulatedMs: store.snapshot.pausedAccumulatedMs,
    lastResumeAt: store.snapshot.lastResumeAt,
  })
}

// A hidden tab's timers can run as rarely as once a minute, so only a sleeping
// computer or a frozen page leaves a longer gap than this.
const SLEEP_GAP_MS = 2 * 60_000

/**
 * Leave time the computer spent asleep out of the recording time: no audio is
 * captured then, so it must not use up the engine's duration limit. Runs on
 * every timer tick, chunk and transition; a longer silence between those is
 * sleep. A stalled microphone still ticks, so its time keeps counting.
 */
export function excludeSleep(now: number = Date.now()): void {
  const { state, lastResumeAt } = store.snapshot
  const lastAwakeAt = store.runtime.lastAwakeAt
  store.runtime.lastAwakeAt = now
  if (state !== 'recording' || lastResumeAt === null) return

  const gap = now - Math.max(lastAwakeAt ?? lastResumeAt, lastResumeAt)
  if (gap <= SLEEP_GAP_MS) return
  setSnapshot({ ...store.snapshot, lastResumeAt: lastResumeAt + gap })
  persistTimingPatch()
  publishPresence()
}

setTickObserver('sleep-gap', () => excludeSleep())

// ----------------------------------------------------------------------------
// Transition dispatch funnel
//
// Every state transition runs through `dispatch`: it guards via the pure state
// machine, runs the transition's ordered before-effects, applies the snapshot,
// then its after-effects. The effects live in one ordered table per action, so
// the ordering is structural rather than encoded in call order across sites.
// ----------------------------------------------------------------------------

function buildTransitionSnapshot(
  snap: SessionSnapshot,
  action: SnapshotTransitionAction,
  patch: Partial<SessionSnapshot> = {},
  now: number = Date.now()
): SessionSnapshot {
  const { target, foldsElapsedTime } = TRANSITION_SPECS[action]
  const foldedMs = foldsElapsedTime ? getActiveSegmentMs(snap, now) : 0

  return {
    ...snap,
    ...patch,
    state: target,
    ...(target !== 'recording' ? { lastResumeAt: null } : {}),
    ...(target !== 'uploading' ? { uploadBytes: null } : {}),
    ...(target !== 'recording' && target !== 'paused'
      ? { microphoneMuted: false, captureHealthWarning: null } : {}),
    ...(foldsElapsedTime
      ? { pausedAccumulatedMs: snap.pausedAccumulatedMs + foldedMs }
      : {}),
  }
}

type TransitionEffect = () => void
interface TransitionEffects {
  before?: TransitionEffect[]
  after?: TransitionEffect[]
}

const pauseController: TransitionEffect = () => {
  store.runtime.controller?.pause()
}
const resumeController: TransitionEffect = () => {
  store.runtime.controller?.resume()
}
const resetFlushRequested: TransitionEffect = () => {
  store.runtime.flushRequested = false
}
const rebaselineChunkClock: TransitionEffect = () => {
  store.runtime.lastChunkReceivedAt = Date.now()
}
const beginTerminalCleanup: TransitionEffect = () => {
  void finalizeTerminalCleanup()
}
const beginDiscardCleanup: TransitionEffect = () => {
  if (store.runtime.uploadSubmission) abandonCaptureSubmission(store.runtime.uploadSubmission)
  const userId = store.runtime.userId
  void finalizeTerminalCleanup(userId ? () => isRecordingAccountCurrent(userId) : undefined)
}
const releaseOwnershipIfNonRetryable: TransitionEffect = () => {
  // Non-retryable errors have no recoverable artifact, so drop the public
  // presence and release ownership. Retryable upload errors intentionally keep
  // the last presence snapshot as a recovery breadcrumb (finalizedRecording !=
  // null): if this tab dies while parked on the error, other tabs can map the
  // released owner lock back to the lost session id and run recovery.
  if (store.runtime.finalizedRecording == null) {
    const { sessionClaim, writeQueue } = store.runtime
    void Promise.resolve(writeQueue?.whenSettled()).then(() => releaseLiveOwnership(sessionClaim))
  }
}
const disposeLiveController: TransitionEffect = () => {
  disposeController(store)
}
const beginInterruptedTeardown: TransitionEffect = () => {
  clearInterruptedSessionRuntime(store, clearIntervalIfRunning)
}

// Ordered side effects per transition, split around `setSnapshot`. `satisfies`
// keeps this exhaustive over every SnapshotTransitionAction. `publishPresence` is
// in every after-list (it self-no-ops outside recording-presence states) so
// remote tabs reflect pause/resume/finalize/upload promptly, not only on the next
// heartbeat tick. Phase 4: the 1s interval keeps running through recording →
// paused → finalizing → uploading for the heartbeat; it is stopped only on
// terminal cleanup, error, and interrupted.
const TRANSITION_EFFECTS = {
  pause: {
    before: [pauseController],
    after: [publishPresence, resetFlushRequested, persistTimingPatch],
  },
  resume: {
    before: [resumeController],
    // Rebaseline before publishing so same-browser presence reflects the fresh
    // capture-health baseline established by resume.
    after: [
      startIntervalIfNeeded,
      rebaselineChunkClock,
      publishPresence,
      resetFlushRequested,
      persistTimingPatch,
    ],
  },
  finalize: { after: [publishPresence] },
  // markUploading restarts the interval (no-op when already running) so a retry
  // re-entering from the parked error state republishes the upload heartbeat.
  markUploading: { before: [startIntervalIfNeeded], after: [publishPresence] },
  markSubmitted: { before: [beginTerminalCleanup], after: [publishPresence] },
  discard: { before: [beginDiscardCleanup], after: [publishPresence] },
  markError: {
    before: [
      clearIntervalIfRunning,
      releaseOwnershipIfNonRetryable,
      disposeLiveController,
    ],
    after: [publishPresence],
  },
  markInterrupted: { before: [beginInterruptedTeardown], after: [publishPresence] },
} satisfies Record<SnapshotTransitionAction, TransitionEffects>

export function dispatch(
  action: SnapshotTransitionAction,
  patch?: Partial<SessionSnapshot>
): boolean {
  if (store.runtime.uploadAbortController &&
    (action === 'discard' || action === 'markInterrupted' || action === 'markError' || action === 'markSubmitted')) {
    return false
  }
  if (!canTransition(store.snapshot.state, action)) return false
  excludeSleep()
  const prev = store.snapshot
  const effects: TransitionEffects = TRANSITION_EFFECTS[action]
  effects.before?.forEach((effect) => effect())
  setSnapshot(buildTransitionSnapshot(prev, action, patch))
  effects.after?.forEach((effect) => effect())
  return true
}

// ----------------------------------------------------------------------------
// Generic transition wrappers + shared snapshot mutation
// ----------------------------------------------------------------------------

export function pause(): void {
  dispatch('pause', { captureHealthWarning: null })
}

export function resume(): void {
  // The flush-reset, capture-health rebaseline, and timing-persist effects live
  // in the resume transition's after-list (see TRANSITION_EFFECTS). Re-baselining
  // capture health on resume stops a long pause from registering as a capture
  // stall the instant recording resumes (no chunk has arrived yet).
  dispatch('resume', { lastResumeAt: Date.now(), captureHealthWarning: null })
}

export function finalize(): void {
  dispatch('finalize', { captureHealthWarning: null })
}

export function markUploading(): void {
  dispatch('markUploading')
}

export function setUploadBytes(uploadBytes: SessionSnapshot['uploadBytes']): void {
  if (store.snapshot.state !== 'uploading' && store.snapshot.state !== 'recoverable') return
  setSnapshot({ ...store.snapshot, uploadBytes })
}

export function setSubmissionResult(
  result: SessionSnapshot['submissionResult']
): void {
  setSnapshot({ ...store.snapshot, submissionResult: result })
}

// User-facing generated title, e.g. "Recording — 5 Jul 2026, 02:32". Shared by
// the start path (sessionActions) and the live title editor so both render the
// same fallback format.
export function generateRecordingTitle(now: number = Date.now()): string {
  return `Recording — ${new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(now))}`
}

// Title/key-terms are editable only while capture is live. finalize reads them
// straight off the snapshot, so an edit here is automatically carried into the
// created transcript at Stop & transcribe.
function isMetadataEditable(state: SessionSnapshot['state']): boolean {
  return state === 'recording' || state === 'paused'
}

// Live-edit the recording title. Clearing it (null/blank) restores the generated
// fallback; if that fallback was dropped because the recording started with a
// custom title, regenerate one so the display never degrades to "Untitled
// recording". Republishes presence so same-browser tabs reflect the rename
// promptly (presence carries the title — sessionPresence.ts).
export function updateSessionTitle(title: string | null): void {
  const snap = store.snapshot
  if (!isMetadataEditable(snap.state)) return

  const trimmed = title && title.trim() ? title.trim() : null
  const generatedTitle =
    trimmed == null && snap.generatedTitle == null
      ? generateRecordingTitle(snap.startedAt ?? undefined)
      : snap.generatedTitle

  setSnapshot({ ...snap, title: trimmed, generatedTitle })
  store.runtime.writeQueue?.enqueueMetadata({ title: trimmed, generatedTitle })
  publishPresence()
}

// Live-edit the recording's key terms. Not published to presence — presence
// deliberately never carries key terms (sessionPresence.ts).
export function updateSessionKeyTerms(keyTerms: string[]): void {
  const snap = store.snapshot
  if (!isMetadataEditable(snap.state)) return

  setSnapshot({ ...snap, keyTerms })
  store.runtime.writeQueue?.enqueueMetadata({ keyTerms })
}

export function markSubmitted(): void {
  dispatch('markSubmitted', { recoverable: null })
}

export function discard(salvageMessage?: string): boolean {
  if (isRecordingPageStopped() ||
    (store.runtime.userId && !isRecordingAccountCurrent(store.runtime.userId))) return false
  return dispatch('discard', { salvageMessage: salvageMessage ?? null })
}

/** A stopped page can release durable audio for the original account to recover. */
export function releaseFrozenLiveRecording(): void {
  const { sessionClaim, writeQueue } = store.runtime
  if (store.snapshot.state !== 'error' || !sessionClaim) return
  void Promise.resolve(writeQueue?.whenSettled()).then(() => releaseLiveOwnership(sessionClaim))
}

export function markError(message: string): void {
  dispatch('markError', { errorMessage: message })
}

export function resetRecordingSession(): void {
  if (store.runtime.uploadAbortController || isRecordingPageStopped() || store.snapshot.state === 'recoverable' ||
    (store.runtime.userId && !isRecordingAccountCurrent(store.runtime.userId))) return
  beginDiscardCleanup()
  setSnapshot({ ...IDLE_SNAPSHOT })
}
