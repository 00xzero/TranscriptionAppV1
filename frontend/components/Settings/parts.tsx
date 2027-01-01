import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { Check } from 'lucide-react'
import { Accordion, AccordionContent, AccordionItem } from '@/components/ui/accordion'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { hasMovedOn } from '@/lib/hasMovedOn'
import { cn } from '@/lib/utils'
import { settingEntry, type SettingId } from './sections'

/** Marks what closes by itself on Escape, which Settings then leaves alone. */
export const OWN_ESCAPE = 'data-own-escape'
export const ownEscape = (close: () => void) => ({
  [OWN_ESCAPE]: '',
  onKeyDown: (event: KeyboardEvent) => { if (event.key === 'Escape') close() },
})

export const rowId = (id: SettingId) => `setting-${id}`
export const rowLabelId = (id: SettingId) => `setting-${id}-label`

/** A small word about the thing beside it. */
export const TAG = 'shrink-0 rounded-full border border-border px-2.5 py-0.5 text-[11px] font-medium text-muted'

/** Something that is set up: a green tick and its word. */
export function Ticked({ children }: { children: ReactNode }) {
  return (
    <span className="flex items-center gap-1.5 text-[13px] text-foreground">
      <span className="flex h-4 w-4 items-center justify-center rounded-full bg-emerald-700 text-solid-foreground">
        <Check className="h-2.5 w-2.5" strokeWidth={3.5} aria-hidden="true" />
      </span>
      {children}
    </span>
  )
}

export function ComingSoon({ id }: { id?: string }) {
  return (
    <span id={id} className={TAG}>
      Coming soon
    </span>
  )
}

export function Hint({ id, children, className }: { id?: string; children: ReactNode; className?: string }) {
  return <p id={id} className={cn('mt-0.5 text-[13px] leading-snug text-muted', className)}>{children}</p>
}

export function Group({ title, hint, children }: { title?: string; hint?: ReactNode; children: ReactNode }) {
  const titleId = useId()
  return (
    <section aria-labelledby={title ? titleId : undefined} className="mb-10 last:mb-0">
      {title && <h3 id={titleId} className="text-[15px] font-semibold text-foreground">{title}</h3>}
      {hint && <Hint>{hint}</Hint>}
      <div className="divide-y divide-subtle-border">{children}</div>
    </section>
  )
}

/**
 * One setting: its name and what it does on the left, its control on the right.
 * A placeholder shows "Coming soon" where the control would be, whatever it is
 * given, so nothing that doesn't work can look as if it does.
 */
export function Row({ id, hint, children, below, decidedBy, onEscape }: {
  id: SettingId
  hint?: ReactNode
  /** The control. */
  children?: ReactNode
  /** What needs the full width, under the name. */
  below?: ReactNode
  /** The setting that decides this one for now. Greyed out, like its control, and a screen reader says why. */
  decidedBy?: SettingId | false
  /** Given while something is open in the row: Escape closes that, not Settings. */
  onEscape?: () => void
}) {
  const { label, comingSoon } = settingEntry(id)
  // A screen reader says these of the row a search led to.
  const about = cn(comingSoon && `soon-${id}`, hint && `about-${id}`, decidedBy && `decided-${id}`)
  return (
    <div
      id={rowId(id)}
      // A search result lands here.
      tabIndex={-1}
      role="group"
      aria-labelledby={rowLabelId(id)}
      aria-describedby={about || undefined}
      {...(onEscape && ownEscape(onEscape))}
      className="rounded-sm py-3 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-trust-blue/50"
    >
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-6 gap-y-2 sm:flex-nowrap">
        <div className={cn('min-w-0', decidedBy && 'opacity-50')}>
          <p id={rowLabelId(id)} className="text-sm text-foreground">{label}</p>
          {hint && <Hint id={`about-${id}`}>{hint}</Hint>}
          {decidedBy && <span id={`decided-${id}`} className="sr-only">Turn off {settingEntry(decidedBy).label} to change this.</span>}
        </div>
        {comingSoon ? <ComingSoon id={`soon-${id}`} /> : children}
      </div>
      {!comingSoon && below}
    </div>
  )
}

/** What opens under a row's name, in place of a window on top of Settings. */
export function RowPanel({ open, label, children }: { open: boolean; label: string; children: ReactNode }) {
  return (
    <Accordion type="single" value={open ? 'panel' : ''}>
      <AccordionItem value="panel" className="border-b-0">
        <AccordionContent
          // While it folds away, nothing in it can be pressed.
          inert={!open}
          aria-label={label}
          aria-labelledby={undefined}
          className="pb-1 pt-3"
          // Opened near the bottom of the list, it would be out of sight.
          onAnimationEnd={(event) => { if (open && event.target === event.currentTarget) event.currentTarget.scrollIntoView({ block: 'nearest' }) }}
        >
          <div className="rounded-lg bg-subtle p-4">{children}</div>
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  )
}

/** The button that opens something in its row. It has the focus again once that closes, unless someone has moved on. */
export function useRowButton(id: SettingId, open: boolean): RefObject<HTMLButtonElement | null> {
  const button = useRef<HTMLButtonElement>(null)
  const wasOpen = useRef(open)
  useEffect(() => {
    const closed = wasOpen.current && !open
    wasOpen.current = open
    if (!closed) return
    const row = document.getElementById(rowId(id))
    if (hasMovedOn(row)) return
    button.current?.focus()
    // It can't take it while the setting is being read again.
    if (document.activeElement !== button.current) row?.focus()
  }, [id, open])
  return button
}

/** The look of a drop-down here: no box, only its value and an arrow. */
export const QUIET_FIELD = 'w-auto border-transparent bg-transparent hover:bg-subtle'

/** A quiet drop-down: its value and an arrow, as wide as it needs. */
export function Choice<Value extends string>({ id, value, options, onChange, disabled }: {
  id: SettingId
  value: Value
  options: readonly { value: Value; label: string }[]
  onChange: (value: Value) => void
  disabled?: boolean
}) {
  return (
    <Select value={value} onValueChange={(next) => onChange(next as Value)} disabled={disabled}>
      <SelectTrigger
        aria-labelledby={rowLabelId(id)}
        className={cn(QUIET_FIELD, 'shrink-0')}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** Where the settings above are kept. */
export const SAVED_HERE = 'Saved for this account, in this browser only.'
export const SHARED_HERE = 'For everyone who uses this browser.'
