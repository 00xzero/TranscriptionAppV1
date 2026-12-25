import { dayAtUtc } from '@/core/transcripts/meeting-date'

/**
 * Sums over calendar days, YYYY-MM-DD, for a calendar to draw and move
 * through. They are done in UTC, where every day is 24 hours long, so no time
 * zone or clock change can move one.
 */

const toDay = (at: Date) => at.toISOString().slice(0, 10)

export function addDays(day: string, days: number): string {
  const at = dayAtUtc(day)
  at.setUTCDate(at.getUTCDate() + days)
  return toDay(at)
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
}

/** The same day some months away, or that month's last day when it is shorter. */
export function addMonths(day: string, months: number): string {
  const at = dayAtUtc(day)
  const date = at.getUTCDate()
  at.setUTCDate(1)
  at.setUTCMonth(at.getUTCMonth() + months)
  at.setUTCDate(Math.min(date, daysInMonth(at.getUTCFullYear(), at.getUTCMonth())))
  return toDay(at)
}

/** Days since Monday: 0 to 6. */
export function weekday(day: string): number {
  return (dayAtUtc(day).getUTCDay() + 6) % 7
}

/** A month as weeks from Monday, with null where a week runs into another month. */
export function monthWeeks(day: string): (string | null)[][] {
  const first = `${day.slice(0, 7)}-01`
  const at = dayAtUtc(first)
  const count = daysInMonth(at.getUTCFullYear(), at.getUTCMonth())
  const cells: (string | null)[] = Array.from({ length: weekday(first) }, () => null)
  for (let i = 0; i < count; i++) cells.push(addDays(first, i))
  while (cells.length % 7 !== 0) cells.push(null)
  return Array.from({ length: cells.length / 7 }, (_, week) => cells.slice(week * 7, week * 7 + 7))
}
