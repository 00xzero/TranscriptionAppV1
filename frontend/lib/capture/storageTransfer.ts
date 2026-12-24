import { CaptureError } from './captureError'
import { CaptureOfflineError, isCaptureOffline, throwIfCaptureOffline, withCaptureConnection } from './connection'
import { Upload, type HttpRequest, type HttpResponse } from 'tus-js-client'
import type { createClient } from '@/infra/supabase/client'
import { MEDIA_BUCKET, isMissingStorageObjectError } from '@/infra/supabase/storage-files'
import { getAccessToken } from '@/infra/workos/access-token'
import { AccountChangedError, isAccountChangedError } from '@/lib/auth/account-boundary'
import { withCaptureDeadline, CaptureTimeoutError } from './requestDeadline'
import type { CaptureSubmission } from './submission'

type BrowserSupabaseClient = ReturnType<typeof createClient>
export const RESUMABLE_UPLOAD_THRESHOLD_BYTES = 6 * 1024 * 1024
const TUS_CHUNK_SIZE_BYTES = 6 * 1024 * 1024
const RETRY_DELAYS = [0, 1000, 3000, 5000]
const STORAGE_LIMIT_MESSAGE = 'Upload failed: this file is larger than storage accepts.'
export const CAPTURE_TRANSFER_FAILED_MESSAGE = 'The upload failed. Your audio is kept. Retry the upload.'
export const TUS_INACTIVITY_MS = 120_000

export interface TransferHandle {
  file: File
  userId: string
  endpoint: string
  bucket: string
  path: string
  contentType: string
  upsert: boolean
  url?: string
  terminate: () => Promise<void>
}

export interface TransferOptions {
  userId: string
  contentType: string
  upsert: boolean
  signal?: AbortSignal
  onProgress?: (sentBytes: number, totalBytes: number) => void
  context?: CaptureSubmission
  beforeFreshTransfer?: () => Promise<void>
}

/** A confirmed destination refusal must bypass TUS's network retry policy. */
export class TransferDestinationError extends CaptureError {
  constructor(readonly reason: 'gone' | 'linked' | 'changed') {
    super(reason === 'gone' ? 'The transcript was removed.' : reason === 'linked'
      ? 'This transcript already has saved media. No audio was overwritten.'
      : 'The upload destination changed. No audio was overwritten.')
    this.name = 'TransferDestinationError'
  }
}

function destinationRefusal(error: unknown): TransferDestinationError | undefined {
  const seen = new Set<unknown>()
  while (error && typeof error === 'object' && !seen.has(error)) {
    if (error instanceof TransferDestinationError) return error
    seen.add(error)
    error = 'causingError' in error ? error.causingError : undefined
  }
}

class TransferError extends CaptureError {
  constructor(message: string, readonly status?: number, cause?: unknown) { super(message); this.cause = cause }
}

function wait(milliseconds: number, signal?: AbortSignal): Promise<void> {
  if (milliseconds === 0) { signal?.throwIfAborted(); return Promise.resolve() }
  return new Promise((resolve, reject) => {
    const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', cancel); if (typeof window !== 'undefined') window.removeEventListener('offline', offline) }
    const cancel = () => { cleanup(); reject(new DOMException('Upload canceled.', 'AbortError')) }
    const offline = () => { cleanup(); reject(new CaptureOfflineError()) }
    const timer = setTimeout(() => { cleanup(); resolve() }, milliseconds)
    if (isCaptureOffline()) { offline(); return }
    if (signal?.aborted) { cancel(); return }
    signal?.addEventListener('abort', cancel, { once: true })
    if (typeof window !== 'undefined') window.addEventListener('offline', offline)
  })
}

/** For a File, the Storage client sends the File's own type and ignores `contentType`. */
function withContentType(file: File, contentType: string): File {
  return file.type === contentType ? file
    : new File([file], file.name, { type: contentType, lastModified: file.lastModified })
}

