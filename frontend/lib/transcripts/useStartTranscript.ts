import { useCallback, useRef, useState } from 'react'
import type { TranscriptSummary } from '@/contracts/db'
import { useAuth } from '@/lib/auth/AuthProvider'
import { accountBoundFetch } from '@/lib/auth/account-bound-fetch'
import { AccountChangedError } from '@/lib/auth/account-boundary'
import { isRealtimeScopeAbortError } from '@/lib/supabase/realtime'

/**
 * Starting, or starting again, the transcripts of a list, each at most once at
 * a time. `startTranscript` stays the same function, so rows given it don't
 * redraw when another one starts.
 */
export function useStartTranscript(refetch: () => Promise<void>) {
  const { userId } = useAuth()
  const [starting, setStarting] = useState<Record<string, boolean>>({})
  const [startError, setStartError] = useState<string | null>(null)
  const underWay = useRef(new Set<string>())
  // The key of each first start not yet confirmed: sent again, it is the same
  // start, not a second one. A failed transcript always starts anew.
  const idempotencyKeys = useRef(new Map<string, string>())

  const startTranscript = useCallback(async ({ id, status }: Pick<TranscriptSummary, 'id' | 'status'>) => {
    const expectedUserId = userId
    if (underWay.current.has(id)) return
    underWay.current.add(id)
    // Here, not on success, which could wipe another transcript's failure unread.
    setStartError(null)
    setStarting((prev) => ({ ...prev, [id]: true }))

    const keys = idempotencyKeys.current
    const idempotencyKey = (status === 'created' && keys.get(id)) || `${id}-${Date.now()}-${crypto.randomUUID()}`
    keys.set(id, idempotencyKey)

    try {
      if (!expectedUserId) throw new AccountChangedError()
      // Use existing Next.js API route for starting transcription
      const res = await accountBoundFetch(`/api/transcripts/${id}/start`, {
        method: 'POST',
        headers: {
          'x-idempotency-key': idempotencyKey,
        },
      }, expectedUserId)
      if (!res.ok) {
        const text = await res.text()
        let parsed: { error?: string; status?: string } | null = null
        try {
          parsed = JSON.parse(text)
        } catch {
          parsed = null
        }

        if (res.status === 409 && parsed?.status === 'error') keys.delete(id)

        throw new Error(`Failed to start transcript: ${parsed?.error || text}`)
      }
      // Refetch transcripts to get updated status
      void refetch().catch((error: unknown) => {
        if (!isRealtimeScopeAbortError(error)) {
          console.error('[transcripts] Failed to refresh after starting transcription:', error)
        }
      })
      // Clear cached idempotency key only after confirmed success
      keys.delete(id)
    } catch (e) {
      console.error(e)
      setStartError(e instanceof Error ? e.message : String(e))
    } finally {
      underWay.current.delete(id)
      setStarting((prev) => {
        const next = { ...prev }
        delete next[id]
        return next
      })
    }
  }, [refetch, userId])

  const dismissStartError = useCallback(() => setStartError(null), [])

  return { starting, startTranscript, startError, dismissStartError }
}
