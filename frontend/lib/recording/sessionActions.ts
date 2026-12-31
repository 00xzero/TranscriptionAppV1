import {
  createRecorderController,
  type RecorderController,
} from './recorderController'
import {
  abortUpload,
  clearFinalizedRecording,
  clearFailedStartRuntime,
  createRuntime,
  disposeController,
} from './sessionRuntime'
import {
  clearIntervalIfRunning,
  notify,
  setSnapshot,
  setTickObserver,
  startIntervalIfNeeded,
  store,
} from './sessionStore'
import {
  IDLE_SNAPSHOT,
  type AttachAndStartParams,
  type SessionSnapshot,
} from './sessionTypes'
import { shouldIgnoreRecorderFailure } from './sessionTransitions'
import {
  getPersistence,
  requestPersistentStorage,
  SessionWriteQueue,
  __setPersistenceForTesting,
} from './persistence'
import {
  getSessionLock,
  getOwnerLock,
  __setSessionLockForTesting,
  __setOwnerLockForTesting,
} from './lock'
import {
  __setPresenceForTesting,
  __setOwnerClientIdForTesting,
} from './presence'
import {
  clearPresenceQuietly,
  publishPresence,
  __resetPresenceThrottle,
} from './sessionPresence'
import {
  discard,
  excludeSleep,
  finalize,
  generateRecordingTitle,
  getElapsedActiveMs,
  hasUnsavedRecording,
  isRecordingSessionActive,
  markError,
  releaseOwnerLockQuietly,
  resume as resumeSession,
  waitForTerminalCleanup,
} from './sessionCore'
import { submitFinalizedRecording } from './sessionUpload'
import { recordingMediaFilename } from './recordingIntent'
import {
  markInterrupted,
  runRecoveryProbe,
} from './sessionRecovery'
import { getIdentity, isRecordingAccountCurrent, __resetIdentityForTesting } from './sessionIdentity'
import { DURATION_STOP_HEADROOM_MS, DURATION_WARNING_MS } from './durationBudget'
import { waitForLocalCleanup } from './cleanupDeadline'
import { meetsEmptyFloor, shouldAutoStop } from './sizeBudget'
import { randomId } from '@/lib/ids'
import { calendarDay } from '@/core/transcripts/meeting-date'
import { resolveTranscriptionOptions } from '@/contracts/transcription-options'
import { ENGINE_CAPABILITIES, engineChoice, recordingRefusal } from '@/core/transcription/engines/capabilities'

export class RecordingAlreadyActiveError extends Error {
  readonly code = 'recording_already_active' as const
  constructor() {
    super('A recording is already in progress. Return to it before starting another.')
    this.name = 'RecordingAlreadyActiveError'
  }
}

/**
 * A recording is already live in ANOTHER same-browser tab (the global owner lock
 * is held elsewhere). Distinct from `RecordingAlreadyActiveError`, which is about
 * this tab's own live/unresolved session, so the UI can say "another tab".
 */
export class RemoteRecordingActiveError extends Error {
  readonly code = 'remote_recording_active' as const
  constructor() {
    super('A recording is already in progress in another tab. Return to that tab to continue.')
    this.name = 'RemoteRecordingActiveError'
  }
}

export class RecoveryPendingError extends Error {
  readonly code = 'recovery_pending' as const
  constructor() {
    super('Resolve the recovered recording before starting a new one.')
    this.name = 'RecoveryPendingError'
  }
}

export class RecordingIdentityRequiredError extends Error {
  readonly code = 'recording_identity_required' as const
  constructor() {
    super('Sign in before starting a recording.')
    this.name = 'RecordingIdentityRequiredError'
  }
}

let attaching = false

export async function attachAndStart(params: AttachAndStartParams): Promise<void> {
  if (attaching) throw new RecordingAlreadyActiveError()
  attaching = true
  try {
    await startRecording(params)
  } finally {
    attaching = false
  }
}

