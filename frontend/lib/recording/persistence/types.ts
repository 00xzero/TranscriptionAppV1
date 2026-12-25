/**
 * Durable recording persistence — schema and adapter contract.
 *
 * New writes carry the original account and upload intent. Compatibility reads
 * preserve audio even when saved transcription options are no longer supported.
 */

import { z } from 'zod'
import { CaptureUploadOutcomeSchema } from '@/contracts/capture'
import { SavedTranscriptionOptionsSchema, resolveTranscriptionOptions } from '@/contracts/transcription-options'

// Older readers reject cleanup rather than stripping an unknown cleanupOnly
// field and treating accepted audio as an unfinished recording after rollback.
export const PersistedSessionPhaseSchema = z.enum(['capturing', 'uploading', 'cleanup'])

const SessionWriteSchema = z.object({
  sessionId: z.string(),
  userId: z.string().nullable(),
  // A missing or corrupt key still leaves audio available for local export.
  uploadIntentId: z.unknown().optional().transform((value) => typeof value === 'string' ? value : null),
  projectId: z.string().nullable().default(null),
  title: z.string().nullable(),
  generatedTitle: z.string().nullable(),
  keyTerms: z.array(z.string()),
  // Sessions saved before the options existed get what every transcript got
  // then, and those saved before the engine could be chosen get Deepgram.
  transcriptionOptions: SavedTranscriptionOptionsSchema.optional().transform(resolveTranscriptionOptions),
  codecMime: z.string().nullable(),
  codecExtension: z.enum(['webm', 'mp4']).nullable(),
  deviceId: z.string().nullable(),
  createdAt: z.number(),
  startedAt: z.number().nullable(),
  // The local day it started. Sessions saved before this was kept have none.
  startedOn: z.iso.date().optional(),
  lastResumeAt: z.number().nullable(),
  pausedAccumulatedMs: z.number(),
  // Advisory counters — the chunk stream is authoritative for recoverability.
  bytesSoFar: z.number(),
  lastChunkSeq: z.number().nullable(),
  lastChunkReceivedAt: z.number().nullable(),
  phase: PersistedSessionPhaseSchema,
  cleanupOnly: CaptureUploadOutcomeSchema.optional(),
  // Live/UI signal only; recovery validity is decided structurally, not from this.
  armed: z.boolean(),
  failureReason: z.string().nullable(),
})

export type PersistedSession = z.infer<typeof SessionWriteSchema>

const nullableText = z.string().nullable().catch(null)
const nullableTime = z.number().finite().nonnegative().nullable().catch(null)

/** Tolerant fields must retain incompatibility rather than silently enable upload. */
export const PersistedSessionSchema = SessionWriteSchema.extend({
  sessionId: z.string().min(1),
  userId: z.string().min(1).nullable().catch(null),
  projectId: nullableText,
  title: nullableText,
  generatedTitle: nullableText,
  keyTerms: z.array(z.string()).catch([]),
  transcriptionOptions: z.unknown().optional().transform((value) => {
    const parsed = SavedTranscriptionOptionsSchema.optional().safeParse(value)
    return parsed.success ? resolveTranscriptionOptions(parsed.data) : null
  }),
  codecMime: nullableText,
  codecExtension: z.enum(['webm', 'mp4']).nullable().catch(null),
  deviceId: nullableText,
  createdAt: nullableTime,
  startedAt: nullableTime,
  startedOn: z.iso.date().optional().catch(undefined),
  lastResumeAt: nullableTime,
  pausedAccumulatedMs: z.number().finite().nonnegative().catch(0),
  bytesSoFar: z.number().finite().nonnegative().catch(0),
  lastChunkSeq: z.number().int().nonnegative().nullable().catch(null),
  lastChunkReceivedAt: nullableTime,
  phase: PersistedSessionPhaseSchema.catch('capturing'),
  cleanupOnly: z.unknown().transform((value) => {
    if (value === undefined) return undefined
    const parsed = CaptureUploadOutcomeSchema.safeParse(value)
    return parsed.success ? parsed.data : 'unrecognised' as const
  }).optional(),
  armed: z.boolean().catch(false),
  failureReason: nullableText,
})

export type PersistedSessionRead = z.infer<typeof PersistedSessionSchema>
export type PersistedSessionPhase = z.infer<typeof PersistedSessionPhaseSchema>

/**
 * `sessionId` and `createdAt` are immutable after the initial write, so the patch
 * type omits them — timing/counter/phase updates can never rewrite identity.
 */
export type PersistedSessionPatch = Partial<
  Omit<PersistedSession, 'sessionId' | 'createdAt'>
>

/**
 * Thin storage seam injected into the recording session. Production uses the
 * IndexedDB adapter; tests use the in-memory fake or `fake-indexeddb`.
 *
 * Implementations must never throw synchronously and should reject (not throw)
 * on failure so the write-behind queue can downgrade without affecting recording.
 */
export interface SessionPersistence {
  /**
   * Up-front durability capability. `false` means this adapter never persists
   * anything (no IndexedDB / SSR), so a session backed by it is unarmed for its
   * whole life. This must be detected here rather than inferred from a write
   * failure: the no-op adapter resolves every write successfully, so the failure
   * path would never fire and the unarmed warning would never show.
   */
  readonly durable: boolean
  // A write signal can prevent a transaction from starting while waiting for the database.
  putSession(record: PersistedSession, signal?: AbortSignal): Promise<void>
  patchSession(sessionId: string, patch: PersistedSessionPatch, signal?: AbortSignal): Promise<void>
  getSession(sessionId: string, signal?: AbortSignal): Promise<PersistedSessionRead | null>
  listSessions(): Promise<PersistedSessionRead[]>
  /** A signal/guard may prevent deletion from starting; accepted deletion runs to completion. */
  deleteSession(sessionId: string, canDelete?: () => boolean, signal?: AbortSignal): Promise<void>
  /** Durable adapters expose background cleanup so probes can skip work already in progress. */
  isDeleting?(sessionId: string): boolean
  /** First destructive transaction committed; deleteSession still means full completion. */
  deletionReady?(sessionId: string): Promise<void> | undefined
  putChunk(sessionId: string, seq: number, blob: Blob, signal?: AbortSignal): Promise<void>
  listChunkSeqs(sessionId: string, signal?: AbortSignal): Promise<number[]>
  /**
   * Metadata-only chunk summary: how many chunks exist and their total byte
   * size, without materializing any Blob body into memory. Used by the recovery
   * probe on the startup hot path so it never holds tens/hundreds of MB of audio
   * just to count chunks and sum bytes.
   */
  chunkStats(sessionId: string): Promise<{ count: number; totalBytes: number }>
  /** Returns the session's chunks ordered by ascending seq. */
  readChunks(sessionId: string, signal?: AbortSignal): Promise<Blob[]>
}
