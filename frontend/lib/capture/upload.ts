import { randomUuid } from '@/lib/ids'
import { CaptureError } from './captureError'
import { CaptureOfflineError, withCaptureConnection, throwIfCaptureOffline } from './connection'
import { createClientForUser } from '@/infra/supabase/client'
import { accountBoundFetch } from '@/lib/auth/account-bound-fetch'
import {
    ACCOUNT_CHANGED_MESSAGE,
    AccountChangedError,
    SIGN_IN_UNCONFIRMED_MESSAGE,
    isAccountChangedError,
} from '@/lib/auth/account-boundary'
import {
  MAX_FILE_SIZE_BYTES as CONFIGURED_MAX_FILE_SIZE_BYTES,
  MAX_FILE_SIZE_DISPLAY,
} from '@/infra/supabase/storage-files'
import {
    CreateTranscriptWarningSchema,
    type CreateTranscriptWarning,
} from '@/contracts/api'
import { classifyProjectLinkWriteRejection } from '@/core/db-errors'
import { mapProjectWriteError } from '@/lib/supabase/project-errors'
import { createCaptureSubmission, abandonCaptureSubmission, cancelSubmissionTransfer, type CaptureSubmission } from './submission'
import { withCaptureDeadline, CaptureTimeoutError } from './requestDeadline'
import { getAccessToken } from '@/infra/workos/access-token'
import { deleteTranscriptRequest } from '@/lib/transcripts/delete-client'
import { getMediaPath, isMissingStorageObjectError, MEDIA_BUCKET } from '@/infra/supabase/storage-files'
import { RESUMABLE_UPLOAD_THRESHOLD_BYTES, transferToStorage, CAPTURE_TRANSFER_FAILED_MESSAGE, TransferDestinationError } from './storageTransfer'
import { fitTranscriptTitle } from '@/core/transcripts/title'
import type { TranscriptionOptions } from '@/contracts/transcription-options'
import type { CaptureUploadOutcome } from '@/contracts/capture'

/**
 * Supported file types for upload.
 * Matches Olivetti prototype and Deepgram supported formats.
 */
const SUPPORTED_EXTENSIONS = [
  'mp3', 'wav', 'm4a', 'aac', 'flac', // audio
  'mp4', 'mov', 'webm', 'ogg', 'avi' // video
]

const SUPPORTED_MIME_TYPES = [
    'audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/wave',
    'audio/mp4', 'audio/m4a', 'audio/x-m4a', 'audio/aac',
    'audio/flac', 'audio/x-flac',
    'audio/webm',
    'video/mp4', 'video/quicktime', 'video/webm', 'video/x-msvideo',
    'audio/ogg', 'video/ogg'
]

/**
 * Map file extensions to MIME types for cases where browser doesn't provide file.type.
 * Uses MIME types that match the Supabase storage bucket allowlist.
 */
const EXTENSION_TO_MIME: Record<string, string> = {
    'mp3': 'audio/mpeg',
    'wav': 'audio/wav',
    'm4a': 'audio/mp4',
    'aac': 'audio/aac',
    'flac': 'audio/flac',
    'ogg': 'audio/ogg',
    'mp4': 'video/mp4',
    'mov': 'video/quicktime',
    'webm': 'video/webm',
    'avi': 'video/x-msvideo'
}

/**
 * Normalize MIME aliases to canonical types that match Supabase bucket allowlist.
 * Some browsers report non-standard MIME types that pass validation but fail upload.
 */
const MIME_NORMALIZATION: Record<string, string> = {
    // Audio aliases
    'audio/x-m4a': 'audio/mp4',
    'audio/m4a': 'audio/mp4',
    'audio/x-wav': 'audio/wav',
    'audio/wave': 'audio/wav',
    'audio/x-flac': 'audio/flac',
    'audio/mp3': 'audio/mpeg',
    // Video aliases
    'video/ogg': 'audio/ogg',  // OGG audio often misreported as video/ogg
}

const MAX_FILE_SIZE_BYTES = CONFIGURED_MAX_FILE_SIZE_BYTES

