/**
 * Gives up on a request that hears nothing after `ms`, with `late()`. It may
 * have gone through all the same, so only use it for a write that can be sent
 * again. Raced, not only aborted: the wait can also be for a sign-in token,
 * before there is a request to abort.
 */
export async function withinLimit<T>(
  ms: number,
  late: () => Error,
  send: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  const limit = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(late())
      limit.abort()
    }, ms)
  })
  try {
    return await Promise.race([send(limit.signal), expired])
  } finally {
    clearTimeout(timer)
  }
}