async function startRecording(params: AttachAndStartParams): Promise<void> {
  // The capture dialog never offers one of these. Refused before anything is
  // recorded, since the database wouldn't take the recording afterwards.
  const transcriptionOptions = resolveTranscriptionOptions(params.transcriptionOptions)
  const refusal = recordingRefusal(transcriptionOptions)
  if (refusal) throw new Error(refusal)

  const { userId } = getIdentity()
  const cleanup = waitForTerminalCleanup()
  if (cleanup && !(await cleanup)) {
    throw new Error('The previous recording is still being cleaned up. Try again in a moment.')
  }

  // A pending recovery must be saved/discarded before a new recording can start.
  if (store.snapshot.state === 'recoverable') {
    throw new RecoveryPendingError()
  }

  // Only one live session is supported. Refuse explicitly so callers can stop
  // the orphaned stream and surface a clear message — silently returning would
  // leak the newly acquired stream and pretend a new recording started.
  if (
    (store.runtime.controller && store.runtime.controller.isAttached()) ||
    store.runtime.sessionClaim ||
    hasUnsavedRecording()
  ) {
    throw new RecordingAlreadyActiveError()
  }

  if (!userId || !isRecordingAccountCurrent(userId)) {
    throw new RecordingIdentityRequiredError()
  }

  // The provider runs this at app startup, but attach is the final backstop:
  // before writing a new session, surface any pending orphan for this user.
  const probeSettled = await waitForLocalCleanup(async () => {
    if (await runRecoveryProbe()) throw new RecoveryPendingError()
  })
  if (!isRecordingAccountCurrent(userId)) throw new RecordingIdentityRequiredError()
  if (!probeSettled) {
    throw new Error('Recording recovery is taking longer than expected. Try again in a moment.')
  }

  clearFinalizedRecording(store)

  const persistence = getPersistence()
  const lock = getSessionLock()
  const ownerLock = getOwnerLock()
  const sessionId = randomId('sess-')
  // Distinct from sessionId: the user-scoped upload idempotency key. Generated at
  // start so a session that crashes before stop still carries its dedup key.
  const uploadIntentId = randomId('sess-')
  const durationLimit = ENGINE_CAPABILITIES[transcriptionOptions.engine].maxDurationSeconds

  // Phase 4: take the global per-browser owner lock first. If another same-browser
  // tab already owns a live recording, this fails fast and we never touch the
  // recorder — the caller still owns the stream and releases it.
  const ownerAcquired = await ownerLock.acquire()
  if (!ownerAcquired) {
    throw new RemoteRecordingActiveError()
  }
  if (!isRecordingAccountCurrent(userId)) {
    await releaseOwnerLockQuietly()
    throw new RecordingIdentityRequiredError()
  }

  // Take ownership of this session before constructing the recorder, so another
  // tab cannot claim it as a recoverable orphan while it is live. On failure the
  // caller still owns the stream (it releases it); we only own the lock here.
  const claim = await lock.acquire(sessionId)
  if (!claim) {
    await releaseOwnerLockQuietly()
    throw new RecordingAlreadyActiveError()
  }
  store.runtime.sessionClaim = claim

  try {
    if (!isRecordingAccountCurrent(userId)) throw new RecordingIdentityRequiredError()
    let controller: RecorderController | null = null
    const current = () => controller !== null && store.runtime.controller === controller &&
      store.runtime.sessionId === sessionId && store.runtime.sessionClaim === claim
    const setMuted = (microphoneMuted: boolean) => {
      if (!current() || (store.snapshot.state !== 'recording' && store.snapshot.state !== 'paused')) return
      if (store.snapshot.microphoneMuted !== microphoneMuted) setSnapshot({ ...store.snapshot, microphoneMuted })
    }
    controller = createRecorderController(params.stream, params.codec.mime, {
      onChunk: (blob) => { if (current()) recordChunk(blob) },
      onError: (reason) => { if (current()) handleRecorderFailure(reason) },
      onTrackEnded: () => { if (current()) handleRecorderFailure('Microphone disconnected.') },
      onTrackMutedSustained: () => setMuted(true),
      onTrackUnmuted: () => setMuted(false),
    })

    store.runtime.controller = controller
    store.runtime.chunks = []
    store.runtime.bytesSoFar = 0
    store.runtime.acceptingChunks = true
    store.runtime.stopInProgress = false
    store.runtime.deviceId = params.deviceId
    store.runtime.codecMime = params.codec.mime
    store.runtime.maxBytes = params.maxBytes
    store.runtime.maxActiveMs = durationLimit === null ? null : durationLimit * 1000

    // Initialize durable persistence identity BEFORE start(): `acceptingChunks` is
    // already true, so the chunk path is live and a (theoretical) synchronous chunk
    // must find an initialized queue. The session row is only enqueued after start
    // succeeds, so a start failure leaves no orphan row.
    store.runtime.sessionId = sessionId
    store.runtime.userId = userId
    store.runtime.uploadIntentId = uploadIntentId
    store.runtime.nextChunkSeq = 0
    store.runtime.lastChunkReceivedAt = null
    store.runtime.flushRequested = false
    store.runtime.writeQueue = new SessionWriteQueue(
      persistence,
      sessionId,
      handleDurabilityDowngrade
    )

    controller.start(1000)
  } catch (err) {
    // Recorder construction/startup are the last synchronous failure points. If
    // either throws, leave the singleton as idle as it was before this attempt
    // and release the lock we just took.
    clearFailedStartRuntime(store)
    await claim.release().catch(() => {})
    await releaseOwnerLockQuietly()
    store.runtime.sessionClaim = null
    throw err
  }

  const now = Date.now()
  const startedOn = calendarDay(now)
  const generatedTitle =
    params.title && params.title.trim() ? null : generateRecordingTitle(now)
  setSnapshot({
    ...IDLE_SNAPSHOT,
    state: 'recording',
    projectId: params.projectId,
    title: params.title,
    generatedTitle,
    startedAt: now,
    startedOn,
    lastResumeAt: now,
    pausedAccumulatedMs: 0,
    keyTerms: params.keyTerms,
    transcriptionOptions,
    codecExtension: params.codec.extension,
    bytesSoFar: 0,
    // Unavailable-from-start detection: a no-op adapter never persists, so the
    // session is unarmed for its whole life and the warning shows immediately.
    durable: persistence.durable,
  })

  // Persist the session row first (queue invariant: putSession is op #0), then
  // best-effort durable-storage request. The recovery probe swept expired rows.
  store.runtime.writeQueue.enqueueSession({
    sessionId,
    userId,
    uploadIntentId,
    projectId: params.projectId,
    title: params.title,
    generatedTitle,
    keyTerms: params.keyTerms,
    transcriptionOptions,
    codecMime: params.codec.mime,
    codecExtension: params.codec.extension,
    deviceId: params.deviceId,
    createdAt: now,
    startedAt: now,
    startedOn,
    lastResumeAt: now,
    pausedAccumulatedMs: 0,
    bytesSoFar: 0,
    lastChunkSeq: null,
    lastChunkReceivedAt: null,
    phase: 'capturing',
    armed: true,
    failureReason: null,
  })
  void requestPersistentStorage()

  startIntervalIfNeeded()
  // Announce ownership to same-browser tabs immediately so they reflect the live
  // recording without waiting for the first heartbeat tick.
  publishPresence()
}

