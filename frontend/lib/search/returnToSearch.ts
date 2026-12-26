/**
 * Marks the page search was left from, in its own history entry, so Back finds
 * search open again there. The mark says nothing of what was searched, and
 * means nothing after a reload, which forgets the search too.
 */
const KEY = 'searchLeftOpen'
const thisLoad = Math.random().toString(36).slice(2)

// With what else the entry holds: the router and the people dialog keep theirs in it.
const change = (state: Record<string, unknown>) => window.history.replaceState(state, '', window.location.href)

/** Search is being left for another page, from this one. */
export function markSearchLeft(): void {
  change({ ...window.history.state, [KEY]: thisLoad })
}

/** Whether search was left open on the page the history is at. */
export const wasSearchLeft = (): boolean => window.history.state?.[KEY] === thisLoad

/** Search was closed here, so coming back is no reason to open it. */
export function forgetSearchLeft(): void {
  if (!wasSearchLeft()) return
  const { [KEY]: _, ...rest } = window.history.state
  change(rest)
}
