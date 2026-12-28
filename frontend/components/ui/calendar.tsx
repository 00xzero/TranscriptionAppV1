'use client'

import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { addDays, addMonths, monthWeeks, weekday } from '@/core/calendar'
import { dayAtUtc } from '@/core/transcripts/meeting-date'
import { cn } from '@/lib/utils'

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']
const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60'

/**
 * The weekday names and six weeks, the most a month runs over. Every month and
 * the year take it, or a popover short of room would change sides between them.
 */
const VIEW_HEIGHT = 'min-h-[194px]'

/** Stripes: days taken in around the ones chosen. */
const AROUND = '[background:repeating-linear-gradient(135deg,color-mix(in_oklab,var(--accent)_18%,transparent)_0_3px,transparent_3px_7px)]'

const say = (day: string, options: Intl.DateTimeFormatOptions) =>
  dayAtUtc(day).toLocaleDateString('en-US', { ...options, timeZone: 'UTC' })

type Days = { from: string; to: string }

/**
 * A small calendar to pick from: a month of days, or a year of months to get
 * further back quickly. Days are calendar days, YYYY-MM-DD. It focuses the
 * picked day as it opens; the arrow keys, Home, End, Page Up and Page Down
 * move from there.
 *
 * It picks one day, `value`. Given a `range` it shows that instead, `value`
 * only says where to open, and a month can be picked whole.
 */
