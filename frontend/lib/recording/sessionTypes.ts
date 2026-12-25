import type { CaptureSubmission } from '@/lib/capture/submission'
import type { CodecSelection } from './codecs'
import type { SessionClaim } from './lock/types'
import type { AutoStopReason } from './durationBudget'
import type { CaptureTransferPhase, CaptureUploadSuccess, UploadBytes } from '@/lib/capture/upload'
import type { SessionWriteQueue } from './persistence'
import type { RecorderController } from './recorderController'
import { DEFAULT_TRANSCRIPTION_OPTIONS, type TranscriptionOptions } from '@/contracts/transcription-options'

export type RecordingState =
  | 'idle'
  | 'recording'
  | 'paused'
  | 'finalizing'
  | 'uploading'
  | 'submitted'
  | 'discarded'
  | 'error'
  | 'interrupted'
  | 'recoverable'

export type RecordingUploadPhase = CaptureTransferPhase | 'preparing' | 'creating' | 'settling' | 'canceling'

/**
 * Metadata for a recoverable orphan surfaced to the recovery modal. Carries only
 * what the UI needs — the chunk Blobs are read lazily on save, not held here.
 */
export interface RecoverableInfo {
  sessionId: string
  uploadIntentId: string | null
  projectId: string | null
  title: string | null
  generatedTitle: string | null
  keyTerms: string[]
  transcriptionOptions: TranscriptionOptions
  codecMime: string | null
  codecExtension: 'webm' | 'mp4' | null
  bytesSoFar: number
  createdAt: number
  /** The local day recording began, as far as the saved session says. */
  startedOn: string | null
  /** Number of other valid orphans waiting (for "1 of N" display). */
  remainingCount: number
  /** Audio is readable, but its saved options, format or marker prohibit upload. */
  exportOnly?: boolean
  /**
   * True when the recovered audio likely lost a meaningful tail — persistence
   * downgraded mid-capture, or the recorder received >30s more audio than was
   * durably saved. Drives the "may be missing the end" caution in the recovery modal.
   */
  mayBeTruncated: boolean
}

export interface SessionSnapshot {
  state: RecordingState
  projectId: string | null
  title: string | null
  generatedTitle: string | null
  startedAt: number | null
  /** The calendar day it started, where it started: worked out later, a flight could change it. */
  startedOn: string | null
  lastResumeAt: number | null
  pausedAccumulatedMs: number
  errorMessage: string | null
  keyTerms: string[]
  /** Chosen before recording starts and fixed from then on. */
  transcriptionOptions: TranscriptionOptions
  codecExtension: 'webm' | 'mp4' | null
  bytesSoFar: number
  salvageMessage: string | null
  durationWarning: boolean
  autoStopReason: AutoStopReason | null
  canRetryUpload: boolean
  /**
   * Backup/durability status (Phase 3). `true` = the recording is being mirrored
   * to durable local storage; `false` = durability is unavailable from start or
   * has downgraded mid-session. Drives the passive "may be lost" warning. User
   * copy never says "armed" — this is the internal backup signal.
   */
  durable: boolean
  /**
   * Passive capture-health warning text (Phase 3). Non-null when chunks have
   * stopped arriving while still `recording` after a flush was requested. Cleared
   * when capture resumes. Distinct from durability — this is about live audio flow.
   */
  captureHealthWarning: string | null
  /** Sustained track mute; independent of chunk arrival or the stale watchdog. */
  microphoneMuted: boolean
  // Populated only in the `recoverable` state; null otherwise.
  recoverable: RecoverableInfo | null
  submissionResult: (Pick<CaptureUploadSuccess, 'transcriptId' | 'outcome' | 'warning'> & {
    recovered?: true
  }) | null
  /**
   * How much of the recording is in storage. Set from the moment its bytes
   * start going up and cleared on leaving `uploading`; null while there is
   * nothing to count (before that, or a retry whose file was already in).
   */
  uploadBytes: UploadBytes | null
  uploadPhase: RecordingUploadPhase | null
}

export interface FinalizedRecording {
  /** Independent of browser-managed Blob handles, which may become unreadable. */
  expectedBytes: number
  file: File
  title: string
  keyTerms: string[]
  transcriptionOptions: TranscriptionOptions
  projectId: string | null
  /** The local day recording began: the meeting's, however late or far away it is saved. */
  startedOn: string | null
}

export interface LiveCaptureRuntime {
  controller: RecorderController | null
  chunks: Blob[]
  bytesSoFar: number
  acceptingChunks: boolean
}

export interface Runtime extends LiveCaptureRuntime {
  /** Fixed when the recording or recovered session is claimed. */
  userId: string | null
  /** Shared by finalization, Retry and Download; separate from live capture. */
  stopInProgress: boolean
  uploadAbortController: AbortController | null
  uploadSubmission?: CaptureSubmission
  recoveredFile?: { claim: SessionClaim; file: File }
  deviceId: string | null
  codecMime: string | null
  maxBytes: number
  maxActiveMs: number | null
  finalizedRecording: FinalizedRecording | null
  // Durable persistence (Phase 1). `sessionId`/`writeQueue` are null when idle;
  // `nextChunkSeq` is the monotonic seq assigned to the next persisted chunk.
  sessionId: string | null
  sessionClaim: SessionClaim | null
  recoveryClaim: SessionClaim | null
  nextChunkSeq: number
  writeQueue: SessionWriteQueue | null
  // Phase 2: client-generated upload idempotency key for this session; null when
  // idle. Generated at start so a crash before stop still carries its dedup key.
  uploadIntentId: string | null
  // Phase 3 capture-health: wall-clock of the last received chunk (null until the
  // first chunk), and whether a manual flush has already been requested for the
  // current stall so the watchdog escalates on the *second* stale tick, not the
  // first.
  lastChunkReceivedAt: number | null
  flushRequested: boolean
  // Wall-clock of the last timer tick, chunk or transition; see `excludeSleep`.
  lastAwakeAt: number | null
}

export interface Store {
  snapshot: SessionSnapshot
  listeners: Set<() => void>
  intervalId: number | null
  runtime: Runtime
}

const EMPTY_KEY_TERMS = Object.freeze([]) as unknown as string[]

export const IDLE_SNAPSHOT: SessionSnapshot = Object.freeze({
  state: 'idle',
  projectId: null,
  title: null,
  generatedTitle: null,
  startedAt: null,
  startedOn: null,
  lastResumeAt: null,
  pausedAccumulatedMs: 0,
  errorMessage: null,
  keyTerms: EMPTY_KEY_TERMS,
  transcriptionOptions: DEFAULT_TRANSCRIPTION_OPTIONS,
  codecExtension: null,
  bytesSoFar: 0,
  salvageMessage: null,
  durationWarning: false,
  autoStopReason: null,
  canRetryUpload: false,
  durable: true,
  captureHealthWarning: null,
  microphoneMuted: false,
  recoverable: null,
  submissionResult: null,
  uploadBytes: null,
  uploadPhase: null,
})

export const SERVER_SNAPSHOT: SessionSnapshot = IDLE_SNAPSHOT

export interface StartMockMetadata {
  title?: string | null
  keyTerms?: string[]
}

export interface AttachAndStartParams {
  stream: MediaStream
  codec: CodecSelection
  title: string | null
  keyTerms: string[]
  transcriptionOptions: TranscriptionOptions
  projectId: string | null
  deviceId: string | null
  maxBytes: number
}
