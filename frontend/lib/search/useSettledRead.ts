'use client'

import { useCallback, useEffect, useState } from 'react'

/** The arrow keys can pass over many rows on the way to one. */
const SETTLE_MS = 80
const READ_LIMIT_MS = 30_000

type Settled<T> = { state: 'loading' | 'failed' } | { state: 'ready'; value: T }

/** What the preview reads for the chosen row, once the choice has settled. Another `read` starts over. */
export function useSettledRead<T>(read: (signal: AbortSignal) => Promise<T>): Settled<T> & { retry: () => Promise<void> } {
  const [held, setHeld] = useState<{ of: typeof read; settled: Settled<T> } | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const stop = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const value = await read(AbortSignal.any([stop.signal, AbortSignal.timeout(READ_LIMIT_MS)]))
        if (!stop.signal.aborted) setHeld({ of: read, settled: { state: 'ready', value } })
      } catch {
        if (!stop.signal.aborted) setHeld({ of: read, settled: { state: 'failed' } })
      }
    }, SETTLE_MS)
    return () => { clearTimeout(timer); stop.abort() }
  }, [attempt, read])

  return {
    ...(held?.of === read ? held.settled : { state: 'loading' }),
    retry: useCallback(async () => {
      setHeld(null)
      setAttempt((count) => count + 1)
    }, []),
  }
}