/** Single PUT deliberately has neither an app timeout nor in-flight cancellation. */
export async function transferToStorage(supabase: BrowserSupabaseClient, storagePath: string,
  file: File, options: TransferOptions): Promise<void> {
  options.signal?.throwIfAborted()
  throwIfCaptureOffline()
  if (file.size <= RESUMABLE_UPLOAD_THRESHOLD_BYTES) {
    try {
      const { error } = await supabase.storage.from(MEDIA_BUCKET).upload(storagePath, withContentType(file, options.contentType), {
        contentType: options.contentType, upsert: options.upsert,
      })
      if (error) throw error
    } catch (error) {
      if (isAccountChangedError(error)) throw error
      throwIfCaptureOffline()
      const status = error && typeof error === 'object'
        ? 'status' in error ? Number(error.status) : 'statusCode' in error ? Number(error.statusCode) : undefined
        : undefined
      throw new TransferError(status === 413 ? STORAGE_LIMIT_MESSAGE : CAPTURE_TRANSFER_FAILED_MESSAGE, status, error)
    }
    if (!options.signal?.aborted) options.onProgress?.(file.size, file.size)
    return
  }
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!supabaseUrl || !anonKey) throw new Error('Upload failed: missing Supabase configuration')
  const endpoint = storageResumableEndpoint(supabaseUrl)
  let handle = options.context?.transfer
  if (handle && (handle.file !== file || handle.userId !== options.userId || handle.endpoint !== endpoint ||
      handle.bucket !== MEDIA_BUCKET || handle.path !== storagePath || handle.contentType !== options.contentType ||
      handle.upsert !== options.upsert)) {
    // Source reconstruction may replace an own unlinked object, never resume its old File.
    await withCaptureDeadline(() => handle!.terminate(), undefined, 3000).catch(() => {})
    handle = undefined
  }
  handle ??= { file, userId: options.userId, endpoint, bucket: MEDIA_BUCKET, path: storagePath,
    contentType: options.contentType, upsert: options.upsert, terminate: async () => {} }
  if (options.context) options.context.transfer = handle
  const current = handle
  let retries = 0
  let acceptedOffset = 0
  let offsetAtLastRetry = 0
  const consumeRetry = () => {
    if (acceptedOffset > offsetAtLastRetry) retries = 0
    offsetAtLastRetry = acceptedOffset
    if (retries >= RETRY_DELAYS.length) return false
    retries++
    return true
  }
  let restarts = 0
  let highWater = 0
  try {
    for (;;) {
      options.signal?.throwIfAborted()
      try {
        if (!await withCaptureConnection(() => getAccessToken(options.userId), options.signal)) throw new Error('Upload failed: no active session for resumable upload')
        options.signal?.throwIfAborted()
        await runTusAttempt(current, anonKey, options, consumeRetry,
          offset => { acceptedOffset = Math.max(acceptedOffset, offset) }, (sent, total) => {
          if (sent > highWater) { highWater = sent; options.onProgress?.(sent, total) }
        })
        options.signal?.throwIfAborted()
        if (options.context?.transfer === current) options.context.transfer = undefined
        options.onProgress?.(file.size, file.size)
        return
      } catch (error) {
        if (options.signal?.aborted || isAccountChangedError(error)) {
          if (options.context?.transfer === current) options.context.transfer = undefined
          throw error
        }
        const missing = error instanceof TransferError && (error.status === 404 || error.status === 410)
        if (missing && restarts++ === 0) {
          current.url = undefined
          acceptedOffset = 0
          offsetAtLastRetry = 0
          await options.beforeFreshTransfer?.()
          continue
        }
        if (error instanceof CaptureTimeoutError && consumeRetry()) {
          const delay = RETRY_DELAYS[retries - 1]
          await wait(delay, options.signal)
          continue // New client uses retained URL, forcing HEAD without endpoint.
        }
        throw error
      }
    }
  } finally {
    // Caller Cancel can interrupt token preflight or backoff, before any new
    // client owns the abort listener. Retire only this transfer; offline keeps it.
    if (options.signal?.aborted) {
      if (options.context?.transfer === current) options.context.transfer = undefined
      const termination = current.terminate()
      if (options.context) options.context.termination = termination
      // Cancel settles now; the next attempt and row cleanup own the wait.
    }
  }

  async function verifyObject(): Promise<void> {
    const deadline = Date.now() + 3000
    for (const delay of [0, 250, 500, 1000]) {
      await wait(delay, options.signal)
      const remaining = deadline - Date.now()
      if (remaining <= 0) throw new CaptureTimeoutError()
      const { data, error } = await withCaptureConnection(() =>
        supabase.storage.from(MEDIA_BUCKET).info(storagePath), options.signal, remaining)
      if (!error) {
        if (data?.size !== file.size) {
          current.url = undefined // This upload can never match: the next Retry starts a fresh one.
          throw new TransferError('The saved object size differs from this recording. No media was linked.')
        }
        return
      }
      if (isAccountChangedError(error)) throw new AccountChangedError()
      if (!isMissingStorageObjectError(error)) throw new TransferError('Could not confirm the saved audio. Your audio is kept. Retry the upload.', undefined, error)
    }
    // TUS can report complete after onUploadFinish failed to commit Storage metadata.
    throw new TransferError('The completed upload has no saved object.', 404)
  }

  function runTusAttempt(h: TransferHandle, key: string, opts: TransferOptions,
    canRetry: () => boolean, accepted: (offset: number) => void, progress: (sent: number, total: number) => void): Promise<void> {
    return new Promise((resolve, reject) => {
      let settled = false
      let verifying = false
      let lastSuccessfulMethod: string | undefined
      let watchdog: ReturnType<typeof setTimeout> | undefined
      const finish = (error?: unknown) => {
        if (settled) return
        settled = true
        clearTimeout(watchdog)
        opts.signal?.removeEventListener('abort', cancel)
        if (typeof window !== 'undefined') window.removeEventListener('offline', offline)
        if (error !== undefined) reject(error)
        else resolve()
      }
      const activity = () => {
        clearTimeout(watchdog)
        if (!settled && !verifying) watchdog = setTimeout(() => {
          finish(new CaptureTimeoutError())
          void upload.abort(false).catch(() => {})
        }, TUS_INACTIVITY_MS)
      }
      const offline = () => {
        finish(new CaptureOfflineError())
        void upload.abort(false).catch(() => {})
      }
      const cancel = () => {
        finish(new DOMException('Upload canceled.', 'AbortError'))
        const termination = h.terminate()
        if (opts.context) opts.context.termination = termination
      }
      const upload = new Upload(file, {
        endpoint: h.url ? null : endpoint,
        uploadUrl: h.url ?? null,
        chunkSize: TUS_CHUNK_SIZE_BYTES,
        retryDelays: RETRY_DELAYS,
        storeFingerprintForResuming: false,
        removeFingerprintOnSuccess: true,
        uploadDataDuringCreation: true,
        headers: { apikey: key, 'x-upsert': String(opts.upsert) },
        metadata: { bucketName: MEDIA_BUCKET, objectName: storagePath,
          contentType: opts.contentType, cacheControl: '3600' },
        onUploadUrlAvailable: () => {
          if (settled) return
          const url = upload.url
          if (!url || !isProjectUploadUrl(url, endpoint)) {
            finish(new TransferError('Storage returned an unexpected upload URL.'))
            void upload.abort(false).catch(() => {})
            return
          }
          h.url = url
          upload.options.endpoint = null // Also controls the client's automatic HEAD retry fallback.
        },
        onBeforeRequest: async (req: HttpRequest) => {
          if (settled && req.getMethod() !== 'DELETE') throw new DOMException('Upload canceled.', 'AbortError')
          if (req.getMethod() === 'POST' || req.getMethod() === 'PATCH') await opts.beforeFreshTransfer?.()
          const token = await getAccessToken(opts.userId)
          if (!token) throw new Error('Upload failed: no active session for resumable upload')
          if (req.getMethod() !== 'DELETE') {
            opts.signal?.throwIfAborted()
            if (settled) throw new DOMException('Upload canceled.', 'AbortError')
          }
          req.setHeader('authorization', `Bearer ${token}`)
        },
        onAfterResponse: (req: HttpRequest, response: HttpResponse) => {
          if (settled) return
          activity()
          if (response.getStatus() >= 200 && response.getStatus() < 300) {
            const offsetHeader = response.getHeader('Upload-Offset')
            const acceptedBytes = offsetHeader === null ? NaN : Number(offsetHeader)
            if (Number.isSafeInteger(acceptedBytes) && acceptedBytes >= 0 && acceptedBytes <= file.size) accepted(acceptedBytes)
            lastSuccessfulMethod = req.getMethod()
            if (lastSuccessfulMethod === 'HEAD') {
              const offset = Number(response.getHeader('Upload-Offset'))
              const length = Number(response.getHeader('Upload-Length'))
              if (!Number.isSafeInteger(offset) || offset < 0 || offset > file.size || length !== file.size) {
                h.url = undefined // Never resume this one again: the next Retry starts a fresh one.
                finish(new TransferError('Storage returned an invalid upload offset or length.'))
                void upload.abort(false).catch(() => {})
              }
            }
          }
        },
        onShouldRetry: error => {
          if (settled || opts.signal?.aborted || destinationRefusal(error) || isAccountChangedError(error) || isCaptureOffline()) return false
          const status = ('originalResponse' in error ? error.originalResponse?.getStatus() : undefined) ?? 0
          return (status === 0 || status >= 500 || status === 409 || status === 423) && canRetry()
        },
        onProgress: (sent: number, total: number) => {
          if (settled) return
          activity() // Raw resent-byte progress counts as activity even below display high-water.
          progress(Math.max(0, Math.min(sent, total - 1)), total)
        },
        onError: error => {
          const status = ('originalResponse' in error ? error.originalResponse?.getStatus() : undefined)
          finish(destinationRefusal(error) ?? (isAccountChangedError(error) ? new AccountChangedError() : isCaptureOffline() ? new CaptureOfflineError() : new TransferError(status === 413
            ? STORAGE_LIMIT_MESSAGE : CAPTURE_TRANSFER_FAILED_MESSAGE, status, error)))
        },
        onSuccess: () => {
          if (settled || verifying) return
          verifying = true
          clearTimeout(watchdog)
          // HEAD success is not proof that onUploadFinish committed the object row.
          const confirmed = lastSuccessfulMethod === 'PATCH' ? Promise.resolve() : verifyObject()
          void confirmed.then(() => finish(), error => finish(error))
        },
      })
      // Cancel reaches this from both the abort signal and the submission: one
      // termination, shared, so row cleanup waits for it to finish.
      let termination: Promise<void> | undefined
      h.terminate = () => {
        h.url = undefined
        if (!termination) {
          // The client keeps a URL we refused: never send it a request (or the token).
          const ownUrl = upload.url !== null && isProjectUploadUrl(upload.url, endpoint)
          const aborted = upload.abort(ownUrl).catch(() => {})
          termination = withCaptureDeadline(() => aborted, undefined, 3000).catch(() => {})
        }
        return termination
      }
      if (opts.signal?.aborted) { cancel(); return }
      opts.signal?.addEventListener('abort', cancel, { once: true })
      if (typeof window !== 'undefined') window.addEventListener('offline', offline)
      if (isCaptureOffline()) { offline(); return }
      activity()
      upload.start()
    })
  }
}

