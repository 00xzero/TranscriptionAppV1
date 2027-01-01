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
 * A held setting is dropped once what is stored for it changes, since another tab
 * has saved something newer. The key terms are one setting.
 */
interface Refused {
  patch: Partial<Preferences>
  /** What was stored for each of those settings when it was refused. */
  over: Partial<Record<keyof Preferences, string>>
}
const unsaved = new Map<string, Refused>()
/** The last answer for each account, so nothing new gives the same object. */
const last = new Map<string, {
  /** Undefined when storage couldn't be read. */
  raw: string | null | undefined
  held: Refused | undefined
  stored: Preferences
  value: Preferences
}>()

function parse(raw: string | null): Preferences {
  if (raw === null) return DEFAULT_PREFERENCES
  try {
    const result = PreferencesSchema.safeParse(JSON.parse(raw))
    return result.success ? result.data : DEFAULT_PREFERENCES
  } catch {
    return DEFAULT_PREFERENCES
  }
}

/** Drops each held setting that has been stored anew since. */
function dropReplaced(userId: string, stored: Preferences): Refused | undefined {
  const held = unsaved.get(userId)
  if (!held) return
  const keys = Object.keys(held.patch) as (keyof Preferences)[]
  const kept = keys.filter((key) => JSON.stringify(stored[key]) === held.over[key])
  if (kept.length === keys.length) return held
  if (kept.length === 0) {
    unsaved.delete(userId)
    return
  }
  const rest: Refused = {
    patch: Object.fromEntries(kept.map((key) => [key, held.patch[key]])),
    over: Object.fromEntries(kept.map((key) => [key, held.over[key]])),
  }
  unsaved.set(userId, rest)
  return rest
}

function read(userId: string) {
  let raw: string | null | undefined
  try {
    raw = window.localStorage.getItem(preferencesKey(userId))
  } catch {
    // Storage is blocked: the defaults, and whatever was changed on this page.
  }
  const known = last.get(userId)
  if (known && known.raw === raw && known.held === unsaved.get(userId)) return known
  const stored = parse(raw ?? null)
  // A read that failed says nothing about what another tab saved.
  const held = raw === undefined ? unsaved.get(userId) : dropReplaced(userId, stored)
  const next = { raw, held, stored, value: held ? { ...stored, ...held.patch } : stored }
  last.set(userId, next)
  return next
}

export const readPreferences = (userId: string): Preferences => read(userId).value

/** Whether something chosen on this page is still not stored. */
export function hasUnsaved(userId: string): boolean {
  read(userId)
  return unsaved.has(userId)
}

/** Returns false when the browser refused to store it: it then lasts only as long as this page. */
export function updatePreferences(userId: string, patch: Partial<Preferences>): boolean {
  const { stored, value } = read(userId)
  let saved = true
  try {
    window.localStorage.setItem(preferencesKey(userId), JSON.stringify({ ...value, ...patch }))
    unsaved.delete(userId)
  } catch {
    const held = unsaved.get(userId)
    const over = { ...held?.over }
    for (const key of Object.keys(patch) as (keyof Preferences)[]) over[key] ??= JSON.stringify(stored[key])
    unsaved.set(userId, { patch: { ...held?.patch, ...patch }, over })
    saved = false
  }
  for (const listener of listeners) listener()
  return saved
}

/** For an account that has been deleted. Settings kept in other browsers stay there. */
export function forgetPreferences(userId: string): void {
  unsaved.delete(userId)
  last.delete(userId)
  try {
    window.localStorage.removeItem(preferencesKey(userId))
  } catch {
    // Storage is blocked, so nothing was kept in it.
  }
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
