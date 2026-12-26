'use client'

import { useCallback, useEffect, useState } from 'react'
import type { SearchLine } from '@/contracts/search'
import { fetchLinesAround } from '@/lib/supabase/queries'

/** The arrow keys can pass over many lines on the way to one. */
const SETTLE_MS = 80
const READ_LIMIT_MS = 30_000

type LinesAround = { state: 'loading' | 'gone' | 'failed' } | { state: 'ready'; lines: readonly SearchLine[] }

/** A line as it is now, among its neighbours. For one line: use a new instance for the next. */
export function useLinesAround(transcriptId: string, line: SearchLine): LinesAround & { retry: () => Promise<void> } {
  const [around, setAround] = useState<LinesAround>({ state: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const { id, start_ms } = line

  useEffect(() => {
    const stop = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const lines = await fetchLinesAround(transcriptId, { id, start_ms }, AbortSignal.any([stop.signal, AbortSignal.timeout(READ_LIMIT_MS)]))
        if (!stop.signal.aborted) setAround(lines ? { state: 'ready', lines } : { state: 'gone' })
      } catch {
        if (!stop.signal.aborted) setAround({ state: 'failed' })
      }
    }, SETTLE_MS)
    return () => { clearTimeout(timer); stop.abort() }
  }, [attempt, id, start_ms, transcriptId])

  return {
    ...around,
    retry: useCallback(async () => {
      setAround({ state: 'loading' })
      setAttempt((count) => count + 1)
    }, []),
  }
}
