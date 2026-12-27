import { useCallback, useEffect, useRef } from 'react'

/**
 * Keyboard focus in a dialog whose rows change under it. Each button to come
 * back to has a `data-button` name; `content` goes on the dialog, which gets
 * the focus when none of them is there.
 */
export function useButtonFocus() {
  const content = useRef<HTMLDivElement>(null)
  const next = useRef<string | null>(null)

  /** Focuses the first of these buttons still there. */
  const focusOn = useCallback((names: readonly string[]) => {
    const buttons = names.map((name) => content.current?.querySelector<HTMLElement>(`[data-button="${name}"]`))
    ;(buttons.find(Boolean) ?? content.current)?.focus()
  }, [])
  /** The same, for a button that is back on the page only after the next render. */
  const focusAfterRender = useCallback((name: string) => { next.current = name }, [])
  useEffect(() => {
    if (next.current === null) return
    focusOn([next.current])
    next.current = null
  })

  return { content, focusOn, focusAfterRender }
}
