import { useCallback, useRef, useState } from 'react'

/**
 * Runs an action one press at a time. When it returns a promise, `busy` is true
 * until that settles, either way, so the button can show it is being worked on.
 */
export function useBusyAction(action: () => unknown): { busy: boolean; run: () => void } {
  const running = useRef(false)
  const [busy, setBusy] = useState(false)
  const run = useCallback(() => {
    if (running.current) return
    const result = action()
    if (!(result instanceof Promise)) return
    running.current = true
    setBusy(true)
    const done = () => {
      running.current = false
      setBusy(false)
    }
    result.then(done, done)
  }, [action])
  return { busy, run }
}
