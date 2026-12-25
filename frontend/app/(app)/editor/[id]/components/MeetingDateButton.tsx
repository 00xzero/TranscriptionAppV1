import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { calendarDay, EARLIEST_MEETING_DAY, formatDay, isMeetingDay, meetingDay } from '@/core/transcripts/meeting-date'
import { useClockText } from '@/lib/clock'

/**
 * The day of the meeting, which opens a small form to change it. Without a
 * date of its own a transcript shows the day it was added, where the reader
 * is. The server can't know that, so UTC's stands in until the page has
 * hydrated.
 */
export function MeetingDateButton({ createdAt, meetingDate, onChange, blocked }: {
  createdAt: string
  meetingDate: string | null
  /** Null goes back to the day the transcript was added. */
  onChange: (date: string | null) => void
  blocked: boolean
}) {
  const [open, setOpen] = useState(false)
  const transcript = { meeting_date: meetingDate, created_at: createdAt }
  const day = useClockText(() => meetingDay(transcript), meetingDay(transcript, 'UTC'))

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Meeting date, ${formatDay(day)}. Change`}
          className="-mx-1 rounded-sm px-1 uppercase transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 data-[state=open]:text-foreground"
        >
          {formatDay(day)}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72" aria-label="Meeting date">
        <MeetingDateForm
          // Starts again on a date that arrives while it is open, so Save can't put the old one back.
          key={meetingDate}
          day={day}
          addedOn={createdAt}
          isSet={meetingDate !== null}
          blocked={blocked}
          onDone={(change) => {
            setOpen(false)
            if (change) onChange(change.date)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

/** Mounted only while open, so it starts from the day shown each time. */
function MeetingDateForm({ day, addedOn, isSet, blocked, onDone }: {
  day: string
  addedOn: string
  isSet: boolean
  blocked: boolean
  onDone: (change?: { date: string | null }) => void
}) {
  const [picked, setPicked] = useState(day)
  const [refused, setRefused] = useState(false)
  const today = useClockText(() => calendarDay(Date.now()), '')
  const inputId = useId()
  const errorId = useId()
  const showError = refused && !isMeetingDay(picked, today)

  return (
    <form
      noValidate
      className="flex flex-col gap-3 text-sm"
      onSubmit={(event) => {
        event.preventDefault()
        if (picked === day) onDone()
        else if (!isMeetingDay(picked, today)) setRefused(true)
        else if (!blocked) onDone({ date: picked })
      }}
    >
      <div>
        <label htmlFor={inputId} className="mb-1.5 block font-medium">When was this meeting?</label>
        <Input
          id={inputId}
          type="date"
          value={picked}
          min={EARLIEST_MEETING_DAY}
          max={today}
          onChange={(event) => setPicked(event.target.value)}
          // The browser draws the calendar icon: it needs telling that the field is dark.
          className="dark:[color-scheme:dark]"
          aria-invalid={showError ? true : undefined}
          aria-describedby={showError ? errorId : undefined}
        />
        {showError && (
          <p id={errorId} role="alert" className="mt-1.5 text-ember-red">
            {picked > today ? 'Choose today or an earlier day.' : 'Choose a day.'}
          </p>
        )}
      </div>
      <p className="text-muted">Added on {formatDay(calendarDay(addedOn))}.</p>
      {isSet && (
        <button
          type="button"
          disabled={blocked}
          onClick={() => onDone({ date: null })}
          className="self-start rounded-sm text-foreground underline underline-offset-2 hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:opacity-50"
        >
          Use the day it was added
        </button>
      )}
      <div className="flex justify-end gap-2">
        <Button size="sm" type="button" onClick={() => onDone()}>Cancel</Button>
        <Button size="sm" type="submit" variant="primary" disabled={blocked}>Save</Button>
      </div>
    </form>
  )
}
