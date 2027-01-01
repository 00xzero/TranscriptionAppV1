import { useCallback, useEffect, useRef, useState } from 'react'
import type { AccountAccess } from '@/contracts/account'
import { fetchAccountAccess } from './client'

/** The linked sign-ins, two-step verification and signed-in devices, read each time Settings shows them. */
export function useAccountAccess(enabled: boolean) {
  const [access, setAccess] = useState<AccountAccess | null>(null)
  const [failed, setFailed] = useState(false)
  /** The last change to two-step verification made here. */
  const change = useRef<{ twoStep: boolean } | null>(null)

  const asked = useRef(0)

  // Only the newest read counts: an older one that comes late may be from before a change.
  const load = useCallback(() => {
    const mine = ++asked.current
    const before = change.current
    return fetchAccountAccess().then(
      (read) => {
        if (mine !== asked.current) return
        // Changed here since this was asked: the change is the newer word.
        setAccess(before === change.current ? read : { ...read, ...change.current })
        setFailed(false)
      },
      () => { if (mine === asked.current) setFailed(true) }
    )
  }, [])

  const showTwoStep = useCallback((twoStep: boolean) => {
    change.current = { twoStep }
    setAccess((shown) => shown && { ...shown, twoStep })
  }, [])

  /** What was shown may no longer be true, so it isn't shown until it has been read again. */
  const readAfresh = useCallback(() => {
    setAccess(null)
    setFailed(false)
    void load()
  }, [load])

  useEffect(() => {
    if (enabled) void load()
  }, [enabled, load])

  return { access, failed, load, showTwoStep, readAfresh }
}
