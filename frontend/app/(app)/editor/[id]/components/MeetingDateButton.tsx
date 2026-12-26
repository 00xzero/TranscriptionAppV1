import { useState } from 'react'
import { Undo2 } from 'lucide-react'
import { Calendar } from '@/components/ui/calendar'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { calendarDay, EARLIEST_MEETING_DAY, meetingDay } from '@/core/transcripts/meeting-date'
import { useClockText } from '@/lib/clock'
import { useDates } from '@/lib/settings/DateFormats'

/**
 * The day of the meeting, which opens a calendar: picking a day sets it, and
 * undo takes it back. Without a date of its own a transcript shows the day it
 * was added, where the reader is. The server can't know that, so UTC's stands
 * in until the page has hydrated.
 */
export function MeetingDateButton({ createdAt, meetingDate, onChange, blocked }: {
  createdAt: string
  meetingDate: string | null
  /** Null goes back to the day the transcript was added. */
  onChange: (date: string | null) => void
  blocked: boolean
}) {
  const [open, setOpen] = useState(false)
  const dates = useDates()
  const transcript = { meeting_date: meetingDate, created_at: createdAt }
  const day = useClockText(() => meetingDay(transcript), meetingDay(transcript, 'UTC'))
  const today = useClockText(() => calendarDay(Date.now()), '')

  const change = (date: string | null) => {
    setOpen(false)
    if (date !== day) onChange(date)
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Meeting date, ${dates.calendarDay(day)}. Change`}
          // Answers the pointer as the speakers beside it do; the margins keep the text in line with the title.
          className="-mx-2.5 -my-2 rounded-full px-2.5 py-2 uppercase transition-colors hover:bg-subtle hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-trust-blue/60 data-[state=open]:bg-subtle data-[state=open]:text-foreground"
        >
          {dates.calendarDay(day)}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[300px] p-0"
        aria-label="Meeting date"
        // The calendar focuses the day shown.
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <div className="p-3">
          <Calendar value={day} min={EARLIEST_MEETING_DAY} max={today} today={today} disabled={blocked} onPick={change} />
        </div>
        <div className="border-t border-border p-1.5 text-xs text-muted">
          {meetingDate === null ? (
            <p className="px-2 py-1.5">Showing the day it was added</p>
          ) : (
            <button
              type="button"
              disabled={blocked}
              onClick={() => change(null)}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-subtle hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:opacity-50"
            >
              <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
              Use the day added, {dates.calendarDay(calendarDay(createdAt))}
            </button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
