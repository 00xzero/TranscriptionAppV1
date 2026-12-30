/**
 * Transcription engines' results in the transcription-results bucket, one gzipped file per
 * job at {user_id}/{transcript_id}/{job_id}.json.gz.
 *
 * Server-only: uses node:zlib, and the bucket has no user policies, so every
 * call takes the admin client. Never import this from browser code;
 * storage-files.ts holds the bucket name and path helper that both sides share.
 */
import { gunzipSync, gzipSync } from 'node:zlib'
import type { DbClient } from '@/infra/supabase/types'
import { isMissingStorageObjectError, RESULTS_BUCKET } from '@/infra/supabase/storage-files'

/**
 * Store the result exactly as the engine sent it, once: a file already at the
 * job's key is a valid result of the same request, so it is kept, and no
 * reader ever meets a file being replaced.
 */
export async function uploadTranscriptionResult(
    admin: DbClient,
    path: string,
    rawJson: string
): Promise<void> {
    const { error } = await admin.storage
        .from(RESULTS_BUCKET)
        .upload(path, gzipSync(Buffer.from(rawJson, 'utf8')), { contentType: 'application/gzip', upsert: false })
    if (error && !isAlreadyStored(error)) {
        throw new Error(`Failed to store engine result: ${error.message}`)
    }
}

/** Storage answers HTTP 400 with its own code 409 when the key is taken. */
function isAlreadyStored(error: object): boolean {
    return 'statusCode' in error && String(error.statusCode) === '409'
}

/** Whether there is a result at this key. Throws when Storage can't say. */
export async function hasTranscriptionResult(admin: DbClient, path: string): Promise<boolean> {
    const { error } = await admin.storage.from(RESULTS_BUCKET).info(path)
    if (!error) return true
    if (isMissingStorageObjectError(error)) return false
    throw new Error(`Failed to look for engine result ${path}: ${error.message}`)
}

/** Read a stored result back as the JSON text the engine sent. */
export async function downloadTranscriptionResult(
    admin: DbClient,
    path: string
): Promise<string> {
    const { data, error } = await admin.storage.from(RESULTS_BUCKET).download(path)
    if (error || !data) {
        throw new Error(`Failed to load engine result: ${error?.message ?? 'empty download'}`)
    }
    return gunzipSync(Buffer.from(await data.arrayBuffer())).toString('utf8')
}

/**
 * Remove a response whose job is gone (a path with no file is fine). Throws when
 * the removal fails, so its caller retries: logging alone would leave the file
 * behind while reporting it cleaned up.
 */
export async function removeTranscriptionResult(
    admin: DbClient,
    path: string,
    context: string
): Promise<void> {
    const { error } = await admin.storage.from(RESULTS_BUCKET).remove([path])
    if (error) {
        console.error(`[${context}] Failed to remove orphaned engine result ${path}:`, error)
        throw new Error(`Failed to remove engine result ${path}: ${error.message}`)
    }
}
