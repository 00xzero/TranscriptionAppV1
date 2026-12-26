/**
 * The date filter: ready-made ranges and exact days. Everything is counted in
 * calendar days, so a clock change can't move an edge. Presets are kept by
 * name and worked out from today, so "Last 7 days" is still that tomorrow.
 */
import { addDays, addMonths } from '@/core/calendar'
import { dayAtUtc, formatDay } from '@/core/transcripts/meeting-date'

export const DATE_PRESETS = [
  { preset: 'week', label: 'Last 7 days' },
  { preset: 'month', label: 'Last 30 days' },
  { preset: 'quarter', label: 'Last 3 months' },
  { preset: 'this-year', label: 'This year' },
  { preset: 'last-year', label: 'Last year' },
] as const
export type DatePreset = (typeof DATE_PRESETS)[number]['preset']

export type DayRange = { from: string; to: string }
/** `around` also takes in the two weeks either side. */
export type DateChoice = { preset: DatePreset } | (DayRange & { around: boolean })

const AROUND_DAYS = 14

function presetRange(preset: DatePreset, today: string): DayRange {
  const year = Number(today.slice(0, 4))
  switch (preset) {
    case 'week': return { from: addDays(today, -6), to: today }
    case 'month': return { from: addDays(today, -29), to: today }
    case 'quarter': return { from: addDays(addMonths(today, -3), 1), to: today }
    case 'this-year': return { from: `${year}-01-01`, to: today }
    case 'last-year': return { from: `${year - 1}-01-01`, to: `${year - 1}-12-31` }
  }
}

/** The days chosen, before `around` widens them. */
export function chosenDays(choice: DateChoice, today: string): DayRange {
  return 'preset' in choice ? presetRange(choice.preset, today) : { from: choice.from, to: choice.to }
}

/** The days really searched, both included. */
export function searchedDays(choice: DateChoice, today: string): DayRange {
  const { from, to } = chosenDays(choice, today)
  if ('preset' in choice || !choice.around) return { from, to }
  const wide = addDays(to, AROUND_DAYS)
  // No meeting is still to come, so it is never widened past today. This month still runs to its own end.
  const last = to > today ? to : today
  return { from: addDays(from, -AROUND_DAYS), to: wide > last ? last : wide }
}

export function monthRange(month: string): DayRange {
  const from = `${month}-01`
  return { from, to: addDays(addMonths(from, 1), -1) }
}

/** Whether a range is one or more months from end to end. */
export function isWholeMonths({ from, to }: DayRange): boolean {
  return from.endsWith('-01') && to === monthRange(to.slice(0, 7)).to
}

/** "Apr 3 – 20, 2026", "Mar – May 2026", "April 2026". With `writeDay`, days are written its way and only whole months aren't. */
export function formatDays(range: DayRange, writeDay?: (day: string) => string): string {
  const { from, to } = range
  if (from === to) return (writeDay ?? formatDay)(from)
  const months = isWholeMonths(range)
  if (writeDay && !months) return `${writeDay(from)} – ${writeDay(to)}`
  if (months && from.slice(0, 7) === to.slice(0, 7)) {
    return dayAtUtc(from).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  }
  return new Intl.DateTimeFormat('en-US', {
    ...(months ? {} : { day: 'numeric' }), month: 'short', year: 'numeric', timeZone: 'UTC',
  }).formatRange(dayAtUtc(from), dayAtUtc(to))
}

/** As the filter's chip says it. */
export function dateLabel(choice: DateChoice, writeDays: (range: DayRange) => string = formatDays): string {
  if ('preset' in choice) return DATE_PRESETS.find(({ preset }) => preset === choice.preset)!.label
  return choice.around ? `Around ${writeDays(choice)}` : writeDays(choice)
}
