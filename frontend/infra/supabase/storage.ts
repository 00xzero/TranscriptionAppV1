/**
 * Media links and file removal in Supabase Storage. Server code: it reads
 * deployment settings. What the browser needs too is in storage-files.ts.
 */

import type { DbClient } from '@/infra/supabase/types'
import { getPublicBaseUrl } from '@/infra/public-url'
import { isMissingStorageObjectError, MEDIA_BUCKET } from '@/infra/supabase/storage-files'

/**
 * Generate a signed download URL for an object in a private bucket.
 * Defaults to the 'media' bucket for backwards-compatible call sites.
 */
export async function getSignedMediaUrl(
    supabase: DbClient,
    path: string,
    expiresIn: number = 3600,
    bucket: string = MEDIA_BUCKET
): Promise<{ url: string; error: null } | { url: null; error: string }> {
    const { data, error } = await supabase.storage
        .from(bucket)
        .createSignedUrl(path, expiresIn)

    if (error) {
        console.error(`[storage] Signed URL error (bucket=${bucket}):`, error)
        return { url: null, error: error.message }
    }

    return { url: data.signedUrl, error: null }
}

/**
 * In Docker dev, signed URLs may use `host.docker.internal`, which the browser
 * can't resolve. Rewrite to localhost. No-op in production.
 */
export function localizeSignedUrl(signedUrl: string): string {
    if (process.env.NODE_ENV === 'production') return signedUrl
    if (!signedUrl.includes('host.docker.internal')) return signedUrl
    return signedUrl.replace('host.docker.internal', 'localhost')
}

/**
 * Get a media URL the transcription engine can fetch — applies proxy/rewrite env logic.
 * (The settings still carry Deepgram's name: it was the first engine.)
 *
 * Encapsulates deployment-specific transformations so core code stays env-agnostic:
 * - DEEPGRAM_USE_PROXY=true → the signed URL on the app's own address, which next.config.mjs
 *   forwards to Storage (local dev, single ngrok tunnel)
 * - DEEPGRAM_STORAGE_URL set → base URL replacement (alternative local dev setup)
 * - Neither → return the signed URL as-is
 *
 * @param supabase - Supabase client instance (server-side or admin)
 * @param objectKey - Storage path (from transcript.source_object_key)
 * @returns Ready-to-use URL string, or error on failure
 */
export async function getMediaUrlForEngine(
    supabase: DbClient,
    objectKey: string
): Promise<{ url: string; error: null } | { url: null; error: string }> {
    const signedUrlResult = await getSignedMediaUrl(supabase, objectKey)
    if (signedUrlResult.error || !signedUrlResult.url) {
        return { url: null, error: signedUrlResult.error ?? 'Failed to generate signed URL' }
    }

    let mediaUrl = signedUrlResult.url

    if (process.env.DEEPGRAM_USE_PROXY === 'true') {
        const { pathname, search } = new URL(mediaUrl)
        mediaUrl = `${getPublicBaseUrl() ?? 'http://localhost:3000'}${pathname}${search}`
        console.log(`[storage] Using media proxy for the engine (path: ${objectKey})`)
    } else if (process.env.DEEPGRAM_STORAGE_URL) {
        const localStoragePrefix = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
        if (localStoragePrefix && mediaUrl.includes(localStoragePrefix)) {
            mediaUrl = mediaUrl.replace(localStoragePrefix, process.env.DEEPGRAM_STORAGE_URL)
            console.log(`[storage] Replaced media URL base for the engine: ${process.env.DEEPGRAM_STORAGE_URL}`)
        }
    }

    return { url: mediaUrl, error: null }
}

export async function removeStorageObjectsBatched(
    supabase: DbClient,
    verificationSupabase: DbClient,
    bucket: string,
    keys: string[],
    ownerId: string,
    batchSize = 100
): Promise<{ removed: number; failed: string[] }> {
    if (!Number.isInteger(batchSize) || batchSize < 1) {
        throw new RangeError('batchSize must be a positive integer')
    }

    let removed = 0
    const failed: string[] = []
    const uniqueKeys = [...new Set(keys.filter(Boolean))]
    const storage = supabase.storage.from(bucket)
    const verificationStorage = verificationSupabase.storage.from(bucket)

    for (let offset = 0; offset < uniqueKeys.length; offset += batchSize) {
        const batch = uniqueKeys.slice(offset, offset + batchSize)
        const trustedBatch = batch.filter((key) => key.startsWith(`${ownerId}/`))
        failed.push(...batch.filter((key) => !key.startsWith(`${ownerId}/`)))
        if (trustedBatch.length === 0) continue

        const { data, error } = await storage.remove(trustedBatch)
        if (error && !isMissingStorageObjectError(error)) {
            failed.push(...trustedBatch)
            continue
        }

        const requested = new Set(trustedBatch)
        const confirmedRemoved = new Set(
            (data ?? [])
                .map((object) => object.name)
                .filter((name): name is string => requested.has(name))
        )
        removed += confirmedRemoved.size

        const omitted = trustedBatch.filter((key) => !confirmedRemoved.has(key))
        for (let verificationOffset = 0; verificationOffset < omitted.length; verificationOffset += 8) {
            const verificationBatch = omitted.slice(verificationOffset, verificationOffset + 8)
            const verificationResults = await Promise.all(
                verificationBatch.map(async (key) => {
                    try {
                        // The authenticated client may report NoSuchKey for an
                        // RLS-hidden object. Verify absence through the trusted
                        // server client before allowing database deletion.
                        const verification = await verificationStorage.info(key)
                        return verification.error && isMissingStorageObjectError(verification.error)
                            ? null
                            : key
                    } catch {
                        return key
                    }
                })
            )
            failed.push(
                ...verificationResults.filter((key): key is string => key !== null)
            )
        }
    }

    return { removed, failed }
}
