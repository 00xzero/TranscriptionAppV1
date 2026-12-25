import { cancelableRead } from './readCancellation'
import { createCaptureSubmission } from '@/lib/capture/submission'
import { calendarDay } from '@/core/transcripts/meeting-date'
/**
 * Shared recording submission and the live session's upload transitions.
 * Recovered attempts use the same executor and keep their own claim and cleanup.
 */

import {
  dispatch,
  markError,
  markSubmitted,
  releaseFrozenLiveRecording,
  setSubmissionResult,
  setUploadBytes,
} from './sessionCore'
import { disposeController } from './sessionRuntime'
import { setSnapshot, store } from './sessionStore'
import { runCaptureUpload, type CaptureUploadResult } from '@/lib/capture/upload'
import type { FinalizedRecording, RecordingUploadPhase } from './sessionTypes'
import { getPersistence } from './persistence'
import { cleanUpConfirmedHandoff } from './confirmedHandoff'
import { isValidRecordingIntent } from './recordingIntent'
import { canCancelRecordingUpload } from './uploadProgress'
import { ACCOUNT_CHANGED_MESSAGE } from '@/lib/auth/account-boundary'
import { isRecordingAccountCurrent } from './sessionIdentity'
import { downloadRecording } from './downloadRecording'
import { hasExpectedRecordingBytes, readPersistedRecordingFile, INCOMPLETE_RECORDING_MESSAGE } from './recordingFile'
import { LOCAL_CLEANUP_TIMEOUT_MS } from './cleanupDeadline'

function markUploadError(message: string): void {
  disposeController(store)
  markError(message)
}

export function beginRecordingSubmission(phase: 'preparing' | 'creating'): AbortController | null {
  if (store.runtime.uploadAbortController) return null
  const controller = new AbortController()
  store.runtime.uploadAbortController = controller
  setSnapshot({ ...store.snapshot, uploadPhase: phase })
  return controller
}

export function endRecordingSubmission(controller: AbortController): void {
  if (store.runtime.uploadAbortController === controller) {
    store.runtime.uploadAbortController = null
    setSnapshot({ ...store.snapshot, uploadPhase: null, uploadBytes: null })
  }
}

export function setRecordingUploadPhase(controller: AbortController, phase: RecordingUploadPhase): void {
  if (store.runtime.uploadAbortController === controller) {
    setSnapshot({ ...store.snapshot, uploadPhase: phase })
  }
}

export function cancelRecordingUpload(expectedSessionId?: string): void {
  const { uploadAbortController: controller, recoveryClaim, userId } = store.runtime
  if (!controller || recoveryClaim?.sessionId !== expectedSessionId ||
    !canCancelRecordingUpload(store.snapshot.uploadPhase) || !isRecordingAccountCurrent(userId)) return
  setRecordingUploadPhase(controller, 'canceling')
  controller.abort()
}

/** Only read preparation is invalidated; linked saves keep settling under their original owner. */
export function cancelRecordingPreparationForAccountChange(): void {
  if (store.snapshot.uploadPhase === 'preparing') store.runtime.uploadAbortController?.abort()
}