export type CaptureUploadProgress = 'creating' | 'uploading' | 'starting' | 'done'
export type CaptureTransferPhase = 'uploading' | 'single_transfer' | 'linking' | 'starting'

/** How much of the file is in storage, from the moment it starts uploading. */
export type UploadBytes = { sent: number; total: number }

export interface CaptureUploadOptions {
    /** The account shown when capture started; fixed for this entire attempt. */
    userId: string
    onProgress?: (p: CaptureUploadProgress) => void
    onSubmissionChange?: () => void
    /** Synchronous transfer boundaries for callers that offer cancellation. */
    onTransferPhase?: (phase: CaptureTransferPhase) => void
    /** Bytes of the file in storage so far, while it uploads. */
    onUploadBytes?: (sentBytes: number, totalBytes: number) => void
    signal?: AbortSignal
    /** Stable for this logical submission, including selected files. */
    uploadIntentId: string
    submission?: CaptureSubmission
    /** Recovery title edits are applied with the first source link, not create. */
    recoveredTitle?: string
  projectId?: string | null
    /** The day a recording started (YYYY-MM-DD). Files have none. */
    meetingDate?: string
    /** How the transcript is made; unset gives the default options. */
    transcriptionOptions?: TranscriptionOptions
}

export type CaptureUploadResult =
    | {
        kind: 'success'
        transcriptId: string
        outcome: CaptureUploadOutcome
        message?: string
        warning?: CreateTranscriptWarning
    }
    | { kind: 'validation_error'; message: string }
    | { kind: 'failure'; message: string }

export type CaptureUploadSuccess = Omit<Extract<CaptureUploadResult, { kind: 'success' }>, 'kind'>

/**
 * Get MIME type for upload - normalizes aliases and infers from extension if needed.
 * Ensures the returned MIME type is compatible with Supabase bucket allowlist.
 */
function getMimeType(file: File): string {
    const ext = file.name.split('.').pop()?.toLowerCase() || ''
    const inferredMime = EXTENSION_TO_MIME[ext]
    const reportedMime = file.type?.toLowerCase()

    // If browser provides a MIME type, normalize and use it only when supported.
    // Otherwise, fall back to extension-based canonical MIME type.
    if (reportedMime && reportedMime !== '') {
        const normalized = MIME_NORMALIZATION[reportedMime] || reportedMime
        if (SUPPORTED_MIME_TYPES.includes(normalized)) {
            if (normalized !== reportedMime) {
                console.log(`[capture] Normalized MIME type: ${reportedMime} -> ${normalized}`)
            }
            return normalized
        }

        if (inferredMime) {
            console.warn(`[capture] Unsupported reported MIME "${reportedMime}", falling back to extension "${ext}" -> "${inferredMime}"`)
            return inferredMime
        }
    }

    if (inferredMime) {
        console.log(`[capture] Inferred MIME type from extension: ${ext} -> ${inferredMime}`)
        return inferredMime
    }

    // Last resort fallback - this may still fail bucket validation
    console.warn(`[capture] Could not determine MIME type for: ${file.name}`)
    return 'application/octet-stream'
}

/**
 * Validate file type and size.
 * Returns error message or null if valid.
 */
function validateFile(file: File): string | null {
    // An engine would refuse it too, but only minutes later and without saying why.
    if (file.size === 0) {
        return 'This file is empty. Check that it plays, then choose it again.'
    }

    // Check file size
    if (file.size > MAX_FILE_SIZE_BYTES) {
        const sizeMB = Math.round(file.size / (1024 * 1024))
        return `File too large (${sizeMB}MB). Maximum size is ${MAX_FILE_SIZE_DISPLAY}.`
    }

    // Check MIME type
    if (SUPPORTED_MIME_TYPES.includes(file.type.toLowerCase())) {
        return null
    }

    // Fallback: check extension
    const ext = file.name.split('.').pop()?.toLowerCase() || ''
    if (SUPPORTED_EXTENSIONS.includes(ext)) {
        return null
    }

    return `Unsupported file type. Please upload MP3, WAV, M4A, AAC, FLAC, MP4, MOV, WebM, OGG, or AVI.`
}

