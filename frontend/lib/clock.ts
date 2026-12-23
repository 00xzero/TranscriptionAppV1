import { useSyncExternalStore } from 'react'

const TICK_MS = 60_000

const listeners = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | undefined

const tick = () => { for (const listener of [...listeners]) listener() }
const tickIfVisible = () => { if (document.visibilityState === 'visible') tick() }

/** One timer for the page, running only while something shows the time. */
function subscribe(listener: () => void) {
  if (listeners.size === 0) {
    timer = setInterval(tick, TICK_MS)
    // Timers barely run in a hidden tab or a sleeping computer.
    window.addEventListener('focus', tick)
    document.addEventListener('visibilitychange', tickIfVisible)
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size > 0) return
    clearInterval(timer)
    window.removeEventListener('focus', tick)
    document.removeEventListener('visibilitychange', tickIfVisible)
  }
}

/**
 * Words that depend on the time, such as "5m ago", worked out again each
 * minute and on return to the tab. Only the component using this redraws, and
 * only when its words change. `onServer` stands in until the page has
 * hydrated: a prerendered page can't know the reader's time.
 */
export function useClockText<T extends string | null>(read: () => T, onServer: T): T {
  return useSyncExternalStore(subscribe, read, () => onServer)
}
