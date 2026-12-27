import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '@/lib/utils'
import { TOAST_BOX, TOAST_ERROR } from './toast'

/**
 * Looks like a toast and stands under them, but stays for as long as its
 * parent draws it: time, Escape and a swipe leave it alone, and it never takes
 * an Escape meant for a dialog. For work that is still going on, or a failure
 * that must be read. Say what it says in a live region too: it isn't one.
 */
export function Notice({ label, error = false, children }: { label: string; error?: boolean; children: ReactNode }) {
  return createPortal(
    <li
      role="group"
      aria-label={label}
      data-notice=""
      // No sliding in on a touch screen: an iPhone drops a tap made while something appears.
      className={cn(TOAST_BOX, 'order-last pointer-fine:animate-[slideUp_180ms_ease-out]', error && TOAST_ERROR)}
    >
      {children}
    </li>,
    document.querySelector('[data-toast-viewport]') ?? document.body
  )
}