// Single-flight, drain-aware Stop for the manual control and both budgets.
export async function stopAndFinalize(): Promise<void> {
  if (store.runtime.stopInProgress) return
  store.runtime.stopInProgress = true

  const controller = store.runtime.controller
  finalize()
  if (!controller) {
    markInterrupted('Recording session was lost before it could be saved.')
    store.runtime.stopInProgress = false
    return
  }

  try {
    // stop() delivers the final chunk. A preceding requestData() can discard
    // the unsliced tail on WebKit; the controller already waits for the drain.
    await controller.stop()
  } catch {
    // controller errors will route through onError → handleRecorderFailure
  }

  if (
    store.snapshot.state !== 'finalizing' ||
    store.runtime.controller !== controller
  ) {
    store.runtime.stopInProgress = false
    return
  }

  if (typeof window === 'undefined') {
    store.runtime.stopInProgress = false
    return
  }

  if (!meetsEmptyFloor(getElapsedActiveMs(store.snapshot), store.runtime.bytesSoFar)) {
    if (discard('Recording discarded before enough audio was captured.')) return
    if (store.runtime.bytesSoFar === 0) {
      markError('No audio was captured.')
      return
    }
  }

  const normalizedMime = (store.runtime.codecMime ?? 'audio/webm').split(';')[0]
  const expectedBytes = store.runtime.bytesSoFar
  const blob = new Blob(store.runtime.chunks, { type: normalizedMime })
  const filename = recordingMediaFilename(
    store.runtime.uploadIntentId,
    store.snapshot.codecExtension
  )
  const file = new File([blob], filename, { type: normalizedMime })
  const persistedTitle =
    store.snapshot.title ??
    store.snapshot.generatedTitle ??
    `Recording — ${new Date().toISOString()}`

  const recording = store.runtime.finalizedRecording = {
    // Capture before resetting the live counter; the Blob may already be short.
    expectedBytes,
    file,
    title: persistedTitle,
    keyTerms: store.snapshot.keyTerms,
    transcriptionOptions: store.snapshot.transcriptionOptions,
    projectId: store.snapshot.projectId,
    startedOn: store.snapshot.startedOn,
  }
  store.runtime.chunks = []
  store.runtime.bytesSoFar = 0
  store.runtime.acceptingChunks = false

  try {
    await submitFinalizedRecording()
  } finally {
    if (store.runtime.finalizedRecording === recording) store.runtime.stopInProgress = false
  }
}

