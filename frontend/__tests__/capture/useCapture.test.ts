import { beforeEach, describe, expect, type MockedFunction, test, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useCapture } from '@/lib/capture/useCapture'
import { runCaptureUpload, type CaptureUploadOptions } from '@/lib/capture/upload'
import { resetTestAuth, setTestAuth } from '@/__tests__/helpers/auth'

vi.mock('@/lib/auth/AuthProvider', async () => (await import('@/__tests__/helpers/auth')).authProviderMock)

vi.mock('@/lib/capture/upload', () => ({
  runCaptureUpload: vi.fn(),
  validateFile: vi.fn(() => null),
}))

const runCaptureUploadMock = runCaptureUpload as MockedFunction<typeof runCaptureUpload>

function makeFile(size: number): File {
  const file = new File([new Uint8Array(8)], 'talk.m4a', { type: 'audio/mp4' })
  Object.defineProperty(file, 'size', { value: size })
  return file
}

describe('useCapture upload bytes', () => {
  beforeEach(() => {
    resetTestAuth()
    setTestAuth({ userId: 'user-1', ready: true })
  })

  test('counts from zero once the file starts uploading and clears when the upload ends', async () => {
    let options: CaptureUploadOptions | undefined
    let finish: () => void = () => {}
    runCaptureUploadMock.mockImplementation((_file, _title, _terms, opts) => {
      options = opts
      return new Promise((resolve) => {
        finish = () => resolve({ kind: 'success', transcriptId: 't1', outcome: 'started' })
      })
    })
    const { result } = renderHook(() => useCapture())

    let pending: Promise<unknown> = Promise.resolve()
    act(() => {
      pending = result.current.upload(makeFile(200), 'Talk', [])
    })
    expect(result.current.uploadBytes).toBeNull()

    act(() => options?.onProgress?.('uploading'))
    expect(result.current.uploadBytes).toEqual({ sent: 0, total: 200 })

    act(() => options?.onUploadBytes?.(120, 200))
    expect(result.current.uploadBytes).toEqual({ sent: 120, total: 200 })

    act(() => options?.onProgress?.('starting'))
    expect(result.current.uploadBytes).toEqual({ sent: 120, total: 200 })

    await act(async () => {
      finish()
      await pending
    })
    expect(result.current.uploadBytes).toBeNull()
  })

  test('clears the count when the upload fails', async () => {
    runCaptureUploadMock.mockImplementation(async (_file, _title, _terms, opts) => {
      opts?.onProgress?.('uploading')
      opts?.onUploadBytes?.(50, 200)
      return { kind: 'failure', message: 'Upload failed: network died' } as never
    })
    const { result } = renderHook(() => useCapture())

    await act(async () => {
      await result.current.upload(makeFile(200), 'Talk', [])
    })

    expect(result.current.uploadBytes).toBeNull()
    expect(result.current.error).toBe('Upload failed: network died')
  })
})

test('same-tick file submissions cannot start two pipelines', async () => {
  setTestAuth({ userId: 'user-1', ready: true })
  let finish!: () => void
  runCaptureUploadMock.mockReset().mockImplementation(() => new Promise(resolve => {
    finish = () => resolve({ kind: 'failure', message: 'retry' })
  }))
  const { result } = renderHook(() => useCapture())
  const file = makeFile(200)
  let first!: Promise<unknown>
  let second!: Promise<unknown>
  act(() => { first = result.current.upload(file, 'Talk', []); second = result.current.upload(file, 'Talk', []) })
  expect(runCaptureUploadMock).toHaveBeenCalledTimes(1)
  await act(async () => { finish(); await first; expect(await second).toBeNull() })
})

test('closing a failed file submission gives the same File a fresh intent on resubmit', async () => {
  setTestAuth({ userId: 'user-1', ready: true })
  runCaptureUploadMock.mockReset().mockResolvedValue({ kind: 'failure', message: 'network failed' })
  const { result } = renderHook(() => useCapture())
  const file = makeFile(200)
  await act(async () => { await result.current.upload(file, 'Talk', []) })
  const first = runCaptureUploadMock.mock.calls[0][3]
  act(() => result.current.resetError())
  await act(async () => { await result.current.upload(file, 'New title', []) })
  const next = runCaptureUploadMock.mock.calls[1][3]
  expect(next.uploadIntentId).not.toBe(first.uploadIntentId)
  expect(next.submission).not.toBe(first.submission)
  expect(first.submission?.abandoned).toBe(true)
})