export function Calendar({ value, min, max, today, disabled = false, onPick, range, openOn = 'days', onPickMonth, meetings }: {
  value: string
  min: string
  max: string
  today: string
  disabled?: boolean
  onPick: (day: string) => void
  /** The days chosen, or null for none yet, and those taken in around them. */
  range?: { chosen: Days | null; around: Days | null }
  openOn?: 'days' | 'months'
  /** Picks a month, YYYY-MM. Without it a month only leads to its days. */
  onPickMonth?: (month: string) => void
  /** How many meetings a day has. */
  meetings?: ReadonlyMap<string, number>
}) {
  const within = (day: string) => (day < min ? min : day > max ? max : day)
  // The day the keyboard is on. The month shown is always its month.
  const [active, setActive] = useState(value)
  const [view, setView] = useState<'days' | 'months'>(openOn)
  const [shownValue, setShownValue] = useState(value)
  if (shownValue !== value) {
    setShownValue(value)
    setActive(value)
  }

  const activeRef = useRef<HTMLButtonElement>(null)
  const focusActive = useRef(true)
  const onDays = useRef(false)
  const shown = useRef(value)
  useEffect(() => {
    // A value changed from outside takes the keyboard with it if it was on the
    // days, so Enter can't pick another one. Other buttons keep it.
    const wanted = focusActive.current || (shown.current !== value && onDays.current)
    focusActive.current = false
    shown.current = value
    if (!wanted) return
    activeRef.current?.focus()
  }, [active, view, value])

  const moveTo = (day: string) => {
    const next = within(day)
    // Nothing redraws when it stays put, and the focus asked for would come later.
    if (next === active) return
    focusActive.current = true
    setActive(next)
  }

  const step = view === 'days' ? 1 : 12
  // As much of the date as the view turns by: the month, or the year.
  const page = (day: string) => day.slice(0, view === 'days' ? 7 : 4)
  const unit = view === 'days' ? 'month' : 'year'

  const picks = range ? range.chosen : { from: value, to: value }
  const isPicked = (days: Days) => !!picks && days.from >= picks.from && days.to <= picks.to
  const isAround = (days: Days) => !!range?.around && days.to >= range.around.from && days.from <= range.around.to
  const heldIn = (month: string) => {
    let count = 0
    for (const [day, held] of meetings ?? []) if (day.startsWith(month)) count += held
    return count
  }
  const sayMeetings = (count: number) => `${count} ${count === 1 ? 'meeting' : 'meetings'}`

  const onMonthKeyDown = (event: React.KeyboardEvent) => {
    const months = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3, PageUp: -12, PageDown: 12 }[event.key]
    if (!months) return
    event.preventDefault()
    moveTo(addMonths(active, months))
  }

  const onDayKeyDown = (event: React.KeyboardEvent) => {
    const to = {
      ArrowLeft: () => addDays(active, -1),
      ArrowRight: () => addDays(active, 1),
      ArrowUp: () => addDays(active, -7),
      ArrowDown: () => addDays(active, 7),
      Home: () => addDays(active, -weekday(active)),
      End: () => addDays(active, 6 - weekday(active)),
      PageUp: () => addMonths(active, -1),
      PageDown: () => addMonths(active, 1),
    }[event.key]
    if (!to) return
    event.preventDefault()
    moveTo(to())
  }

  const turn = (direction: -1 | 1) => {
    const off = direction < 0 ? page(active) <= page(min) : page(active) >= page(max)
    const Icon = direction < 0 ? ChevronLeft : ChevronRight
    return (
      <button
        type="button"
        aria-label={`${direction < 0 ? 'Previous' : 'Next'} ${unit}`}
        // Not `disabled`, which would drop the keyboard's place on reaching the end.
        aria-disabled={off || undefined}
        onClick={() => { if (!off) setActive(within(addMonths(active, direction * step))) }}
        className={cn(
          'grid h-7 w-7 place-items-center rounded-md text-muted transition-colors',
          off ? 'cursor-default opacity-30' : 'hover:bg-subtle hover:text-foreground',
          FOCUS_RING
        )}
      >
        <Icon className="h-4 w-4" aria-hidden="true" />
      </button>
    )
  }

  return (
    <div className={cn('text-foreground', disabled && 'opacity-50')}>
      <div className="mb-2.5 flex items-center">
        <span aria-live="polite" className="flex-1 whitespace-nowrap pl-2 font-serif text-[17px] italic leading-none">
          {view === 'days' ? say(active, { month: 'long', year: 'numeric' }) : active.slice(0, 4)}
        </span>
        {turn(-1)}
        {turn(1)}
        <div role="group" aria-label="Show" className="ml-1.5 flex gap-0.5 rounded-md border border-border p-0.5">
          {(['days', 'months'] as const).map((name) => (
            <button
              key={name}
              type="button"
              aria-pressed={view === name}
              onClick={() => setView(name)}
              className={cn(
                'rounded-[4px] px-1.5 py-0.5 text-[11px] capitalize transition-colors',
                view === name ? 'bg-accent/20 text-foreground' : 'text-muted hover:text-foreground',
                FOCUS_RING
              )}
            >
              {name}
            </button>
          ))}
        </div>
      </div>

      {view === 'days' ? (
        <div
          role="grid"
          aria-label={say(active, { month: 'long', year: 'numeric' })}
          onKeyDown={onDayKeyDown}
          onFocus={() => { onDays.current = true }}
          // A day that goes with its month leaves the focus nowhere: it still counts as on the days.
          onBlur={(event) => { if (event.relatedTarget) onDays.current = false }}
          className={VIEW_HEIGHT}
        >
          <div role="row" className="grid grid-cols-7 pb-1.5 text-center font-mono text-[11px] leading-5 text-muted">
            {WEEKDAYS.map((name) => <span key={name} role="columnheader">{name}</span>)}
          </div>
          {monthWeeks(active).map((week, index) => (
            <div key={index} role="row" className="grid grid-cols-7">
              {week.map((day, column) => {
                if (!day) return <span key={column} role="gridcell" />
                const off = disabled || day < min || day > max
                const picked = isPicked({ from: day, to: day })
                // The ends of a range are solid, and the days between them a band.
                const selected = picked && (day === picks?.from || day === picks?.to)
                const held = meetings?.get(day) ?? 0
                return (
                  // By day, so a button never becomes another month's day under the keyboard.
                  <span
                    key={day}
                    role="gridcell"
                    aria-selected={picked}
                    className={cn(
                      'grid place-items-center',
                      picked && picks?.from !== picks?.to && 'bg-accent/15',
                      range && picked && day === picks?.from && 'rounded-l-full',
                      range && picked && day === picks?.to && 'rounded-r-full',
                      !picked && isAround({ from: day, to: day }) && AROUND
                    )}
                  >
                    <button
                      ref={day === active ? activeRef : undefined}
                      type="button"
                      tabIndex={day === active ? 0 : -1}
                      aria-label={say(day, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) + (held ? `, ${sayMeetings(held)}` : '')}
                      aria-current={day === today ? 'date' : undefined}
                      aria-disabled={off || undefined}
                      onClick={() => { if (!off) onPick(day) }}
                      className={cn(
                        'relative grid h-7 w-7 place-items-center rounded-full text-[13px] tabular-nums transition-colors',
                        selected ? 'bg-accent font-medium text-accent-foreground' : off ? 'cursor-default' : 'hover:bg-subtle-hover',
                        day === today && !selected && 'ring-1 ring-inset ring-muted',
                        (day < min || day > max) && !selected && 'opacity-30',
                        FOCUS_RING, 'focus-visible:ring-offset-2 focus-visible:ring-offset-surface'
                      )}
                    >
                      {Number(day.slice(8))}
                      {held > 0 && (
                        <span aria-hidden="true" className={cn('absolute bottom-0.5 h-1 w-1 rounded-full', selected ? 'bg-accent-foreground' : 'bg-accent dark:bg-foreground/60')} />
                      )}
                    </button>
                  </span>
                )
              })}
            </div>
          ))}
        </div>
      ) : (
        <div role="group" aria-label={active.slice(0, 4)} onKeyDown={onMonthKeyDown} className={cn('grid grid-cols-3 gap-1', VIEW_HEIGHT)}>
          {Array.from({ length: 12 }, (_, index) => {
            const month = `${active.slice(0, 4)}-${String(index + 1).padStart(2, '0')}`
            const off = month < min.slice(0, 7) || month > max.slice(0, 7)
            const days = { from: `${month}-01`, to: addDays(addMonths(`${month}-01`, 1), -1) }
            const selected = range ? isPicked(days) : month === value.slice(0, 7)
            const partly = !selected && !!range && !!picks && days.to >= picks.from && days.from <= picks.to
            const held = heldIn(month)
            return (
              <button
                key={month}
                ref={month === active.slice(0, 7) ? activeRef : undefined}
                type="button"
                tabIndex={month === active.slice(0, 7) ? 0 : -1}
                aria-label={say(`${month}-01`, { month: 'long', year: 'numeric' }) + (held ? `, ${sayMeetings(held)}` : '')}
                aria-current={!range && selected ? 'true' : undefined}
                aria-pressed={range ? selected : undefined}
                disabled={off}
                onClick={() => {
                  focusActive.current = true
                  setActive(within(addMonths(active, index + 1 - Number(active.slice(5, 7)))))
                  if (onPickMonth) onPickMonth(month)
                  else setView('days')
                }}
                className={cn(
                  'rounded-md text-[13px] transition-colors disabled:cursor-default disabled:opacity-30',
                  partly && 'bg-accent/15',
                  !partly && !selected && isAround(days) && AROUND,
                  selected ? 'bg-accent font-medium text-accent-foreground' : 'enabled:hover:bg-subtle-hover',
                  FOCUS_RING
                )}
              >
                {say(`${month}-01`, { month: 'short' })}
                {meetings && (
                  <span aria-hidden="true" className={cn('block text-[11px] leading-tight', selected ? 'text-accent-foreground' : 'text-muted')}>
                    {held ? sayMeetings(held) : '–'}
                  </span>
                )}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
