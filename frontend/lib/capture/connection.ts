import { CaptureError } from './captureError'
import { withCaptureDeadline } from './requestDeadline'

export const CAPTURE_OFFLINE_MESSAGE = "You're offline. Reconnect, then retry the upload."
export class CaptureOfflineError extends CaptureError {
  constructor() { super(CAPTURE_OFFLINE_MESSAGE); this.name = 'CaptureOfflineError' }
}
export function isCaptureOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false
}
export function throwIfCaptureOffline(): void {
  if (isCaptureOffline()) throw new CaptureOfflineError()
}

/** Offline aborts only this request and settles the attempt; reconnect never resumes it. */
export function withCaptureConnection<T>(work: (signal: AbortSignal) => PromiseLike<T>,
  caller?: AbortSignal, milliseconds = 60_000, settleOnCancel = true): Promise<T> {
  return withCaptureDeadline(signal => new Promise<T>((resolve, reject) => {
    const transport = new AbortController()
    const cleanup = () => {
      if (typeof window !== 'undefined') window.removeEventListener('offline', offline)
      signal.removeEventListener('abort', abort)
    }
    const abort = () => { cleanup(); transport.abort() }
    const offline = () => { cleanup(); reject(new CaptureOfflineError()); transport.abort() }
    if (isCaptureOffline()) { offline(); return }
    if (typeof window !== 'undefined') window.addEventListener('offline', offline)
    signal.addEventListener('abort', abort, { once: true })
    Promise.resolve().then(() => {
      signal.throwIfAborted()
      throwIfCaptureOffline()
      return work(transport.signal)
    }).then(value => { cleanup(); resolve(value) }, error => { cleanup(); reject(error) })
  }), caller, milliseconds, settleOnCancel)
}
