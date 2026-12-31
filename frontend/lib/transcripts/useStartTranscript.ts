import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from '@/components/ui/toaster'
import type { TranscriptSummary } from '@/contracts/db'
import { useAuth } from '@/lib/auth/AuthProvider'
import { accountBoundFetch } from '@/lib/auth/account-bound-fetch'
import { AccountChangedError } from '@/lib/auth/account-boundary'
import { isRealtimeScopeAbortError } from '@/lib/supabase/realtime'
import { isBeingDeleted } from './deleteQueue'

type Startable = Pick<TranscriptSummary, 'id' | 'status' | 'title'>

export type StartOptions = { withoutKeyTerms?: boolean }

/** What the start route answered, in its own words where it has some. */
class StartRefused extends Error {}

const NOTHING_STARTING: ReadonlySet<string> = new Set()
/** Longer than most notices: it is the only word that nothing started. */
const FAILURE_SHOWN_MS = 10_000

function failureReason(error: unknown): string {
  if (error instanceof StartRefused || error instanceof AccountChangedError) return error.message
  return 'Check your connection and try again.'
}

/**
 * Starting, or starting again, transcripts, each at most once at a time. Held
 * above the pages (ProjectsProvider), so a start under way, and the key of one
 * whose answer was lost, are still known on the next page. `startTranscript`
 * stays the same function, so rows given it don't redraw when another starts.
 */
export function useStartTranscript(refetch: () => Promise<void>) {
  const { userId } = useAuth()
  const [starting, setStarting] = useState(NOTHING_STARTING)
  const underWay = useRef(new Set<string>())
  // The key of each first start not yet confirmed: sent again, it is the same
  // start, not a second one. A failed transcript always starts anew.
  const idempotencyKeys = useRef(new Map<string, string>())
  // Once the account's pages have gone, its failures are nobody's to read.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  const startTranscript = useCallback(async ({ id, status, title }: Startable, { withoutKeyTerms }: StartOptions = {}) => {
    const expectedUserId = userId
    if (underWay.current.has(id) || isBeingDeleted(id)) return
    underWay.current.add(id)
    setStarting(new Set(underWay.current))

    const keys = idempotencyKeys.current
    const idempotencyKey = (status === 'created' && keys.get(id)) || `${id}-${Date.now()}-${crypto.randomUUID()}`
    keys.set(id, idempotencyKey)

    try {
      if (!expectedUserId) throw new AccountChangedError()
      const res = await accountBoundFetch(`/api/transcripts/${id}/start`, {
        method: 'POST',
        headers: { 'x-idempotency-key': idempotencyKey },
        ...(withoutKeyTerms && { body: JSON.stringify({ without_key_terms: true }) }),
      }, expectedUserId)
      if (!res.ok) {
        const answer = await res.json().catch(() => null) as { error?: string; status?: string } | null
        // The start this key belonged to has failed since: the next one is new.
        const spent = res.status === 409 && answer?.status === 'error'
        if (spent) keys.delete(id)
        throw new StartRefused((!spent && answer?.error) || 'Something went wrong. Please try again.')
      }
      // Only a confirmed start gives up its key.
      keys.delete(id)
      // Under way until the list says so too, or it would read as failed again for a moment.
      await refetch().catch((error: unknown) => {
        if (!isRealtimeScopeAbortError(error)) {
          console.error('[transcripts] Failed to refresh after starting transcription:', error)
        }
      })
    } catch (error) {
      console.error('[transcripts] Failed to start transcription:', error)
      if (mounted.current) {
        toast({
          variant: 'error',
          title: `Couldn’t start “${title || 'Untitled'}”`,
          description: failureReason(error),
          durationMs: FAILURE_SHOWN_MS,
        })
      }
    } finally {
      underWay.current.delete(id)
      setStarting(new Set(underWay.current))
    }
  }, [refetch, userId])

  return { starting, startTranscript }
}
