import { beforeEach, describe, expect, type Mock, test, vi } from 'vitest'
vi.mock('tus-js-client', () => ({
  __esModule: true,
  Upload: vi.fn(),
}))

import { Upload } from 'tus-js-client'
import {
  transferToStorage,
  RESUMABLE_UPLOAD_THRESHOLD_BYTES,
} from '@/lib/capture/storageTransfer'
import { AccountChangedError } from '@/lib/auth/account-boundary'

const UploadMock = Upload as unknown as Mock

// The single-PUT path goes through the injected client; the resumable path
// signs each request with the WorkOS access token.
type StorageUploadResult = { error: null | { message: string } }
const putUploadMock = vi.fn(async (): Promise<StorageUploadResult> => ({ error: null }))
const getAccessTokenMock = vi.fn(async (_userId?: string): Promise<string | null> => 'tok-123')

vi.mock('@/infra/workos/access-token', () => ({
  getAccessToken: (userId?: string) => getAccessTokenMock(userId),
}))

const supabase = {
  storage: { from: () => ({ upload: putUploadMock, info: (...args: unknown[]) => infoMock(...args) }) },
} as never

// Captured options from the most recent `new Upload(file, options)`.
let capturedOptions: Record<string, never> & {
  onSuccess: () => void
  onError: (e: Error) => void
  onProgress: (bytesSent: number, bytesTotal: number) => void
  onBeforeRequest: (req: { getMethod: () => string; setHeader: (key: string, value: string) => void }) => Promise<void>
  metadata: Record<string, string>
  headers: Record<string, string>
  chunkSize: number
  endpoint: string
}
let lastFile: File
const infoMock = vi.fn(async (..._args: unknown[]) => ({ data: { size: lastFile.size }, error: null as null | { message: string; code?: string } }))
const startMock = vi.fn()
const abortMock = vi.fn(async () => {})

// Drives what `upload.start()` does; overridden per test.
let onStart: () => void = () => {
  queueMicrotask(() => capturedOptions.onSuccess())
}

function makeFile(size: number): File {
  const file = new File([new Uint8Array(8)], 'rec.webm', { type: 'audio/webm' })
  Object.defineProperty(file, 'size', { value: size })
  return file
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321'
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-test-key'
  infoMock.mockReset().mockImplementation(async () => ({ data: { size: lastFile.size }, error: null }))
  putUploadMock.mockResolvedValue({ error: null })
  getAccessTokenMock.mockResolvedValue('tok-123')
  onStart = () => {
    queueMicrotask(() => capturedOptions.onSuccess())
  }
  UploadMock.mockImplementation(function (_file: File, options: typeof capturedOptions) {
    lastFile = _file
    capturedOptions = options
    return { options, url: 'http://localhost:54321/storage/v1/upload/resumable/fixture', start: () => { startMock(); onStart() }, abort: abortMock }
  })
})

