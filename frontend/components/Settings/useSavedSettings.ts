import { useCallback, useState } from 'react'
import type { Preferences } from '@/contracts/preferences'
import { usePreferences } from '@/lib/settings/usePreferences'

export interface SavedSettings {
  preferences: Preferences
  ready: boolean
  save: (patch: Partial<Preferences>) => void
  /** The last thing done here was a change that was stored. */
  justSaved: boolean
  /** Takes "Saved" away: something else is going on now. */
  clearSaved: () => void
  /** The browser refused a change, now or earlier on this page. */
  unsaved: boolean
}

export function useSavedSettings(): SavedSettings {
  const { preferences, ready, unsaved, update } = usePreferences()
  const [justSaved, setJustSaved] = useState(false)
  const save = useCallback((patch: Partial<Preferences>) => setJustSaved(update(patch)), [update])
  const clearSaved = useCallback(() => setJustSaved(false), [])
  return { preferences, ready, save, justSaved, clearSaved, unsaved }
}
