"use client"

import { useCallback, useRef } from 'react'

/**
 * Gives focus back to what had it before a dialog opened, or, once that has
 * gone from the page or can't be used, to what `fallback` finds.
 */
export function useDialogFocusRestore(fallback?: () => HTMLElement | null) {
  const previousFocusRef = useRef<HTMLElement | null>(null)

  const captureFocus = useCallback(() => {
    if (typeof document === 'undefined') {
      return
    }

    const activeElement = document.activeElement
    previousFocusRef.current =
      activeElement instanceof HTMLElement && activeElement !== document.body
        ? activeElement
        : null
  }, [])

  const restoreFocus = useCallback((options?: FocusOptions) => {
    const previousFocus = previousFocusRef.current
    window.setTimeout(() => {
      const target = previousFocus?.isConnected && !previousFocus.matches(':disabled') ? previousFocus : fallback?.()
      target?.focus(options)
    }, 0)
  }, [fallback])

  return { captureFocus, restoreFocus }
}