describe('transferToStorage', () => {
  test('small file (<= threshold) uses single-PUT, not the resumable path', async () => {
    const file = makeFile(RESUMABLE_UPLOAD_THRESHOLD_BYTES)

    await transferToStorage(supabase, 'u/p1/rec.webm', file, {
      userId: 'u',
      contentType: 'audio/webm',
      upsert: false,
    })

    expect(putUploadMock).toHaveBeenCalledTimes(1)
    expect(putUploadMock).toHaveBeenCalledWith('u/p1/rec.webm', file, {
      contentType: 'audio/webm',
      upsert: false,
    })
    expect(UploadMock).not.toHaveBeenCalled()
  })

  test('single-PUT error uses safe retained-audio guidance', async () => {
    putUploadMock.mockResolvedValueOnce({ error: { message: 'boom' } })

    await expect(
      transferToStorage(supabase, 'u/p1/rec.webm', makeFile(1024), {
        userId: 'u',
        contentType: 'audio/webm',
        upsert: false,
      })
    ).rejects.toThrow('The upload failed. Your audio is kept. Retry the upload.')
  })

  test.each(['result', 'rejection'] as const)('single PUT %s while offline uses the offline error', async failure => {
    putUploadMock.mockImplementationOnce(async () => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
      if (failure === 'rejection') throw new TypeError('Failed to fetch')
      return { error: { message: 'Failed to fetch' } }
    })
    try {
      await expect(transferToStorage(supabase, 'u/p1/rec.webm', makeFile(1024), {
        userId: 'u', contentType: 'audio/webm', upsert: true,
      })).rejects.toMatchObject({ name: 'CaptureOfflineError', message: "You're offline. Reconnect, then retry the upload." })
    } finally { Object.defineProperty(navigator, 'onLine', { configurable: true, value: true }) }
  })

  test.each(['result', 'rejection'] as const)('online single PUT %s hides SDK request details', async failure => {
    const detail = 'request https://example.invalid/private-upload?token=private-token'
    if (failure === 'result') putUploadMock.mockResolvedValueOnce({ error: { message: detail } })
    else putUploadMock.mockRejectedValueOnce(new Error(detail))
    const error = await transferToStorage(supabase, 'u/p1/rec.webm', makeFile(1024), {
      userId: 'u', contentType: 'audio/webm', upsert: true,
    }).catch(error => error)
    expect(error.message).toBe('The upload failed. Your audio is kept. Retry the upload.')
    expect(error.message).not.toMatch(/https?:|private-token/)
  })

  test.each(['status', 'statusCode'] as const)('single PUT preserves the size-limit message from %s', async field => {
    putUploadMock.mockResolvedValueOnce({ error: { message: 'internal size details', [field]: '413' } })
    await expect(transferToStorage(supabase, 'u/p1/rec.webm', makeFile(1024), {
      userId: 'u', contentType: 'audio/webm', upsert: true,
    })).rejects.toThrow('Upload failed: this file is larger than storage accepts.')
  })

  test.each(['result', 'rejection'] as const)('single PUT %s preserves the account boundary error', async failure => {
    if (failure === 'result') putUploadMock.mockResolvedValueOnce({ error: new AccountChangedError() })
    else putUploadMock.mockRejectedValueOnce(new AccountChangedError())
    await expect(transferToStorage(supabase, 'u/p1/rec.webm', makeFile(1024), {
      userId: 'u', contentType: 'audio/webm', upsert: true,
    })).rejects.toBeInstanceOf(AccountChangedError)
  })

  test('large file (> threshold) uses the resumable path with Supabase config', async () => {
    const file = makeFile(RESUMABLE_UPLOAD_THRESHOLD_BYTES + 1)

    await transferToStorage(supabase, 'u/p1/big.webm', file, {
      userId: 'u',
      contentType: 'video/mp4',
      upsert: true,
    })

    expect(putUploadMock).not.toHaveBeenCalled()
    expect(UploadMock).toHaveBeenCalledTimes(1)
    expect(startMock).toHaveBeenCalledTimes(1)
    expect(capturedOptions.endpoint).toBe(
      'http://localhost:54321/storage/v1/upload/resumable'
    )
    expect(capturedOptions.chunkSize).toBe(6 * 1024 * 1024)
    expect(capturedOptions.metadata.objectName).toBe('u/p1/big.webm')
    expect(capturedOptions.metadata.bucketName).toBe('media')
    expect(capturedOptions.metadata.contentType).toBe('video/mp4')
    expect(capturedOptions.headers['x-upsert']).toBe('true')
    expect(capturedOptions.headers.authorization).toBeUndefined()
    // The raw TUS client must send the project key explicitly; supabase-js
    // normally adds this for the single-PUT path.
    expect(capturedOptions.headers.apikey).toBe('anon-test-key')

    const requestHeaders: Record<string, string> = {}
    await capturedOptions.onBeforeRequest({
      getMethod: () => 'DELETE',
      setHeader: (key: string, value: string) => {
        requestHeaders[key] = value
      },
    })
    expect(requestHeaders.authorization).toBe('Bearer tok-123')
  })

  test('uses the explicit original owner for preflight and refreshed tokens on every chunk', async () => {
    onStart = () => {}
    const pending = transferToStorage(supabase, 'u/p1/big.webm', makeFile(RESUMABLE_UPLOAD_THRESHOLD_BYTES + 1), {
      userId: 'original-owner',
      contentType: 'audio/webm',
      upsert: false,
    })
    // The first token lookup runs before the upload is built.
    for (let tick = 0; tick < 10 && UploadMock.mock.calls.length === 0; tick++) {
      await Promise.resolve()
    }
    expect(UploadMock).toHaveBeenCalledTimes(1)
    expect(getAccessTokenMock).toHaveBeenCalledWith('original-owner')

    const headersPerRequest: string[] = []
    for (const token of ['tok-before', 'tok-after-refresh']) {
      getAccessTokenMock.mockResolvedValueOnce(token)
      await capturedOptions.onBeforeRequest({
      getMethod: () => 'PATCH',
        setHeader: (key: string, value: string) => {
          if (key === 'authorization') headersPerRequest.push(value)
        },
      })
    }
    expect(headersPerRequest).toEqual(['Bearer tok-before', 'Bearer tok-after-refresh'])
    expect(getAccessTokenMock.mock.calls.every(([userId]) => userId === 'original-owner')).toBe(true)
    capturedOptions.onSuccess()
    await pending
  })

  test('an account switch refuses the next TUS request before setting an authorization header', async () => {
    onStart = () => {}
    const pending = transferToStorage(supabase, 'u/p1/big.webm', makeFile(RESUMABLE_UPLOAD_THRESHOLD_BYTES + 1), {
      userId: 'u',
      contentType: 'audio/webm', upsert: false,
    })
    for (let tick = 0; tick < 10 && UploadMock.mock.calls.length === 0; tick++) await Promise.resolve()
    const changed = new AccountChangedError()
    getAccessTokenMock.mockRejectedValueOnce(changed)
    const setHeader = vi.fn()
    await expect(capturedOptions.onBeforeRequest({ getMethod: () => 'PATCH', setHeader })).rejects.toBe(changed)
    expect(getAccessTokenMock).toHaveBeenLastCalledWith('u')
    expect(setHeader).not.toHaveBeenCalled()
    capturedOptions.onError(changed)
    await expect(pending).rejects.toThrow(changed.message)
  })

  test('hosted Supabase URL targets the direct storage hostname; dev stays as-is', async () => {
    // Hosted project -> rewrite <ref>.supabase.co to the direct storage host.
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://abcdefgh.supabase.co'
    await transferToStorage(
      supabase,
      'u/p1/big.webm',
      makeFile(RESUMABLE_UPLOAD_THRESHOLD_BYTES + 1),
      { userId: 'u', contentType: 'audio/webm', upsert: false }
    )
    expect(capturedOptions.endpoint).toBe(
      'https://abcdefgh.storage.supabase.co/storage/v1/upload/resumable'
    )

    // Local dev host is left untouched.
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321'
    await transferToStorage(
      supabase,
      'u/p1/big2.webm',
      makeFile(RESUMABLE_UPLOAD_THRESHOLD_BYTES + 1),
      { userId: 'u', contentType: 'audio/webm', upsert: false }
    )
    expect(capturedOptions.endpoint).toBe(
      'http://localhost:54321/storage/v1/upload/resumable'
    )
  })

  test('resumable endpoint tolerates a configured Supabase URL with a trailing slash', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://abcdefgh.supabase.co/'
    await transferToStorage(
      supabase,
      'u/p1/big.webm',
      makeFile(RESUMABLE_UPLOAD_THRESHOLD_BYTES + 1),
      { userId: 'u', contentType: 'audio/webm', upsert: false }
    )
    expect(capturedOptions.endpoint).toBe(
      'https://abcdefgh.storage.supabase.co/storage/v1/upload/resumable'
    )
  })

  test('resumable onError hides raw request details and keeps retry guidance', async () => {
    onStart = () => {
      queueMicrotask(() => capturedOptions.onError(new Error('network died')))
    }

    await expect(
      transferToStorage(supabase, 'u/p1/big.webm', makeFile(RESUMABLE_UPLOAD_THRESHOLD_BYTES + 1), {
        userId: 'u',
        contentType: 'audio/webm',
        upsert: false,
      })
    ).rejects.toThrow('The upload failed. Your audio is kept. Retry the upload.')
  })

  test('a file over the storage size limit says so plainly', async () => {
    onStart = () => {
      const tooLarge = Object.assign(new Error('tus: unexpected response while creating upload'), {
        originalResponse: { getStatus: () => 413 },
      })
      queueMicrotask(() => capturedOptions.onError(tooLarge))
    }

    await expect(
      transferToStorage(supabase, 'u/p1/big.webm', makeFile(RESUMABLE_UPLOAD_THRESHOLD_BYTES + 1), {
        userId: 'u',
        contentType: 'audio/webm',
        upsert: false,
      })
    ).rejects.toThrow('Upload failed: this file is larger than storage accepts.')
  })

  test('aborting the signal terminates the resumable upload and rejects AbortError', async () => {
    onStart = () => {} // never completes on its own
    const controller = new AbortController()

    const promise = transferToStorage(
      supabase,
      'u/p1/big.webm',
      makeFile(RESUMABLE_UPLOAD_THRESHOLD_BYTES + 1),
      { userId: 'u', contentType: 'audio/webm', upsert: false, signal: controller.signal }
    )

    // Wait for token preflight and client construction before testing in-flight abort.
    for (let tick = 0; tick < 30 && UploadMock.mock.calls.length === 0; tick++) await Promise.resolve()
    controller.abort()

    await expect(promise).rejects.toMatchObject({ name: 'AbortError' })
    expect(abortMock).toHaveBeenCalledWith(true)
  })

  test('small file reports progress once, after it is in', async () => {
    const file = makeFile(1024)
    const onProgress = vi.fn()
    putUploadMock.mockImplementationOnce(async () => {
      expect(onProgress).not.toHaveBeenCalled()
      return { error: null }
    })

    await transferToStorage(supabase, 'u/p1/rec.webm', file, {
      userId: 'u',
      contentType: 'audio/webm',
      upsert: false,
      onProgress,
    })

    expect(onProgress).toHaveBeenCalledTimes(1)
    expect(onProgress).toHaveBeenCalledWith(1024, 1024)
  })

  test('small file that fails reports no progress', async () => {
    putUploadMock.mockResolvedValueOnce({ error: { message: 'boom' } })
    const onProgress = vi.fn()

    await expect(
      transferToStorage(supabase, 'u/p1/rec.webm', makeFile(1024), {
        userId: 'u',
        contentType: 'audio/webm',
        upsert: false,
        onProgress,
      })
    ).rejects.toThrow('The upload failed. Your audio is kept. Retry the upload.')
    expect(onProgress).not.toHaveBeenCalled()
  })

  test('large file reports bytes as they go and never goes backwards on a resend', async () => {
    const total = RESUMABLE_UPLOAD_THRESHOLD_BYTES * 3
    const onProgress = vi.fn()
    onStart = () => {
      queueMicrotask(() => {
        capturedOptions.onProgress(1_000_000, total)
        capturedOptions.onProgress(7_000_000, total)
        // A failed chunk is resent from its offset.
        capturedOptions.onProgress(6_291_456, total)
        capturedOptions.onProgress(7_000_000, total)
        capturedOptions.onProgress(9_000_000, total)
        capturedOptions.onSuccess()
      })
    }

    await transferToStorage(supabase, 'u/p1/big.webm', makeFile(total), {
      userId: 'u',
      contentType: 'audio/webm',
      upsert: false,
      onProgress,
    })

    expect(onProgress.mock.calls).toEqual([
      [1_000_000, total],
      [7_000_000, total],
      [9_000_000, total],
      [total, total],
    ])
  })

  test('large file reports the whole size only once storage has accepted it', async () => {
    const total = RESUMABLE_UPLOAD_THRESHOLD_BYTES + 1000
    const onProgress = vi.fn()
    let succeed: () => void = () => {}
    onStart = () => {
      queueMicrotask(() => {
        // The last chunk goes out in full, is refused, and is resent.
        capturedOptions.onProgress(total, total)
        capturedOptions.onProgress(RESUMABLE_UPLOAD_THRESHOLD_BYTES, total)
        capturedOptions.onProgress(total, total)
        succeed = () => capturedOptions.onSuccess()
      })
    }

    const promise = transferToStorage(supabase, 'u/p1/big.webm', makeFile(total), {
      userId: 'u',
      contentType: 'audio/webm',
      upsert: false,
      onProgress,
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(onProgress.mock.calls).toEqual([[total - 1, total]])

    succeed()
    await promise
    expect(onProgress.mock.calls).toEqual([
      [total - 1, total],
      [total, total],
    ])
  })

  test('a cancelled small file that still finishes reports nothing', async () => {
    const controller = new AbortController()
    const onProgress = vi.fn()
    putUploadMock.mockImplementationOnce(async () => {
      controller.abort()
      return { error: null }
    })

    await transferToStorage(supabase, 'u/p1/rec.webm', makeFile(1024), {
      userId: 'u',
      contentType: 'audio/webm',
      upsert: false,
      signal: controller.signal,
      onProgress,
    })

    expect(onProgress).not.toHaveBeenCalled()
  })

  test('large file reports nothing after it was aborted', async () => {
    onStart = () => {}
    const controller = new AbortController()
    const onProgress = vi.fn()

    const promise = transferToStorage(
      supabase,
      'u/p1/big.webm',
      makeFile(RESUMABLE_UPLOAD_THRESHOLD_BYTES + 1),
      { userId: 'u', contentType: 'audio/webm', upsert: false, signal: controller.signal, onProgress }
    )
    for (let tick = 0; tick < 30 && UploadMock.mock.calls.length === 0; tick++) await Promise.resolve()
    expect(UploadMock).toHaveBeenCalledTimes(1)
    const currentOptions = UploadMock.mock.calls[0][1] as typeof capturedOptions
    controller.abort()
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' })

    currentOptions.onProgress(1_000_000, RESUMABLE_UPLOAD_THRESHOLD_BYTES + 1)
    expect(onProgress).not.toHaveBeenCalled()
  })

  test('missing session rejects before constructing the upload', async () => {
    getAccessTokenMock.mockResolvedValueOnce(null)

    await expect(
      transferToStorage(supabase, 'u/p1/big.webm', makeFile(RESUMABLE_UPLOAD_THRESHOLD_BYTES + 1), {
        userId: 'u',
        contentType: 'audio/webm',
        upsert: false,
      })
    ).rejects.toThrow('no active session')
    expect(UploadMock).not.toHaveBeenCalled()
  })
})
