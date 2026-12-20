/** Settle the action, even if a native read or its abort event never answers. */
export function cancelableRead<T>(work: () => PromiseLike<T>, signal?: AbortSignal,
  abortRead?: () => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false
    const cleanup = () => signal?.removeEventListener('abort', cancel)
    const cancel = () => {
      if (settled) return
      settled = true
      cleanup()
      reject(new DOMException('Upload canceled.', 'AbortError'))
      try { abortRead?.() } catch { /* Native abort is best effort, not a settlement gate. */ }
    }
    if (signal?.aborted) { cancel(); return }
    signal?.addEventListener('abort', cancel, { once: true })
    Promise.resolve().then(() => {
      signal?.throwIfAborted()
      return work()
    }).then(value => {
      if (settled) return
      settled = true; cleanup(); resolve(value)
    }, error => {
      if (settled) return
      settled = true; cleanup(); reject(error)
    })
  })
}