export async function runRecordingSubmission(
  recording: FinalizedRecording,
  userId: string,
  uploadIntentId: string | null,
  controller: AbortController,
  recoveredTitle?: string
): Promise<CaptureUploadResult> {
  if (!isRecordingAccountCurrent(userId)) {
    return { kind: 'failure', message: ACCOUNT_CHANGED_MESSAGE }
  }
  if (!isValidRecordingIntent(uploadIntentId)) {
    return { kind: 'failure', message: 'This recording is available for download only.' }
  }
  if (controller.signal.aborted) return { kind: 'failure', message: 'Upload canceled.' }
  if (recording.expectedBytes <= 0 || !hasExpectedRecordingBytes(recording.file, recording.expectedBytes)) {
    return { kind: 'failure', message: INCOMPLETE_RECORDING_MESSAGE }
  }
  setRecordingUploadPhase(controller, 'creating')
  const updateBytes = (sent: number, total: number) => {
    if (store.runtime.uploadAbortController === controller && !controller.signal.aborted) {
      setUploadBytes({ sent, total })
    }
  }
  try {
    let submission = store.runtime.uploadSubmission
    if (!submission || submission.abandoned || submission.userId !== userId || submission.uploadIntentId !== uploadIntentId) {
      submission = createCaptureSubmission(userId, uploadIntentId, recording.file, 'recording')
      store.runtime.uploadSubmission = submission
    }
    return await runCaptureUpload(recording.file, recording.title, recording.keyTerms, {
      userId,
      uploadIntentId,
      submission,
      recoveredTitle,
      projectId: recording.projectId,
      meetingDate: recording.startedAt === null ? undefined : calendarDay(recording.startedAt),
      transcriptionOptions: recording.transcriptionOptions,
      signal: controller.signal,
      onProgress: (stage) => {
        if (stage === 'uploading') updateBytes(0, recording.file.size)
      },
      onUploadBytes: updateBytes,
      onTransferPhase: (phase) => {
        if (!controller.signal.aborted) setRecordingUploadPhase(controller, phase)
      },
    })
  } catch (err) {
    return { kind: 'failure', message: (err as Error)?.message ?? 'Could not upload the recording.' }
  }
}

/** Rebuild only under the same original live claim/account, never from a partial prefix. */
async function prepareFinalizedFile(recording: FinalizedRecording, signal?: AbortSignal): Promise<File> {
  const runtime = store.runtime
  const { userId, sessionId, sessionClaim, writeQueue, uploadIntentId } = runtime
  const check = () => {
    signal?.throwIfAborted()
    if (!isRecordingAccountCurrent(userId)) throw new Error(ACCOUNT_CHANGED_MESSAGE)
    if (store.runtime !== runtime || runtime.finalizedRecording !== recording ||
      runtime.sessionClaim !== sessionClaim || runtime.sessionId !== sessionId) {
      throw new Error('This recording is no longer available.')
    }
  }
  check()
  if (hasExpectedRecordingBytes(recording.file, recording.expectedBytes)) return recording.file
  if (!sessionId || sessionClaim?.sessionId !== sessionId) throw new Error(INCOMPLETE_RECORDING_MESSAGE)
  if (writeQueue) {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const settled = await cancelableRead(() => Promise.race([
        writeQueue.whenSettled().then(() => true),
        new Promise<false>(resolve => { timer = setTimeout(() => resolve(false), LOCAL_CLEANUP_TIMEOUT_MS) }),
      ]), signal)
      if (!settled) throw new Error('The recording backup is still finishing. Try again in a moment.')
    } finally { clearTimeout(timer) }
  }
  check()
  const persistence = getPersistence()
  const row = await cancelableRead(() => persistence.getSession(sessionId, signal), signal)
  check()
  if (!row || row.userId !== userId || row.uploadIntentId !== uploadIntentId || row.phase === 'cleanup' || row.cleanupOnly) {
    throw new Error(INCOMPLETE_RECORDING_MESSAGE)
  }
  const file = await readPersistedRecordingFile(persistence, sessionId,
    recording.file.name, recording.file.type, undefined, undefined, signal)
  check()
  if (file.size !== recording.expectedBytes) {
    // A readable, contiguous prefix can be recovered after reload, but must not
    // replace the complete live recording for submission or export.
    throw new Error(file.size < recording.expectedBytes
      ? "Part of this recording couldn't be read. Reload this page to recover what was saved on this device."
      : INCOMPLETE_RECORDING_MESSAGE)
  }
  recording.file = file
  return file
}

