import { useCallback, useEffect, useState } from 'react'
import type { AccountAccess } from '@/contracts/account'
import { fetchAccountAccess } from './client'

/** The linked sign-ins and signed-in devices, read each time Settings shows them. */
export function useAccountAccess(enabled: boolean) {
  const [access, setAccess] = useState<AccountAccess | null>(null)
  const [failed, setFailed] = useState(false)

  const load = useCallback(() => fetchAccountAccess().then(
    (read) => {
      setAccess(read)
      setFailed(false)
    },
    () => setFailed(true)
  ), [])

  useEffect(() => {
    if (enabled) void load()
  }, [enabled, load])

  return { access, failed, load }
}
