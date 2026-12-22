import { useCallback, useEffect, useState } from 'react'
import type { TranscriptSummary } from '@/contracts/db'
import { useAuth } from '@/lib/auth/AuthProvider'
import { accountBoundFetch } from '@/lib/auth/account-bound-fetch'
import { AccountChangedError } from '@/lib/auth/account-boundary'
import { isRealtimeScopeAbortError } from '@/lib/supabase/realtime'

/** Starting, or starting again, the transcripts of a list, each at most once at a time. */
export function useStartTranscript(transcripts: readonly TranscriptSummary[], refetch: () => Promise<void>) {
  const { userId } = useAuth()
  const [starting, setStarting] = useState<Record<string, boolean>>({})
  // Cache idempotency keys per transcript - reused until request completes to prevent double-click issues
  const [idempotencyKeys, setIdempotencyKeys] = useState<Record<string, string>>({})
  const [startError, setStartError] = useState<string | null>(null)

  useEffect(() => {
    if (Object.keys(idempotencyKeys).length === 0) return

    const inProgressIds = new Set(
      transcripts
        .filter(p => p.status === 'queued' || p.status === 'processing' || p.status === 'error')
        .map(p => p.id)
    )

    if (inProgressIds.size === 0) return

    setIdempotencyKeys(prev => {
      let changed = false
      const next = { ...prev }

      Object.keys(prev).forEach(id => {
        if (inProgressIds.has(id)) {
          delete next[id]
          changed = true
        }
      })

      return changed ? next : prev
    })
  }, [transcripts, idempotencyKeys])

  const startTranscript = useCallback(async (id: string) => {
    const expectedUserId = userId
    if (starting[id]) return
    setStarting((prev) => ({ ...prev, [id]: true }))

    // Get or generate idempotency key - cached to prevent double-click from creating new keys
    let idempotencyKey = idempotencyKeys[id]
    if (!idempotencyKey) {
      idempotencyKey = `${id}-${Date.now()}-${crypto.randomUUID()}`
      setIdempotencyKeys((prev) => ({ ...prev, [id]: idempotencyKey }))
    }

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

        if (res.status === 409 && parsed?.status === 'error') {
          setIdempotencyKeys((prev) => {
            const next = { ...prev }
            delete next[id]
            return next
          })
        }

        throw new Error(`Failed to start transcript: ${parsed?.error || text}`)
      }
      setStartError(null)
      // Refetch transcripts to get updated status
      void refetch().catch((error: unknown) => {
        if (!isRealtimeScopeAbortError(error)) {
          console.error('[transcripts] Failed to refresh after starting transcription:', error)
        }
      })
      // Clear cached idempotency key only after confirmed success
      setIdempotencyKeys((prev) => {
        const next = { ...prev }
        delete next[id]
        return next
      })
    } catch (e) {
      console.error(e)
      setStartError(e instanceof Error ? e.message : String(e))
    } finally {
      setStarting((prev) => {
        const next = { ...prev }
        delete next[id]
        return next
      })
    }
  }, [starting, idempotencyKeys, refetch, userId])

  const dismissStartError = useCallback(() => setStartError(null), [])

  return { starting, startTranscript, startError, dismissStartError }
}
