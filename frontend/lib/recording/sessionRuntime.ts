import type { LiveCaptureRuntime, Runtime, Store } from './sessionTypes'

function createLiveCaptureRuntime(): LiveCaptureRuntime {
  return { controller: null, chunks: [], bytesSoFar: 0, acceptingChunks: false }
}

export function createRuntime(): Runtime {
  return {
    ...createLiveCaptureRuntime(),
    userId: null,
    stopInProgress: false,
    uploadAbortController: null,
    deviceId: null,
    codecMime: null,
    maxBytes: 0,
    maxActiveMs: null,
    finalizedRecording: null,
    sessionId: null,
    sessionClaim: null,
    recoveryClaim: null,
    nextChunkSeq: 0,
    writeQueue: null,
    uploadIntentId: null,
    lastChunkReceivedAt: null,
    flushRequested: false,
    lastAwakeAt: null,
  }
}

export function abortUpload(store: Store): void {
  if (store.runtime.uploadAbortController) {
    store.runtime.uploadAbortController.abort()
    store.runtime.uploadAbortController = null
  }
}

export function disposeController(store: Store): void {
  if (store.runtime.controller) {
    store.runtime.controller.dispose()
  }
  Object.assign(store.runtime, createLiveCaptureRuntime())
  store.runtime.stopInProgress = false
}

export function clearFinalizedRecording(store: Store): void {
  store.runtime.finalizedRecording = null
  store.runtime.uploadSubmission = undefined
  store.runtime.recoveredFile = undefined
}

export function clearTerminalSessionRuntime(
  store: Store,
  clearSessionActivity: () => void,
  canDelete?: () => boolean
): Promise<void> {
  clearSessionActivity()
  const persistenceCleanup = teardownPersistence(store, canDelete)
  disposeController(store)
  clearFinalizedRecording(store)
  return persistenceCleanup
}

// Queue-owned terminal teardown: stop accepting writes, then delete the IDB
// session prefix after pending writes settle so a late `dataavailable` cannot
// resurrect rows. Full deletion continues in the detached queue. Failures are swallowed so cleanup ordering never wedges the
// terminal flow or lock release forever.
function teardownPersistence(store: Store, canDelete?: () => boolean): Promise<void> {
  const queue = detachSessionPersistence(store)
  if (!queue) return Promise.resolve()
  return queue.closeAndDeleteUntilReady(canDelete).catch(() => {})
}

// Detach only the live binding. Claims, upload cancellation and finalized media
// have independent lifetimes and are released by their owning transition.
function detachSessionPersistence(store: Store): Runtime['writeQueue'] {
  const queue = store.runtime.writeQueue
  store.runtime.writeQueue = null
  store.runtime.sessionId = null
  store.runtime.userId = null
  store.runtime.nextChunkSeq = 0
  store.runtime.uploadIntentId = null
  store.runtime.lastChunkReceivedAt = null
  store.runtime.flushRequested = false
  store.runtime.lastAwakeAt = null
  return queue
}

export function clearInterruptedSessionRuntime(
  store: Store,
  clearSessionActivity: () => void
): void {
  clearSessionActivity()
  // Keep the persisted session/chunks for later recovery and GC; only
  // detach the live queue so a subsequent recording starts a fresh one. Pending
  // writes already in the abandoned queue still drain to completion.
  detachSessionPersistence(store)
  disposeController(store)
  clearFinalizedRecording(store)
}

/** No row was queued before a failed synchronous recorder start. */
export function clearFailedStartRuntime(store: Store): void {
  disposeController(store)
  detachSessionPersistence(store)
  store.runtime.deviceId = null
  store.runtime.codecMime = null
  store.runtime.maxBytes = 0
  store.runtime.maxActiveMs = null
}

export function getLiveRecorderFromStore(store: Store): MediaRecorder | null {
  return store.runtime.controller?.getRecorder() ?? null
}