export function resume(): void {
  if (store.snapshot.state !== 'paused') return
  if (!checkRecordingLimits(Date.now())) resumeSession()
}

/** Return true when a budget stops capture, so a paused recorder stays paused. */
function checkRecordingLimits(now: number): boolean {
  const snapshot = store.snapshot
  const { stopInProgress, maxActiveMs, bytesSoFar, maxBytes } = store.runtime
  if (
    stopInProgress ||
    (snapshot.state !== 'recording' && snapshot.state !== 'paused')
  ) return false

  const activeMs = getElapsedActiveMs(snapshot, now)
  const stopAtMs = maxActiveMs === null
    ? Infinity
    : Math.max(0, maxActiveMs - DURATION_STOP_HEADROOM_MS)
  const reason = shouldAutoStop(bytesSoFar, maxBytes) ? 'size'
    : activeMs >= stopAtMs ? 'duration'
    : null

  if (reason) {
    setSnapshot({ ...snapshot, autoStopReason: reason, durationWarning: false })
    void stopAndFinalize()
    return true
  }

  if (!snapshot.durationWarning && activeMs >= stopAtMs - DURATION_WARNING_MS) {
    setSnapshot({ ...snapshot, durationWarning: true })
  }
  return false
}

export function recordChunk(blob: Blob): void {
  if (!store.runtime.acceptingChunks) return
  if (blob.size <= 0) return
  store.runtime.chunks.push(blob)
  store.runtime.bytesSoFar += blob.size

  // Capture-health: a chunk arrived, so audio is flowing. Refresh the freshness
  // baseline, clear any pending flush request, and drop a stale-capture warning.
  const now = Date.now()
  excludeSleep(now)
  store.runtime.lastChunkReceivedAt = now
  store.runtime.flushRequested = false

  // Mirror the chunk + advisory counters to durable storage (write-behind, never
  // awaited). The first persisted chunk is seq=0 — the required init chunk.
  const queue = store.runtime.writeQueue
  if (queue) {
    const seq = store.runtime.nextChunkSeq++
    queue.enqueueChunk(seq, blob)
    queue.enqueueMetadata({
      bytesSoFar: store.runtime.bytesSoFar,
      lastChunkSeq: seq,
      lastChunkReceivedAt: now,
    })
  }

  setSnapshot({
    ...store.snapshot,
    bytesSoFar: store.runtime.bytesSoFar,
    captureHealthWarning: null,
  })

  // MediaRecorder delivery drives the guard even if background timers lag.
  checkRecordingLimits(now)
}

export function handleRecorderFailure(reason: string): void {
  if (shouldIgnoreRecorderFailure(store.snapshot.state)) return

  const { userId, bytesSoFar } = store.runtime
  const enoughAudio = meetsEmptyFloor(getElapsedActiveMs(store.snapshot), bytesSoFar)
  if (!enoughAudio && discard(`${reason} Recording discarded before enough audio was captured.`)) return

  setSalvageMessage(enoughAudio && isRecordingAccountCurrent(userId)
    ? `${reason} Submitting what was recorded.`
    : reason)
  void stopAndFinalize()
}

/**
 * Flip the live session to unarmed when the write-behind queue downgrades. Scoped
 * to active states so a late write failure from a torn-down queue cannot leak into
 * a fresh idle/terminal snapshot. The next `attachAndStart` re-initializes
 * `durable` from the adapter capability.
 */
