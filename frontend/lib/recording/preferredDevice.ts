export const PREFERRED_DEVICE_KEY = 'recording.preferredDeviceId'

export function readSavedDeviceId(): string | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage.getItem(PREFERRED_DEVICE_KEY)
  } catch {
    return null
  }
}
