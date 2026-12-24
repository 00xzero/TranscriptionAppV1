/**
 * Which files we keep in Supabase Storage, and where. Safe in the browser:
 * only names, limits and paths, no network and no server settings.
 *
 * Storage path convention: {user_id}/{transcript_id}/{filename}
 * Bucket: 'media' (private, 500 MB uploads - NEXT_PUBLIC_MAX_FILE_SIZE_MB sets the app's limit)
 */

export const MEDIA_BUCKET = 'media'
export const WAVEFORM_BUCKET = 'waveforms'
// Server-only: the transcription engine's result per job, gzipped. Read and written by the
// admin client alone (transcription-results.server.ts).
export const RESULTS_BUCKET = 'transcription-results'

// Maximum upload size, from NEXT_PUBLIC_MAX_FILE_SIZE_MB, which must not exceed
// the project's global upload limit (Storage Settings) or the media bucket's
// 500 MB. Unset, 50 MB, the Free plan's global limit, so an unconfigured
// deploy doesn't accept a file that storage then refuses.
export const MAX_FILE_SIZE_BYTES = (() => {
    const mbFromEnv = parseInt(process.env.NEXT_PUBLIC_MAX_FILE_SIZE_MB || '50', 10)
    return mbFromEnv * 1024 * 1024
})()

// Human-readable size for display
export const MAX_FILE_SIZE_DISPLAY = (() => {
    const mb = parseInt(process.env.NEXT_PUBLIC_MAX_FILE_SIZE_MB || '50', 10)
    if (mb >= 1024) {
        return `${(mb / 1024).toFixed(1)}GB`
    }
    return `${mb}MB`
})()

/**
 * Build the storage path for a media file.
 */
export function getMediaPath(userId: string, transcriptId: string, filename: string): string {
    // Sanitize filename: remove path separators, limit length
    const sanitized = filename
        .replace(/[/\\]/g, '_')
        .replace(/[^a-zA-Z0-9._-]/g, '_')
        .slice(0, 200)

    return `${userId}/${transcriptId}/${sanitized || 'media'}`
}

/**
 * Build the storage path for a job's engine result. One file per job, written
 * once: a redelivered webhook keeps the file already there, and a new
 * transcription run gets its own.
 */
export function getTranscriptionResultPath(userId: string, transcriptId: string, jobId: string): string {
    return `${userId}/${transcriptId}/${jobId}.json.gz`
}

type StorageError = {
    message?: string
    error?: string
    code?: string
    statusCode?: string
}

export function isMissingStorageObjectError(error: StorageError): boolean {
    const errorName = error.error?.toLowerCase() ?? ''
    const code = error.code?.toLowerCase() ?? ''
    const message = error.message?.toLowerCase() ?? ''

    return (
        code === 'nosuchkey' ||
        errorName === 'nosuchkey' ||
        errorName === 'no such key' ||
        (error.statusCode === '404' && message === 'object not found')
    )
}
