'use client'

import { memo, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { Avatar } from '@/components/ui/avatar'
import { GuardedLink as Link } from '@/lib/recording/guardedNavigation'
import { speakerInitials } from '@/lib/speakers/palette'
import { countLabel, formatDuration } from '@/components/Projects/format'
import { lastSeenDay } from '@/core/people/directory'
import type { DirectoryPerson } from '@/contracts/db'
import { cn } from '@/lib/utils'
import { useDates, type DateWriter } from '@/lib/settings/DateFormats'
import { HiddenBadge } from './HiddenBadge'

type RowPerson = {
  id: string
  name: string
  preferred_color: string
  organisation_name: string | null
  hidden: boolean
  transcript_count: number
} & (
  | Pick<DirectoryPerson, 'last_meeting_date' | 'last_undated_at'>
  /** How long they spoke in the project being looked at; shown instead of when they were last seen. */
  | { talk_ms: number }
)

const ROW = 'grid min-h-18 grid-cols-[2.5rem_minmax(0,1fr)] items-center gap-x-4 gap-y-1 p-4 sm:flex sm:skip-offscreen group transition-colors hover:bg-subtle'

function secondFigure(person: RowPerson, dates: DateWriter): string {
  if ('talk_ms' in person) return `${formatDuration(person.talk_ms / 1000)} speaking`
  if (person.transcript_count === 0) return 'Not in any transcript yet'
  const day = lastSeenDay(person)
  return day ? `Last seen ${dates.calendarDay(day)}` : 'Last seen unavailable'
}

/**
 * A person in a short list: their face, name and organisation, with their
 * figures on the right. Redraws only when one of its props is a new value. A
 * link where the row navigates (Search), a button where it opens something in
 * place (a project's people dialog), which also shows a chevron while hovered
 * or focused. The People page has a table instead.
 */
export const PersonRow = memo(function PersonRow({ person, href, onOpen }: {
  person: RowPerson
  /** Where the row goes; without it the row is a button. */
  href?: string
  onOpen: (personId: string) => void
}) {
  const dates = useDates()
  // The page behind a row is fetched once a click looks likely, not for every
  // row on screen.
  const [likely, setLikely] = useState(false)
  const expectClick = () => setLikely(true)
  const onClick = () => onOpen(person.id)
  const content = (
    <>
      <Avatar color={person.preferred_color} className="row-span-2 h-10 min-w-10 self-start text-xs sm:self-center">
        {speakerInitials(person.name)}
      </Avatar>
      {/* Spans, not divs and paragraphs: a button may hold only phrasing content. */}
      <span className="block min-w-0 flex-1">
        <span className="flex items-center gap-2 text-sm font-medium text-ink transition-colors group-hover:text-trust-blue dark:text-paper">
          <span className="truncate">{person.name}</span>
          {person.hidden && <HiddenBadge />}
        </span>
        {person.organisation_name && <span className="block truncate text-xs text-muted">{person.organisation_name}</span>}
      </span>
      <span className="col-start-2 block min-w-0 font-mono text-[11px] text-muted sm:shrink-0 sm:text-right">
        <span className="block">{countLabel(person.transcript_count, 'transcript', 'transcripts')}</span>
        <span className="block">{secondFigure(person, dates)}</span>
      </span>
    </>
  )

  if (href !== undefined) {
    return (
      <Link
        href={href}
        // In full, or a route with an [id] prefetches nothing useful. The page
        // is all client code, so a copy fetched early is never stale.
        prefetch={likely}
        onPointerEnter={expectClick}
        onFocus={expectClick}
        onClick={onClick}
        data-testid={`person-row-${person.id}`}
        className={ROW}
      >
        {content}
      </Link>
    )
  }
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={`person-row-${person.id}`}
      className={cn(ROW, 'w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-trust-blue/60')}
    >
      {content}
      <ChevronRight
        aria-hidden="true"
        className="hidden h-4 w-4 shrink-0 text-muted opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 sm:block"
      />
    </button>
  )
})
