import { CaptureError } from './captureError'

/** Deadlines abort only their own transport, never the caller's Cancel signal. */
export class CaptureTimeoutError extends CaptureError {
  constructor() {
    super('The upload request timed out. Try again.')
    this.name = 'CaptureTimeoutError'
  }
}

export function withCaptureDeadline<T>(
  work: (signal: AbortSignal) => PromiseLike<T>,
  caller?: AbortSignal,
  milliseconds = 60_000,
  settleOnCancel = true
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const transport = new AbortController()
    let settled = false
    const settle = (complete: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      caller?.removeEventListener('abort', cancel)
      complete()
    }
    const fail = (error: unknown) => settle(() => reject(error))
    const cancel = () => {
      if (settleOnCancel) fail(new DOMException('Upload canceled.', 'AbortError'))
      transport.abort()
    }
    const timer = setTimeout(() => {
      fail(new CaptureTimeoutError())
      transport.abort()
    }, milliseconds)
    if (caller?.aborted) { fail(new DOMException('Upload canceled.', 'AbortError')); return }
    caller?.addEventListener('abort', cancel, { once: true })
    Promise.resolve().then(() => {
      transport.signal.throwIfAborted()
      return work(transport.signal)
    }).then(value => settle(() => resolve(value)), fail)
  })
}
