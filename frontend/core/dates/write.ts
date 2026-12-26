import type { DateFormat, TimeFormat } from '@/contracts/preferences'

const two = (value: number) => String(value).padStart(2, '0')

/** `24/12/2026`, `12/24/2026` or `2026-12-24`, in the reader's time zone. */
export function writeDate(date: Date, format: Exclude<DateFormat, 'automatic'>): string {
  const [day, month, year] = [two(date.getDate()), two(date.getMonth() + 1), date.getFullYear()]
  if (format === 'iso') return `${year}-${month}-${day}`
  return format === 'day-first' ? `${day}/${month}/${year}` : `${month}/${day}/${year}`
}

/** `2:05 pm` or `14:05`, in the reader's time zone. */
export function writeTime(date: Date, format: Exclude<TimeFormat, 'automatic'>): string {
  const [hours, minutes] = [date.getHours(), two(date.getMinutes())]
  if (format === '24-hour') return `${two(hours)}:${minutes}`
  return `${hours % 12 || 12}:${minutes} ${hours < 12 ? 'am' : 'pm'}`
}
