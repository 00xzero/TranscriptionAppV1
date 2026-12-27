import { formatDuration } from '@/components/Projects/format'
import { talkShare } from '@/core/people/directory'
import type { DateWriter } from '@/lib/settings/DateFormats'

/** A calendar date as the directory shows it: `12 Sep 2026`, in the reader's locale, unless Settings says otherwise. */
export function formatPeopleDate(iso: string, dates: DateWriter): string {
  return dates.day(iso, (date) => date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }))
}

/** A share of the speaking, given as a fraction: `31%`, or `<1%` for someone who barely spoke. */
export function formatShare(share: number): string {
  if (share <= 0) return '0%'
  const percent = Math.round(share * 100)
  return percent === 0 ? '<1%' : `${percent}%`
}

/**
 * How long someone spoke in a transcript and their share of all its speaking:
 * `15 mins · 21% of the talking`. A share under half a percent reads `<1%`;
 * with no speaking time known for the transcript, only the time is shown.
 * `short` leaves the last words to a column's heading.
 */
export function formatTalk(talkMs: number, transcriptTalkMs: number, short = false): string {
  const time = formatDuration(talkMs / 1000) ?? ''
  const share = talkShare(talkMs, transcriptTalkMs)
  if (share === null) return time
  return `${time} · ${share === 0 && talkMs > 0 ? '<1%' : `${share}%`}${short ? '' : ' of the talking'}`
}
