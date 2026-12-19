import type { SessionSnapshot } from './sessionTypes'

export const MICROPHONE_MUTED_WARNING =
  'Your microphone is temporarily unavailable. New audio may not be recorded until it becomes available again.'

/** One warning surface, with sustained mute taking priority over stale chunks. */
export function captureWarning(snapshot: SessionSnapshot): string | null {
  if (snapshot.state !== 'recording' && snapshot.state !== 'paused') return null
  return snapshot.microphoneMuted ? MICROPHONE_MUTED_WARNING : snapshot.captureHealthWarning
}