function handleDurabilityDowngrade(
  sessionId: string,
  _reason: string | null
): void {
  if (store.runtime.sessionId !== sessionId) return
  if (!isRecordingSessionActive(store.snapshot)) return
  if (!store.snapshot.durable) return
  setSnapshot({ ...store.snapshot, durable: false })
}

const CAPTURE_STALE_MS = 4_000
const CAPTURE_HEALTH_WARNING =
  'We have not received new audio recently. The recording may have stopped capturing.'

function hasLiveAudioTrack(recorder: MediaRecorder): boolean {
  return recorder.stream.getAudioTracks().some((t) => t.readyState === 'live')
}

/**
 * Capture-health watchdog (Phase 3). Driven by the 1s recording interval. While
 * `recording`, if no chunk has arrived within `CAPTURE_STALE_MS`:
 *   1. confirmed loss (recorder inactive / no live track) → existing salvage path;
 *   2. first stale tick → request a manual flush, wait one tick (no warning yet);
 *   3. still stale after the flush → surface a passive warning.
 * Owner-tab only; non-owner presence tabs never run this (Phase 4).
 */
export function checkCaptureHealth(now: number = Date.now()): void {
  if (store.snapshot.state !== 'recording') return
  const controller = store.runtime.controller
  if (!controller) return

  // The last chunk or the last resume, whichever is later. Resuming never counts
  // as a chunk: recovery would take the pause for audio that was not saved.
  const resumedAt = store.snapshot.lastResumeAt ?? store.snapshot.startedAt
  if (resumedAt == null) return
  const baseline = Math.max(store.runtime.lastChunkReceivedAt ?? 0, resumedAt)
  if (now - baseline < CAPTURE_STALE_MS) return

  // Confirmed audio loss takes priority over a soft warning.
  const recorder = controller.getRecorder()
  if (recorder.state === 'inactive' || !hasLiveAudioTrack(recorder)) {
    handleRecorderFailure('Recording stopped unexpectedly.')
    return
  }

  if (!store.runtime.flushRequested) {
    // First stale tick: ask for a manual flush and give it a tick to land.
    store.runtime.flushRequested = true
    try {
      controller.requestData()
    } catch {
      // Best-effort flush; some browsers throw while a recorder is transitioning.
    }
    return
  }

  // Still stale after the flush request — surface the passive warning (idempotent).
  if (store.snapshot.captureHealthWarning == null) {
    setSnapshot({ ...store.snapshot, captureHealthWarning: CAPTURE_HEALTH_WARNING })
  }
}

// Drive the capture-health watchdog from the 1s recording interval tick. Keyed
// registration keeps dev HMR idempotent when this module re-evaluates while the
// sessionStore module survives. (The presence-heartbeat tick is registered in
// sessionPresence.)
setTickObserver('capture-health', () => checkCaptureHealth())

// A muted or stalled microphone delivers no chunks, so the timer checks the
// limits too. A paused recording is checked when it resumes.
setTickObserver('recording-limits', () => {
  if (store.snapshot.state === 'recording') checkRecordingLimits(Date.now())
})

function setSalvageMessage(message: string | null): void {
  setSnapshot({ ...store.snapshot, salvageMessage: message })
}

export function __resetForTesting(): void {
  void releaseOwnerLockQuietly()
  void store.runtime.sessionClaim?.release()
  void store.runtime.recoveryClaim?.release()
  clearIntervalIfRunning()
  abortUpload(store)
  disposeController(store)
  store.runtime = createRuntime()
  store.snapshot = { ...IDLE_SNAPSHOT }
  store.listeners.clear()
  __resetPresenceThrottle()
  // Restore the default (env-detected) adapters so an injected fake from one test
  // cannot leak into the next, and reset identity + presence client id.
  __setPersistenceForTesting(null)
  __setSessionLockForTesting(null)
  __setOwnerLockForTesting(null)
  __setPresenceForTesting(null)
  __setOwnerClientIdForTesting(null)
  __resetIdentityForTesting()
  // Wipe any presence the default adapter left in localStorage, so a stale
  // heartbeat from a prior test can't make the next owner-lock acquire fail.
  clearPresenceQuietly()
}

export function __setSnapshotForTesting(partial: Partial<SessionSnapshot>): void {
  store.snapshot = { ...store.snapshot, ...partial }
  notify()
}
