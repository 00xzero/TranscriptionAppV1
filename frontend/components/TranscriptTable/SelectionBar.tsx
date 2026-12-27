'use client'

import { useEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { IconButton } from '@/components/ui/icon-button'
import { cn } from '@/lib/utils'

/** From a tick box, Enter goes to the bar: past the last row it is a long way by Tab. */
export const focusSelectionBar = () => document.querySelector<HTMLElement>('[data-selection-bar] [data-bar-action]')?.focus()

/**
 * How many are ticked and what can be done with them (`children`), over the
 * foot of the page. It is drawn in the page's frame, not in the list, so it
 * stays in place while the list scrolls and however short it is.
 */
export function SelectionBar({ count, notShown, onShowSelected, onClear, children }: {
  count: number
  /** How many of them the list isn't showing. */
  notShown: number
  onShowSelected: () => void
  onClear: () => void
  children: ReactNode
}) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // A menu, box or dialog that Escape closes has already taken it.
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (event.target instanceof Element && event.target.closest('input:not([type="checkbox"]), textarea, [contenteditable]')) return
      onClear()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClear])

  return createPortal(
    <div className="pointer-events-none absolute inset-x-2 bottom-3 z-30 flex justify-center md:bottom-5">
      <div
        role="region"
        // No sliding in on a touch screen: an iPhone drops a tap made while something appears, such as the next tick.
        aria-label="Selected transcripts"
        data-selection-bar=""
        className="pointer-events-auto relative flex min-h-[46px] max-w-full pointer-fine:animate-[slideUp_150ms_ease-out] items-center gap-0.5 rounded-lg border border-border bg-surface py-1 pl-3 pr-1.5 text-[13px] shadow-float dark:bg-field md:pl-4"
      >
        <p className="mr-1 flex font-medium tabular-nums max-md:flex-col md:mr-2">
          <span>{count} selected</span>
          {notShown > 0 && (
            <>
              <span aria-hidden="true" className="px-1.5 max-md:hidden">·</span>
              <button
                type="button"
                onClick={onShowSelected}
                className="rounded-xs text-left text-trust-blue underline underline-offset-[3px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-trust-blue/60 dark:text-foreground"
              >
                {notShown} not shown
              </button>
            </>
          )}
        </p>
        <Divider />
        {children}
        <Divider />
        <IconButton label="Clear selection" icon={<X className="h-4 w-4" aria-hidden="true" />} onClick={onClear} />
        {/*
          Only while the keyboard is on a tick box, as it also is after Shift and
          a click. Pressing a button hides it, so it takes no room: the buttons
          would move from under the pointer, and the press be lost.
        */}
        <span aria-hidden="true" className="pointer-events-none absolute bottom-full right-0 mb-1.5 hidden rounded-sm border border-border bg-surface px-1.5 py-0.5 text-[11px] text-muted in-[main:has(input[type=checkbox]:focus-visible)]:md:block dark:bg-field">
          Enter to reach
        </span>
      </div>
    </div>,
    document.querySelector('[data-page-foot]') ?? document.body
  )
}

const Divider = () => <span aria-hidden="true" className="mx-1 h-5 w-px shrink-0 bg-border md:mx-1.5" />

/** Something to do with everything ticked. On a phone it is only its icon: there is no room for names. */
export function BarAction({ icon, label, onClick, className }: {
  icon: ReactNode
  label: string
  onClick: () => void
  className?: string
}) {
  return (
    <button
      type="button"
      data-bar-action=""
      onClick={onClick}
      className={cn(
        'inline-flex h-[34px] shrink-0 items-center gap-1.5 rounded-md px-2.5 font-medium transition-colors hover:bg-subtle-hover',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-trust-blue/60',
        className
      )}
    >
      {icon}
      <span className="max-md:sr-only">{label}</span>
    </button>
  )
}
