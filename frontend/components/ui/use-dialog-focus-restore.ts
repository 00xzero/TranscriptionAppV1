"use client"

import { useCallback, useRef, useState } from 'react'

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

    // A dialog chosen from a menu outlives the menu, but not the button that opened it.
    const menu = document.activeElement?.closest('[role="menu"]')
    const activeElement = (menu && document.getElementById(menu.getAttribute('aria-labelledby') ?? '')) ?? document.activeElement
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

  const hasCaptured = useCallback(() => previousFocusRef.current !== null, [])

  return { captureFocus, restoreFocus, hasCaptured }
}

/**
 * The same for every dialog, built into both dialog contents. Radix only returns
 * focus to a DialogTrigger, and ours are opened from state, menus and addresses.
 * A dialog that says where focus goes, by preventing the default on closing, keeps
 * its own way.
 *
 * `note` is for `NoteOpener`; the rest goes on the content.
 */
export function useReturnToOpener(onCloseAutoFocus?: (event: Event) => void) {
  const { captureFocus, restoreFocus, hasCaptured } = useDialogFocusRestore()
  return {
    note: captureFocus,
    onCloseAutoFocus: (event: Event) => {
      onCloseAutoFocus?.(event)
      if (event.defaultPrevented || !hasCaptured()) return
      event.preventDefault()
      restoreFocus()
    },
  }
}

/**
 * Put inside a dialog's content: it reads the focus as the content is first drawn,
 * before a field with `autoFocus` can take it.
 */
export function NoteOpener({ note }: { note: () => void }) {
  useState(note)
  return null
}