const TRANSCRIPT_REMOVED_MESSAGE =
    'The transcript was removed. Retry explicitly to create a new transcript; your audio has been kept.'
const CHECK_TRANSCRIPT_MESSAGE = 'Could not check the transcript. Try again; your audio has been kept.'
const TOO_MANY_STARTS_MESSAGE = 'Too many transcriptions were started. Try again later.'
const START_FAILED_MESSAGE = "Couldn't start transcription."
const STORED_UNCONFIRMED_MESSAGE = 'Could not check the saved audio. Your audio is kept. Retry the upload.'
const LINK_UNCONFIRMED_MESSAGE = 'The media link could not be confirmed. Retry to check the same transcript.'

/** Null when the error isn't ours to show: its text is a browser's or a server's. */
function messageForPerson(error: unknown): string | null {
    if (error instanceof CaptureError) return error.message
    return error instanceof Error && error.message === SIGN_IN_UNCONFIRMED_MESSAGE ? error.message : null
}

/** The server may replace the original with its job's prepared M4A. */
function isOwnLinkedMedia(key: string, originalPath: string, userId: string, transcriptId: string): boolean {
    const prefix = `${userId}/${transcriptId}/`
    return key === originalPath || (key.startsWith(prefix) &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.m4a$/i.test(key.slice(prefix.length)))
}

/**
 * A capture intent always replays the same start key. An errored job needs
 * a new, explicit Transcribe action in the library.
 */
async function dispatchStart(
    transcriptId: string,
    uploadIntentId: string,
    signal: AbortSignal | undefined,
    userId: string,
    onDispatch: () => void
): Promise<Response> {
    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
    }
    headers['x-idempotency-key'] = `start:${uploadIntentId}`

    return accountBoundFetch(`/api/transcripts/${transcriptId}/start`, {
        method: 'POST',
        headers,
        signal,
    }, userId, onDispatch)
}

/**
 * Shared upload/transcription pipeline used by both upload capture and
 * in-browser recording capture. UI callers can subscribe to coarse progress
 * updates without coupling the pipeline to React state.
 */
