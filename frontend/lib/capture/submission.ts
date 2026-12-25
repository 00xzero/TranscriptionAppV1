import type { TranscriptionOptions } from '@/contracts/transcription-options'
import type { CaptureSource } from '@/contracts/db'
import type { CreateTranscriptWarning } from '@/contracts/api'
import { deleteTranscriptRequest } from '@/lib/transcripts/delete-client'
import { getAccessToken } from '@/infra/workos/access-token'
import type { TransferHandle } from './storageTransfer'

/** Page-owned state, never serialized or indexed by filename/fingerprint. */
export interface CaptureSubmission {
  userId: string
  uploadIntentId: string
  source: CaptureSource
  file: File
  metadata?: { title: string; keyTerms: string[]; projectId?: string | null; meetingDate?: string; transcriptionOptions?: TranscriptionOptions }
  canonical?: { id: string; path: string; pageOwned: boolean }
  warning?: CreateTranscriptWarning
  linkingBegan: boolean
  createMayExist: boolean
  cleanupRequested?: boolean
  cleanupStarted?: boolean
  abandoned: boolean
  active: boolean
  controller?: AbortController
  transfer?: TransferHandle
  termination?: Promise<void>
}

export function createCaptureSubmission(userId: string, uploadIntentId: string,
  file: File, source: CaptureSubmission['source']): CaptureSubmission {
  return { userId, uploadIntentId, file, source, linkingBegan: false,
    createMayExist: false, abandoned: false, active: false }
}

export function cancelSubmissionTransfer(submission: CaptureSubmission): void {
  const handle = submission.transfer
  submission.transfer = undefined
  if (handle) submission.termination = handle.terminate()
}

/** Detaches remote cleanup; recording Cancel deliberately never calls this. */
export function abandonCaptureSubmission(submission: CaptureSubmission): void {
  submission.cleanupRequested = true
  if (!submission.abandoned) {
    submission.abandoned = true
    submission.controller?.abort()
    cancelSubmissionTransfer(submission)
  }
  const canonical = submission.canonical
  if (!canonical?.pageOwned || submission.linkingBegan || submission.cleanupStarted) return
  submission.cleanupStarted = true
  void (async () => {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([submission.termination?.catch(() => {}),
        new Promise<void>(resolve => { timer = setTimeout(resolve, 3000) })])
      // The token getter refuses a stopped/switched page. Never rebind cleanup.
      await getAccessToken(submission.userId)
      await deleteTranscriptRequest(canonical.id, submission.userId)
    } catch (error) {
      console.warn('[capture] Abandoned submission cleanup did not complete', error)
    } finally { clearTimeout(timer) }
  })()
}