export async function submitFinalizedRecording(): Promise<void> {
  const { finalizedRecording, userId, uploadIntentId, sessionClaim, writeQueue } = store.runtime
  if (!finalizedRecording) {
    markError('No finalized recording is available to upload.')
    return
  }
  if (!userId || !isRecordingAccountCurrent(userId)) {
    markUploadError(ACCOUNT_CHANGED_MESSAGE)
    releaseFrozenLiveRecording()
    return
  }

  const controller = beginRecordingSubmission('preparing')
  if (!controller) return
  try {
    // Preparation may wait for the backup; expose the existing Cancel control
    // while still keeping all network work behind file verification.
    if (!dispatch('markUploading')) return
    await prepareFinalizedFile(finalizedRecording, controller.signal)
    if (store.runtime.uploadAbortController !== controller || store.runtime.finalizedRecording !== finalizedRecording) return
    writeQueue?.enqueueMetadata({ phase: 'uploading' })
    const result = await runRecordingSubmission(finalizedRecording, userId, uploadIntentId, controller)
    if (store.runtime.uploadAbortController !== controller) return

    if (result.kind === 'success') {
      setRecordingUploadPhase(controller, 'settling')
      if (sessionClaim) {
        const cleanup = cleanUpConfirmedHandoff(getPersistence(), sessionClaim.sessionId, userId, result.outcome, writeQueue)
        await cleanup.withinDeadline
        if (store.runtime.writeQueue === writeQueue) store.runtime.writeQueue = null
      }
      setSubmissionResult({
        transcriptId: result.transcriptId,
        outcome: result.outcome,
        warning: result.warning,
      })
      endRecordingSubmission(controller)
      markSubmitted()
    } else {
      endRecordingSubmission(controller)
      markUploadError(result.message)
      if (!isRecordingAccountCurrent(userId)) releaseFrozenLiveRecording()
    }
  } catch (error) {
    if (store.runtime.uploadAbortController === controller && store.runtime.finalizedRecording === finalizedRecording) {
      endRecordingSubmission(controller)
      markUploadError(controller.signal.aborted ? 'Upload canceled.' :
        (error as Error)?.message ?? INCOMPLETE_RECORDING_MESSAGE)
      if (!isRecordingAccountCurrent(userId)) releaseFrozenLiveRecording()
    }
  } finally {
    endRecordingSubmission(controller)
  }
}

/**
 * The stopped recording's audio while it is held in memory to upload (it
 * stays there after a failed upload, for a retry). Browser-managed data may be
 * lost independently of JS references, so never expose a known incomplete file.
 */
export function getFinalizedRecordingFile(): File | null {
  const recording = store.runtime.finalizedRecording
  return recording && hasExpectedRecordingBytes(recording.file, recording.expectedBytes) ? recording.file : null
}

export async function exportFinalizedRecording(): Promise<void> {
  const runtime = store.runtime
  const recording = runtime.finalizedRecording
  if (!isRecordingAccountCurrent(runtime.userId)) throw new Error(ACCOUNT_CHANGED_MESSAGE)
  if (!recording || store.snapshot.state !== 'error') throw new Error('No recording is available to download.')
  if (runtime.stopInProgress || runtime.uploadAbortController) throw new Error('A recording action is already running.')
  runtime.stopInProgress = true
  try {
    const file = await prepareFinalizedFile(recording)
    if (!isRecordingAccountCurrent(runtime.userId)) throw new Error(ACCOUNT_CHANGED_MESSAGE)
    if (store.runtime !== runtime || runtime.finalizedRecording !== recording || store.snapshot.state !== 'error') {
      throw new Error('This recording is no longer available.')
    }
    downloadRecording(file)
  } finally {
    if (runtime.finalizedRecording === recording) runtime.stopInProgress = false
  }
}

export async function retryFinalizedUpload(): Promise<void> {
  if (store.runtime.stopInProgress) return
  if (!store.runtime.finalizedRecording) return

  const recording = store.runtime.finalizedRecording
  store.runtime.stopInProgress = true
  try {
    await submitFinalizedRecording()
  } finally {
    if (store.runtime.finalizedRecording === recording) store.runtime.stopInProgress = false
  }
}