export async function runCaptureUpload(
    file: File,
    title: string,
    keyTerms: string[],
    options: CaptureUploadOptions
): Promise<CaptureUploadResult> {
    const userId = options.userId
    const context = options.submission ?? createCaptureSubmission(userId, options.uploadIntentId, file, 'recording')
    if (!options.uploadIntentId || context.userId !== userId || context.uploadIntentId !== options.uploadIntentId ||
        context.abandoned || context.active) {
        return { kind: 'failure', message: 'This upload is no longer available or is already running.' }
    }
    if (context.file !== file && context.source === 'file') {
        return { kind: 'failure', message: 'Select this file as a new submission before uploading.' }
    }
    if (context.file !== file) {
        cancelSubmissionTransfer(context)
        context.file = file
    }
    context.active = true
    const controller = new AbortController()
    context.controller = controller
    const cancel = () => controller.abort()
    options.signal?.addEventListener('abort', cancel, { once: true })
    if (options.signal?.aborted) controller.abort()
    let signal: AbortSignal | undefined = controller.signal
    const supabase = createClientForUser(userId)
    let transcriptId = context.canonical?.id ?? null
    let storagePath = context.canonical?.path ?? null
    let canonicalTitle: string | null | undefined
    let didLinkMediaToTranscript = false
    let observedLinkedMedia = false
    let didDispatchStartRequest = false
    let didReceiveStartResponse = false
    const check = () => {
        signal?.throwIfAborted()
        if (context.abandoned) throw new DOMException('Upload canceled.', 'AbortError')
    }
    const readCanonical = (id: string) => withCaptureConnection(async requestSignal => {
        await getAccessToken(userId)
        const result = await supabase.from('transcripts').select('id,user_id,source_object_key,project_id,title,upload_intent_id')
            .eq('id', id).abortSignal(requestSignal).maybeSingle()
        if (isAccountChangedError(result.error)) throw new AccountChangedError()
        return result
    }, signal)
    /** Whether an earlier attempt stored this capture already, as long as this copy or longer. */
    const isStored = async (path: string) => {
        const { data, error } = await withCaptureConnection(async () => {
            await getAccessToken(userId)
            return supabase.storage.from(MEDIA_BUCKET).info(path)
        }, signal)
        if (!error && Number.isSafeInteger(data.size)) return data.size! >= file.size
        if (isAccountChangedError(error)) throw new AccountChangedError()
        if (error && isMissingStorageObjectError(error)) return false
        throw Object.assign(new CaptureError(STORED_UNCONFIRMED_MESSAGE), { cause: error })
    }
    const clearCanonical = () => {
        cancelSubmissionTransfer(context)
        context.canonical = undefined
        context.warning = undefined
        context.createMayExist = false
        context.linkingBegan = false
        if (context.source === 'file') context.uploadIntentId = randomUuid()
    }
    const sweepGoneCanonical = async (): Promise<never> => {
        // A confirmed gone row cannot acquire a late link. Sweep only its old
        // folder under the original owner, then clear for the next explicit Retry.
        let swept = true
        try { await withCaptureDeadline(() => deleteTranscriptRequest(transcriptId!, userId)) }
        catch { swept = false }
        clearCanonical()
        throw new CaptureError(TRANSCRIPT_REMOVED_MESSAGE + (swept ? '' : ' Uploaded media cleanup could not be confirmed.'))
    }
    const observeLink = (key: string | null) => {
        if (key) {
            context.linkingBegan = true
            observedLinkedMedia = true
        }
        return key
    }
    const metadata = context.metadata ??= {
        title, keyTerms: [...keyTerms], projectId: options.projectId, meetingDate: options.meetingDate,
        transcriptionOptions: options.transcriptionOptions,
    }
    try {
        check()
        if (context.termination) {
            await withCaptureDeadline(() => context.termination!, signal, 3000).catch(error => {
                if (signal?.aborted) throw error
            })
            check()
        }
        const validationError = validateFile(file)
        if (validationError) return { kind: 'validation_error', message: validationError }
        throwIfCaptureOffline()
        options.onProgress?.('creating')
        let linkedKey: string | null = null
        let isNew = false
        if (!context.canonical) {
            const createController = new AbortController()
            const cancelSignal = signal
            const earlierCreateMayExist = context.createMayExist
            let createDispatched = false
            const cancelCreate = () => {
                // Explicit file abandonment detaches the UI, but a dispatched
                // create must answer so its own row can be cleaned up. Keep the
                // request's offline handling and independent 60s deadline intact.
                if (context.source !== 'file' || !context.cleanupRequested || !createDispatched) {
                    createController.abort()
                }
            }
            cancelSignal?.addEventListener('abort', cancelCreate, { once: true })
            if (cancelSignal?.aborted) cancelCreate()
            const createData = await withCaptureConnection(async requestSignal => {
                const response = await accountBoundFetch('/api/transcripts', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: requestSignal,
                    body: JSON.stringify({
                        title: metadata.title || fitTranscriptTitle(file.name), filename: file.name,
                        key_terms: metadata.keyTerms.length ? metadata.keyTerms : undefined,
                        upload_intent_id: context.uploadIntentId,
                        capture_source: context.source,
                        ...(metadata.projectId ? { project_id: metadata.projectId } : {}),
                        ...(metadata.meetingDate ? { meeting_date: metadata.meetingDate } : {}),
                        ...(metadata.transcriptionOptions ? { transcription_options: metadata.transcriptionOptions } : {}),
                    }),
                }, userId, () => {
                    createDispatched = true
                    context.createMayExist = true
                    options.onSubmissionChange?.()
                })
                const data = await response.json().catch(() => ({}))
                if (!response.ok) {
                    // Server/timeout responses can follow a committed insert. Only
                    // definite pre-write refusals unlock submitted metadata,
                    // and cannot disprove an earlier ambiguous insert.
                    if (!earlierCreateMayExist && [400, 401, 403, 404, 413, 422].includes(response.status)) context.createMayExist = false
                    throw new Error(`Create answered ${response.status}: ${data?.error ?? 'no message'}`)
                }
                if (!data?.transcript?.id || !data?.storagePath) {
                    throw new Error(`Create answered ${response.status} without a transcript`)
                }
                return data
            }, createController.signal, 60_000, false).finally(() => {
                cancelSignal?.removeEventListener('abort', cancelCreate)
            }) // Recording Cancel still aborts its transport and observes a late response.
            transcriptId = createData?.transcript?.id ?? null
            storagePath = createData?.storagePath ?? null
            if (!transcriptId || !storagePath || storagePath !== getMediaPath(userId, transcriptId, file.name)) {
                throw new Error('Transcript creation returned an unexpected upload destination.')
            }
            const warning = CreateTranscriptWarningSchema.safeParse(createData.warning)
            if (warning.success) context.warning = warning.data
            context.canonical = { id: transcriptId, path: storagePath,
                pageOwned: context.source === 'file' || createData.deduped !== true }
            linkedKey = observeLink(createData.sourceObjectKey ?? null)
            isNew = createData.deduped === false
        }
        transcriptId = context.canonical!.id
        storagePath = context.canonical!.path
        // Also recheck immediately before first transfer: another action may have linked it.
        if (!linkedKey) {
            const { data: row, error } = await readCanonical(transcriptId)
            if (error) { if (isAccountChangedError(error)) throw new AccountChangedError(); throw new CaptureError(CHECK_TRANSCRIPT_MESSAGE) }
            if (!row) return await sweepGoneCanonical()
            if (row.id !== transcriptId || row.user_id !== userId || row.upload_intent_id !== context.uploadIntentId ||
                storagePath !== getMediaPath(userId, transcriptId, file.name)) throw new AccountChangedError()
            linkedKey = observeLink(row.source_object_key)
            canonicalTitle = row.title
            if (metadata.projectId && row.project_id === null) context.warning = 'project_missing'
        }
        if (linkedKey && !isOwnLinkedMedia(linkedKey, storagePath, userId, transcriptId)) throw new CaptureError('This transcript already has different media. No audio was overwritten.')
        if (linkedKey) {
            didLinkMediaToTranscript = true
            check() // Accepted Cancel during create must not dispatch start.
            signal = undefined
        } else {
            check()
            // A recording recovered after a crash can be shorter than the copy
            // already stored under this name: never upload over a longer one.
            if (!isNew && await isStored(storagePath)) {
                context.transfer = undefined
            } else {
                options.onProgress?.('uploading')
                options.onTransferPhase?.(file.size <= RESUMABLE_UPLOAD_THRESHOLD_BYTES ? 'single_transfer' : 'uploading')
                await transferToStorage(supabase, storagePath, file, {
                    userId, contentType: getMimeType(file), upsert: true, signal,
                    onProgress: options.onUploadBytes, context,
                    // Fresh TUS after expired/missing completion also rechecks the row.
                    beforeFreshTransfer: async () => {
                        const { data: row, error } = await readCanonical(transcriptId!)
                        if (error) throw new CaptureError(CHECK_TRANSCRIPT_MESSAGE)
                        if (!row) throw new TransferDestinationError('gone')
                        observeLink(row.source_object_key)
                        if (row.id !== transcriptId || row.user_id !== userId || row.upload_intent_id !== context.uploadIntentId) {
                            throw new TransferDestinationError('changed')
                        }
                        if (row.source_object_key !== null) throw new TransferDestinationError('linked')
                    },
                }).catch(async error => {
                    if (error instanceof TransferDestinationError && error.reason === 'gone') return await sweepGoneCanonical()
                    throw error
                })
            }
            check()
            throwIfCaptureOffline()
            signal = undefined // Link/start own deadlines, no user cancellation beyond here.
            context.linkingBegan = true
            options.onTransferPhase?.('linking')
            // The recovered title replaces only the title read before the
            // upload; a rename made since is kept. A left-out argument is null.
            const recoveredTitle = options.recoveredTitle !== undefined && options.recoveredTitle !== canonicalTitle
                ? { p_title: options.recoveredTitle, ...(canonicalTitle != null ? { p_expected_title: canonicalTitle } : {}) }
                : {}
            const { error: linkError } = await withCaptureConnection(requestSignal =>
                supabase.rpc('link_transcript_source', { p_transcript_id: transcriptId!, p_key: storagePath!, ...recoveredTitle })
                    .abortSignal(requestSignal)
            ).catch(error => ({ error }))
            if (linkError) {
                if (isAccountChangedError(linkError)) throw new AccountChangedError()
                const rejection = classifyProjectLinkWriteRejection(linkError)
                if (rejection === 'deleting') throw new CaptureError(mapProjectWriteError(linkError))
                const { data: reconciled, error } = await readCanonical(transcriptId)
                if (error) throw new CaptureError(linkError instanceof CaptureTimeoutError
                    ? `${linkError.message} ${LINK_UNCONFIRMED_MESSAGE}` : LINK_UNCONFIRMED_MESSAGE)
                if (!reconciled) return await sweepGoneCanonical()
                observeLink(reconciled.source_object_key)
                if (!reconciled.source_object_key ||
                    !isOwnLinkedMedia(reconciled.source_object_key, storagePath, userId, transcriptId)) {
                    throw new CaptureError(linkError instanceof CaptureTimeoutError
                        ? `${linkError.message} ${LINK_UNCONFIRMED_MESSAGE}` : LINK_UNCONFIRMED_MESSAGE)
                }
            }
            didLinkMediaToTranscript = true
        }
        options.onTransferPhase?.('starting')
        options.onProgress?.('starting')
        await withCaptureConnection(async requestSignal => {
            const response = await dispatchStart(transcriptId!, context.uploadIntentId, requestSignal, userId,
                () => { didDispatchStartRequest = true })
            didReceiveStartResponse = true
            // Success is established by the HTTP status; its body is not needed.
            if (!response.ok) {
                const data = await response.json().catch(() => ({}))
                console.error('[capture] Start refused:', response.status, data?.error)
                throw new CaptureError(response.status === 429 ? TOO_MANY_STARTS_MESSAGE : START_FAILED_MESSAGE)
            }
        })
        options.onProgress?.('done')
        return { kind: 'success', transcriptId, outcome: 'started', warning: context.warning }
    } catch (error) {
        if (!context.canonical && !context.createMayExist) context.metadata = undefined
        const accountChanged = isAccountChangedError(error)
        const canceled = !(error instanceof CaptureTimeoutError) &&
            (signal?.aborted || (error as { name?: string })?.name === 'AbortError')
        const ownMessage = accountChanged ? ACCOUNT_CHANGED_MESSAGE : canceled ? 'Upload canceled.' : messageForPerson(error)
        const cause = error instanceof Error ? error.cause : undefined
        if (ownMessage === null || cause) console.error('[capture] Upload failed:', cause ?? error)
        const message = ownMessage ?? (didLinkMediaToTranscript ? START_FAILED_MESSAGE : CAPTURE_TRANSFER_FAILED_MESSAGE)
        if (transcriptId && didLinkMediaToTranscript) {
            const outcome = didDispatchStartRequest && (!didReceiveStartResponse || error instanceof CaptureTimeoutError)
                ? 'saved_status_unknown' : 'saved_needs_retry'
            return { kind: 'success', transcriptId, outcome, warning: context.warning,
                message: `${error instanceof CaptureOfflineError ? "You're offline." : message} Your audio was saved. ${outcome === 'saved_status_unknown'
                    ? 'Transcription status is unknown; check Transcripts before retrying.'
                    : 'Retry transcription from the Transcripts page.'}` }
        }
        // A timed-out link may still commit after reconciliation. Keep its
        // deletion guard, but make the remaining remote cleanup explicit.
        const cleanupGuidance = !accountChanged && !observedLinkedMedia && transcriptId && context.linkingBegan
            ? ' If you discard this audio, the upload may remain in Library. Delete that transcript in Library to remove its uploaded audio.'
            : ''
        return { kind: 'failure', message: message + cleanupGuidance }
    } finally {
        options.signal?.removeEventListener('abort', cancel)
        context.active = false
        if (context.controller === controller) context.controller = undefined
        options.onSubmissionChange?.()
        if (context.cleanupRequested) abandonCaptureSubmission(context)
    }
}

export { validateFile, SUPPORTED_EXTENSIONS, MAX_FILE_SIZE_BYTES }