describe('file submission ownership and controls', () => {
  beforeEach(() => {
    resetTestAuth(); setTestAuth({ userId: 'user-1', ready: true })
    runCaptureUploadMock.mockReset()
  })
  function unloadBlocked() {
    return !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
  }
  test('retains unload protection and locks after ambiguous create; online enables Retry without starting it', async () => {
    runCaptureUploadMock.mockImplementation(async (_file, _title, _terms, options) => {
      options.submission!.createMayExist = true; options.onSubmissionChange?.()
      return { kind: 'failure', message: 'offline' }
    })
    const { result } = renderHook(() => useCapture())
    await act(async () => { await result.current.upload(makeFile(200), 'Title', []) })
    expect(result.current).toMatchObject({ hasRetry: true, fieldsLocked: true })
    expect(unloadBlocked()).toBe(true)
    act(() => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
      window.dispatchEvent(new Event('offline'))
    })
    expect(result.current.online).toBe(false)
    act(() => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
      window.dispatchEvent(new Event('online'))
    })
    expect(result.current.online).toBe(true)
    expect(runCaptureUploadMock).toHaveBeenCalledTimes(1)
    act(() => result.current.resetError())
    expect(unloadBlocked()).toBe(false)
  })
  test('definite create refusal keeps metadata editable', async () => {
    runCaptureUploadMock.mockResolvedValue({ kind: 'failure', message: 'refused' })
    const { result } = renderHook(() => useCapture())
    await act(async () => { await result.current.upload(makeFile(200), 'Title', []) })
    expect(result.current).toMatchObject({ hasRetry: true, fieldsLocked: false })
  })
  test.each(['creating', 'uploading'] as const)('Cancel during %s ends immediately; same File gets new intent while old attempt is pending', async phase => {
    const old = Promise.withResolvers<Awaited<ReturnType<typeof runCaptureUpload>>>()
    runCaptureUploadMock.mockImplementationOnce((_file, _title, _terms, options) => {
      if (phase === 'uploading') options.onTransferPhase?.(phase)
      return old.promise
    }).mockResolvedValue({ kind: 'failure', message: 'new attempt' })
    const { result } = renderHook(() => useCapture())
    const file = makeFile(200); let pending!: Promise<unknown>
    act(() => { pending = result.current.upload(file, 'Old', []) })
    const first = runCaptureUploadMock.mock.calls[0][3]
    act(() => result.current.cancel())
    expect(result.current).toMatchObject({ isUploading: false, fieldsLocked: false, hasSubmission: false })
    await act(async () => { await result.current.upload(file, 'New', []) })
    expect(runCaptureUploadMock.mock.calls[1][3].uploadIntentId).not.toBe(first.uploadIntentId)
    await act(async () => {
      first.onProgress?.('starting'); first.onUploadBytes?.(199, 200)
      old.resolve({ kind: 'success', transcriptId: 'old', outcome: 'started' }); expect(await pending).toBeNull()
    })
    expect(result.current.error).toBe('new attempt')
    expect(result.current.uploadBytes).toBeNull()
  })
  test.each(['single_transfer', 'linking', 'starting'] as const)('%s refuses cancellation and explains the wait', async phase => {
    const done = Promise.withResolvers<Awaited<ReturnType<typeof runCaptureUpload>>>()
    runCaptureUploadMock.mockImplementation((_file, _title, _terms, options) => {
      options.onTransferPhase?.(phase); return done.promise
    })
    const { result } = renderHook(() => useCapture()); let pending!: Promise<unknown>
    act(() => { pending = result.current.upload(makeFile(200), 'Title', []) })
    expect(result.current.canCancel).toBe(false); expect(result.current.phaseMessage).toBeTruthy()
    act(() => result.current.cancel()); expect(result.current.isUploading).toBe(true)
    await act(async () => { done.resolve({ kind: 'success', transcriptId: 't', outcome: 'started' }); await pending })
    expect(unloadBlocked()).toBe(false)
  })
  test('account stop invalidates callbacks and late success actions', async () => {
    const done = Promise.withResolvers<Awaited<ReturnType<typeof runCaptureUpload>>>()
    runCaptureUploadMock.mockReturnValue(done.promise)
    const { result, rerender } = renderHook(() => useCapture()); let pending!: Promise<unknown>
    act(() => { pending = result.current.upload(makeFile(200), 'Title', []) })
    setTestAuth({ userId: 'user-1', ready: true, accountChange: { reason: 'switched' } as never }); rerender()
    await act(async () => { done.resolve({ kind: 'success', transcriptId: 'old', outcome: 'started' }); expect(await pending).toBeNull() })
    expect(unloadBlocked()).toBe(false)
  })
})


test('file submission uses the UUID fallback without blocking another attempt', async () => {
  resetTestAuth(); setTestAuth({ userId: 'user-1', ready: true })
  runCaptureUploadMock.mockReset().mockResolvedValue({ kind: 'failure', message: 'Retry' })
  const original = crypto.randomUUID
  const { result } = renderHook(() => useCapture())
  const file = makeFile(200)
  try {
    Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: undefined })
    await act(async () => { await result.current.upload(file, 'Title', []) })
    await act(async () => { await result.current.upload(file, 'Title', []) })
    expect(runCaptureUploadMock).toHaveBeenCalledTimes(2)
    expect(runCaptureUploadMock.mock.calls[0][3].uploadIntentId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(runCaptureUploadMock.mock.calls[1][3].uploadIntentId).toBe(runCaptureUploadMock.mock.calls[0][3].uploadIntentId)
  } finally { Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: original }) }
})

test('submission setup failure leaves the single-flight slot available', async () => {
  resetTestAuth(); setTestAuth({ userId: 'user-1', ready: true })
  runCaptureUploadMock.mockReset().mockResolvedValue({ kind: 'failure', message: 'Retry' })
  const original = crypto.randomUUID
  const { result } = renderHook(() => useCapture())
  const file = makeFile(200)
  try {
    Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: () => { throw new Error('Unavailable') } })
    await act(async () => { expect(await result.current.upload(file, 'Title', [])).toBeNull() })
    expect(result.current.error).toBe('Could not prepare this upload. Try again.')
    Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: original })
    await act(async () => { await result.current.upload(file, 'Title', []) })
    expect(runCaptureUploadMock).toHaveBeenCalledTimes(1)
  } finally { Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: original }) }
})
