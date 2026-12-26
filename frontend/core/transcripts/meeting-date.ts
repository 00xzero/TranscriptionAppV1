/**
 * The day a transcript's meeting took place: the one place that says which day
 * to show. Days are plain calendar days, YYYY-MM-DD. Never read one with
 * `new Date(day)` and show it in a local time zone: west of UTC that is the
 * day before.
 */

const DAY = /^\d{4}-\d{2}-\d{2}$/
const DAY_MS = 24 * 60 * 60 * 1000
/** The database's floor (transcripts_meeting_date_plausible). */
export const EARLIEST_MEETING_DAY = '1900-01-01'

/** The calendar day of a moment, in the reader's time zone unless one is given. */
export function calendarDay(at: number | string | Date, timeZone?: string): string {
  const date = new Date(at)
  if (timeZone === undefined) {
    // Some fifty times faster than a locale's, for lists that ask for every row.
    const two = (value: number) => String(value).padStart(2, '0')
    return `${String(date.getFullYear()).padStart(4, '0')}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
  }
  // Swedish writes dates as YYYY-MM-DD.
  return date.toLocaleDateString('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
}

/** The day to show: the one set, else the day the transcript was added. */
export function meetingDay(
  transcript: { meeting_date: string | null; created_at: string },
  timeZone?: string
): string {
  return transcript.meeting_date ?? calendarDay(transcript.created_at, timeZone)
}

/** Midnight UTC of a day: show it with `timeZone: 'UTC'` and it stays that day everywhere. */
export function dayAtUtc(day: string): Date {
  return new Date(`${day}T00:00:00Z`)
}

/** "Oct 24, 2026" */
export function formatDay(day: string): string {
  return dayAtUtc(day).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}

function isRealDay(day: string): boolean {
  if (!DAY.test(day)) return false
  const at = dayAtUtc(day)
  return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(day)
}

/** Whether a day can be a meeting's: a real one, not before 1900 nor after `latest`. */
export function isMeetingDay(day: string, latest: string): boolean {
  return isRealDay(day) && day >= EARLIEST_MEETING_DAY && day <= latest
}

/**
 * A day sent with a new transcript, or null when the database would refuse it.
 * It comes from the device's clock, which may be wrong, and a wrong clock must
 * not keep a recording from being saved.
 */
export function storableMeetingDate(day: string | undefined, now = Date.now()): string | null {
  return day && isMeetingDay(day, calendarDay(now + DAY_MS, 'UTC')) ? day : null
}
