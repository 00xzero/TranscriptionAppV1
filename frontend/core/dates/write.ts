import type { DateFormat, TimeFormat } from '@/contracts/preferences'

const two = (value: number) => String(value).padStart(2, '0')

/** A plain calendar day, YYYY-MM-DD, as `24/12/2026`, `12/24/2026` or `2026-12-24`. No time zone comes into it. */
export function writeDay(calendarDay: string, format: Exclude<DateFormat, 'automatic'>): string {
  if (format === 'iso') return calendarDay
  const [year, month, day] = calendarDay.split('-')
  return format === 'day-first' ? `${day}/${month}/${year}` : `${month}/${day}/${year}`
}

/** The same for the day of a moment, in the reader's time zone. */
export function writeDate(date: Date, format: Exclude<DateFormat, 'automatic'>): string {
  return writeDay(`${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`, format)
}

/** `2:05 pm` or `14:05`, in the reader's time zone. */
export function writeTime(date: Date, format: Exclude<TimeFormat, 'automatic'>): string {
  const [hours, minutes] = [date.getHours(), two(date.getMinutes())]
  if (format === '24-hour') return `${two(hours)}:${minutes}`
  return `${hours % 12 || 12}:${minutes} ${hours < 12 ? 'am' : 'pm'}`
}
