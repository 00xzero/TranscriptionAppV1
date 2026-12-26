export const PREFERRED_DEVICE_KEY = 'recording.preferredDeviceId'

const listeners = new Set<() => void>()

export function readSavedDeviceId(): string | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage.getItem(PREFERRED_DEVICE_KEY)
  } catch {
    return null
  }
}

export function saveDeviceId(id: string | null): void {
  if (typeof window === 'undefined') return
  try {
    if (id) {
      window.localStorage.setItem(PREFERRED_DEVICE_KEY, id)
    } else {
      window.localStorage.removeItem(PREFERRED_DEVICE_KEY)
    }
  } catch {
    // localStorage may be disabled — non-fatal
  }
  listeners.forEach((listener) => listener())
}

/** Hears of a new choice, made here or in another tab. */
export function subscribeToSavedDevice(listener: () => void): () => void {
  // A null key means the whole store was cleared.
  const onStorage = (event: StorageEvent) => {
    if (event.key === PREFERRED_DEVICE_KEY || event.key === null) listener()
  }
  listeners.add(listener)
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}
