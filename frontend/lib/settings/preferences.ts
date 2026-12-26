import { DEFAULT_PREFERENCES, PreferencesSchema, type Preferences } from '@/contracts/preferences'

/**
 * A person's settings, kept in this browser and separately for each account:
 * the key terms can hold client names.
 *
 * Every write starts from what it reads in storage, so a tab that changes one
 * setting keeps what another tab saved for the rest. Writes that overlap can
 * still overwrite each other.
 */
const KEY_PREFIX = 'settings:'
export const preferencesKey = (userId: string) => `${KEY_PREFIX}${userId}`

const listeners = new Set<() => void>()
/**
 * Changes the browser refused to store: only the settings changed, so the next
 * write that succeeds stores them too and leaves the rest as another tab saved it.
 * The key terms are one setting: a refused change to them stores the whole list.
 */
const unsaved = new Map<string, Partial<Preferences>>()
/** The last answer for each account, so nothing new gives the same object. */
const last = new Map<string, { raw: string | null; patch: Partial<Preferences> | undefined; value: Preferences }>()

function parse(raw: string | null): Preferences {
  if (raw === null) return DEFAULT_PREFERENCES
  try {
    const result = PreferencesSchema.safeParse(JSON.parse(raw))
    return result.success ? result.data : DEFAULT_PREFERENCES
  } catch {
    return DEFAULT_PREFERENCES
  }
}

export function readPreferences(userId: string): Preferences {
  let raw: string | null = null
  try {
    raw = window.localStorage.getItem(preferencesKey(userId))
  } catch {
    // Storage is blocked: the defaults, and whatever was changed on this page.
  }
  const patch = unsaved.get(userId)
  const known = last.get(userId)
  if (known && known.raw === raw && known.patch === patch) return known.value
  const value = patch ? { ...parse(raw), ...patch } : parse(raw)
  last.set(userId, { raw, patch, value })
  return value
}

/** Whether something chosen on this page is still not stored. */
export const hasUnsaved = (userId: string) => unsaved.has(userId)

/** Returns false when the browser refused to store it: it then lasts only as long as this page. */
export function updatePreferences(userId: string, patch: Partial<Preferences>): boolean {
  let saved = true
  try {
    window.localStorage.setItem(preferencesKey(userId), JSON.stringify({ ...readPreferences(userId), ...patch }))
    unsaved.delete(userId)
  } catch {
    unsaved.set(userId, { ...unsaved.get(userId), ...patch })
    saved = false
  }
  for (const listener of listeners) listener()
  return saved
}

export function subscribeToPreferences(listener: () => void): () => void {
  listeners.add(listener)
  // Another tab's change; a null key means everything was cleared.
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key.startsWith(KEY_PREFIX)) listener()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}
