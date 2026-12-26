'use client'

import { useEffect, useMemo, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import type { MeetingDays } from '@/contracts/search'
import { countLabel } from '@/components/Projects/format'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { Switch } from '@/components/ui/switch'
import { chosenDays, DATE_PRESETS, isWholeMonths, monthRange, searchedDays, type DateChoice } from '@/core/search/date-range'
import { requestFilters } from '@/core/search/filters'
import { EARLIEST_MEETING_DAY } from '@/core/transcripts/meeting-date'
import { fetchMeetingDays } from '@/lib/supabase/queries'
import type { Search } from '@/lib/search/useSearch'
import { useDates } from '@/lib/settings/DateFormats'
import { cn } from '@/lib/utils'

const RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60'

/**
 * When the meeting was: a ready-made range, or days and months picked on the
 * calendar. It is a draft until Apply, so the results don't jump about
 * between the first day and the last.
 */
export function DateFilter({ search, onDone }: { search: Search; onDone: () => void }) {
  const { today } = search
  const dates = useDates()
  const applied = search.filters.find((filter) => filter.kind === 'date')?.choice ?? null
  const [draft, setDraft] = useState<DateChoice | null>(applied)
  /** Which end the next day picked sets. */
  const [end, setEnd] = useState<'from' | 'to'>('from')
  const days = draft && chosenDays(draft, today)
  const searched = draft && searchedDays(draft, today)
  const around = !!draft && 'around' in draft && draft.around
  const [showing, setShowing] = useState(days ? days.to : today)

  const meetings = useMeetingDays(search)
  const held = useMemo(() => meetings && new Map(meetings.map(({ day, count }) => [day, count])), [meetings])
  const count = meetings?.reduce((sum, { day, count: some }) =>
    sum + (!searched || (day >= searched.from && day <= searched.to) ? some : 0), 0)

  const set = (range: { from: string; to: string }, at: string) => {
    setDraft({ ...range, around })
    setShowing(at)
  }
  const pickDay = (day: string) => {
    if (end === 'from' || !days) {
      set({ from: day, to: day }, day)
      setEnd('to')
      return
    }
    // Picked back to front, the two change places.
    set(day < days.from ? { from: day, to: days.from } : { from: days.from, to: day }, day)
    setEnd('from')
  }
  const pickMonth = (month: string) => {
    const picked = monthRange(month)
    const single = !!days && isWholeMonths(days) && days.from.slice(0, 7) === days.to.slice(0, 7)
    setEnd('from')
    // A second month makes a run of them. The same one again takes it off.
    if (single && days.from === picked.from) {
      setDraft(null)
      setShowing(picked.from)
    } else if (single) {
      set(picked.from < days.from ? { from: picked.from, to: days.to } : { from: days.from, to: picked.to }, picked.from)
    } else set(picked, picked.from)
  }
  const apply = () => {
    if (draft) search.addFilter({ kind: 'date', choice: draft })
    else if (applied) search.removeFilter('date')
    onDone()
  }

  const presetClass = (on: boolean) => cn(
    'whitespace-nowrap rounded-md px-2 py-1.5 text-left text-xs transition-colors',
    on ? 'bg-accent/15 font-medium text-foreground' : 'text-muted hover:bg-subtle hover:text-foreground',
    RING
  )

  return (
    <div className="grid grid-cols-[116px_minmax(0,1fr)]">
      <div role="group" aria-label="Ready-made ranges" className="flex flex-col gap-0.5 border-r border-border p-1.5">
        <button type="button" aria-pressed={!draft} className={presetClass(!draft)} onClick={() => { setDraft(null); setEnd('from') }}>Any time</button>
        {DATE_PRESETS.map(({ preset, label }) => {
          const on = !!draft && 'preset' in draft && draft.preset === preset
          return (
            <button
              key={preset}
              type="button"
              aria-pressed={on}
              className={presetClass(on)}
              onClick={() => {
                setDraft({ preset })
                setShowing(chosenDays({ preset }, today).to)
                setEnd('from')
              }}
            >
              {label}
            </button>
          )
        })}
      </div>
      <div className="min-w-0 p-3">
        <div className="mb-3 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1.5">
          <DayField label="From" day={days?.from} next={end === 'from'} onClick={() => setEnd('from')} />
          <ArrowRight className="h-3 w-3 text-muted" aria-hidden="true" />
          <DayField label="To" day={days?.to} next={end === 'to'} onClick={() => { if (days) setEnd('to') }} />
        </div>
        <Calendar
          value={showing}
          min={EARLIEST_MEETING_DAY}
          max={today}
          today={today}
          range={{ chosen: days, around: around ? searched : null }}
          openOn={days && isWholeMonths(days) ? 'months' : 'days'}
          meetings={held ?? undefined}
          onPick={pickDay}
          onPickMonth={pickMonth}
        />
      </div>
      <div className="col-span-2 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-2.5 border-t border-border px-3 py-2.5 text-xs">
        <label className={cn('flex items-center gap-2', !(draft && 'from' in draft) && 'opacity-50')}>
          <Switch
            checked={around}
            disabled={!(draft && 'from' in draft)}
            onCheckedChange={(on) => { if (draft && 'from' in draft) setDraft({ ...draft, around: on }) }}
          />
          Give or take two weeks
        </label>
        <span aria-live="polite" className="text-right text-muted">{count === undefined ? '' : countLabel(count, 'meeting', 'meetings')}</span>
        {/* The days really searched. */}
        <span>{searched ? dates.calendarDays(searched) : 'Any time'}</span>
        <span className="flex gap-1.5">
          <Button size="sm" onClick={onDone}>Cancel</Button>
          <Button size="sm" variant="primary" onClick={apply}>Apply</Button>
        </span>
      </div>
    </div>
  )
}

function DayField({ label, day, next, onClick }: { label: string; day: string | undefined; next: boolean; onClick: () => void }) {
  const dates = useDates()
  return (
    <button
      type="button"
      aria-pressed={next}
      aria-label={`${label}: ${day ? dates.calendarDay(day) : 'not chosen'}`}
      onClick={onClick}
      className={cn(
        'h-7 truncate rounded-md border bg-field/50 px-2 text-left text-xs tabular-nums transition-colors',
        next ? 'border-accent' : 'border-border hover:border-muted',
        !day && 'text-muted',
        RING
      )}
    >
      {day ? dates.calendarDay(day) : label}
    </button>
  )
}

/** How many meetings each day has under the other filters. Null until known; the calendar works without. */
function useMeetingDays(search: Search): MeetingDays | null {
  const [meetings, setMeetings] = useState<MeetingDays | null>(null)
  const others = JSON.stringify(requestFilters(search.filters.filter(({ kind }) => kind !== 'date'), search.today))
  useEffect(() => {
    const stop = new AbortController()
    fetchMeetingDays(JSON.parse(others), Intl.DateTimeFormat().resolvedOptions().timeZone, stop.signal)
      .then((days) => { if (!stop.signal.aborted) setMeetings(days) }, () => {})
    return () => stop.abort()
  }, [others])
  return meetings
}
