'use client'

import { useClockText } from '@/lib/clock'
import { formatRelativeTime } from './format'

/** How long ago something happened, as text that stays right while it is on screen. */
export function RelativeTime({ date }: { date: string }) {
  return useClockText(() => formatRelativeTime(date), '')
}
