'use client'

import { useCallback, useSyncExternalStore } from 'react'
import { DEFAULT_PREFERENCES, type Preferences } from '@/contracts/preferences'
import { useAuth } from '@/lib/auth/AuthProvider'
import { hasUnsaved, readPreferences, subscribeToPreferences, updatePreferences } from './preferences'

const defaults = () => DEFAULT_PREFERENCES
const never = () => false

/**
 * The signed-in person's settings. Until it is known who that is, these are
 * the defaults, `ready` is false and nothing can be saved.
 */
export function usePreferences(): {
  preferences: Preferences
  ready: boolean
  /** Something chosen on this page could not be stored, and is lost when it is reloaded. */
  unsaved: boolean
  /** Returns false when the browser refused to store the change. */
  update: (patch: Partial<Preferences>) => boolean
} {
  const { userId, ready, hasStopped } = useAuth()
  const owner = ready ? userId : null
  const read = useCallback(() => (owner ? readPreferences(owner) : DEFAULT_PREFERENCES), [owner])
  const preferences = useSyncExternalStore(subscribeToPreferences, read, defaults)
  const isUnsaved = useCallback(() => owner !== null && hasUnsaved(owner), [owner])
  const unsaved = useSyncExternalStore(subscribeToPreferences, isUnsaved, never)
  const update = useCallback(
    (patch: Partial<Preferences>) => (owner && !hasStopped() ? updatePreferences(owner, patch) : false),
    [owner, hasStopped]
  )
  return { preferences, ready: owner !== null, unsaved, update }
}
