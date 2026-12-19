/** Deadlines abort only their own transport, never the caller's Cancel signal. */
export class CaptureTimeoutError extends Error {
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
    const finish = (error?: unknown, value?: T) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      caller?.removeEventListener('abort', cancel)
      if (error !== undefined) reject(error)
      else resolve(value as T)
    }
    const cancel = () => {
      if (settleOnCancel) finish(new DOMException('Upload canceled.', 'AbortError'))
      transport.abort()
    }
    const timer = setTimeout(() => {
      finish(new CaptureTimeoutError())
      transport.abort()
    }, milliseconds)
    if (caller?.aborted) { finish(new DOMException('Upload canceled.', 'AbortError')); return }
    caller?.addEventListener('abort', cancel, { once: true })
    Promise.resolve().then(() => {
      transport.signal.throwIfAborted()
      return work(transport.signal)
    }).then(value => finish(undefined, value), error => finish(error))
  })
}
