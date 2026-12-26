'use client'

import { createContext, useContext, useMemo, type ReactNode } from 'react'
import type { DateFormat, TimeFormat } from '@/contracts/preferences'
import { writeDate, writeDay, writeTime } from '@/core/dates/write'
import { formatDays, type DayRange } from '@/core/search/date-range'
import { formatDay } from '@/core/transcripts/meeting-date'
import { usePreferences } from './usePreferences'

export interface DateWriter {
  /** A day, as chosen in Settings, or as `automatic` writes it where nothing was. */
  day: (iso: string, automatic: (date: Date) => string) => string
  /** A day and a time of day. */
  moment: (iso: string) => string
  /** A plain calendar day, YYYY-MM-DD, such as a meeting's. It is that day in every time zone, so never pass one to `day`. */
  calendarDay: (day: string) => string
  /** The same for a run of them. Whole months keep their names. */
  calendarDays: (range: DayRange) => string
}

export function dateWriter(dateFormat: DateFormat, timeFormat: TimeFormat): DateWriter {
  const write = (date: Date, automatic: (date: Date) => string) =>
    dateFormat === 'automatic' ? automatic(date) : writeDate(date, dateFormat)
  const calendarDay = (day: string) =>
    dateFormat === 'automatic' ? formatDay(day) : writeDay(day, dateFormat)
  return {
    calendarDay,
    calendarDays: (range) => formatDays(range, dateFormat === 'automatic' ? undefined : calendarDay),
    day: (iso, automatic) => write(new Date(iso), automatic),
    moment: (iso) => {
      const date = new Date(iso)
      if (dateFormat === 'automatic' && timeFormat === 'automatic') return date.toLocaleString()
      const time = timeFormat === 'automatic' ? date.toLocaleTimeString() : writeTime(date, timeFormat)
      return `${write(date, (day) => day.toLocaleDateString())}, ${time}`
    },
  }
}

const DateFormats = createContext<DateWriter>(dateWriter('automatic', 'automatic'))

/** One reader of the setting for the whole app, so a long list doesn't read storage for every row. */
export function DateFormatsProvider({ children }: { children: ReactNode }) {
  const { dateFormat, timeFormat } = usePreferences().preferences
  const writer = useMemo(() => dateWriter(dateFormat, timeFormat), [dateFormat, timeFormat])
  return <DateFormats.Provider value={writer}>{children}</DateFormats.Provider>
}

/** Writes dates as chosen in Settings. Everything on screen that shows a date uses it. */
export const useDates = () => useContext(DateFormats)