function storageResumableEndpoint(supabaseUrl: string): string {
    return `${resumableStorageOrigin(supabaseUrl)}/storage/v1/upload/resumable`
}

/**
 * For hosted Supabase projects, large uploads should target the direct storage
 * hostname (`<ref>.storage.supabase.co`) instead of the API gateway
 * (`<ref>.supabase.co`). Local dev, self-hosted, and custom domains are left
 * unchanged.
 */
function resumableStorageOrigin(supabaseUrl: string): string {
    const trimmedUrl = supabaseUrl.replace(/\/+$/, '')

    try {
        const url = new URL(trimmedUrl)
        const match = url.hostname.match(/^([a-z0-9]+)\.supabase\.co$/i)
        if (match) {
            url.hostname = `${match[1]}.storage.supabase.co`
        }
        return url.origin
    } catch {
        return trimmedUrl
    }
}

/** Supabase can return either known hostname for this same project. */
function isProjectUploadUrl(value: string, endpoint: string): boolean {
  try {
    const target = new URL(value)
    const configured = new URL(endpoint)
    const origins = new Set([configured.origin])
    const match = configured.hostname.match(/^([a-z0-9]+)(?:\.storage)?\.supabase\.co$/i)
    if (match) {
      for (const host of [`${match[1]}.supabase.co`, `${match[1]}.storage.supabase.co`]) {
        const alternate = new URL(configured)
        alternate.hostname = host
        origins.add(alternate.origin)
      }
    }
    return !target.username && !target.password && origins.has(target.origin) &&
      target.pathname.startsWith(configured.pathname + '/')
  } catch { return false }
}
