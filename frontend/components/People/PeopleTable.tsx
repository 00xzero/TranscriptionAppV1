'use client'

import { memo, useMemo, useState, type ReactNode } from 'react'
import { countLabel } from '@/components/Projects/format'
import { SortedTable, type Heading, type TableFit } from '@/components/SortedTable'
import { Avatar } from '@/components/ui/avatar'
import { CompactLine, NothingHere, ROW_LINK, ROW_NAME, TableCell, TableRow } from '@/components/ui/table'
import type { DirectoryPerson } from '@/contracts/db'
import { BY_NAME, lastSeenDay, sortDirectory, type PersonSortKey } from '@/core/people/directory'
import { useFit } from '@/lib/hooks/useFit'
import { personHref } from '@/lib/people/routes'
import { GuardedLink as Link } from '@/lib/recording/guardedNavigation'
import { useDates } from '@/lib/settings/DateFormats'
import { speakerInitials } from '@/lib/speakers/palette'
import { cn } from '@/lib/utils'
import { fitPersonColumns, type PersonColumn } from './fit'
import { HiddenBadge } from './HiddenBadge'

const HEADINGS: readonly Heading<PersonSortKey>[] = [
  { id: 'name', header: 'Name', descFirst: false },
  { id: 'organisation', header: 'Organisation', descFirst: false },
  { id: 'transcripts', header: 'Transcripts', descFirst: true },
  { id: 'lastSeen', header: 'Last seen', descFirst: true },
]

/** The id of a person's link in the table, for a dialog that gives it the focus. */
export const personLinkId = (personId: string) => `person-link-${personId}`
/** The New person button, which is there whoever is listed, and when nobody is. */
export const NEW_PERSON_ID = 'new-person'

/** People under headings that sort them, by name to begin with. */
export function PeopleTable({ people, from, openPersonId, onOpen, empty }: {
  /** The same array until the list changes. */
  people: readonly DirectoryPerson[]
  /** The transcript to keep a way back to. */
  from: string | null
  /** Whose dialog is open over the list. */
  openPersonId: string | null
  /** A stable function. */
  onOpen: () => void
  /** Shown under the headings while there are no rows. */
  empty: ReactNode
}) {
  const { ref, fit } = useFit(fitPersonColumns)
  const [chosen, setChosen] = useState(BY_NAME)
  // When someone was last seen has a heading even where it has no column. Another with no room sorts nothing until it is back.
  const sort = chosen.id === 'name' || chosen.id === 'lastSeen' || !fit || fit.shown.includes(chosen.id) ? chosen : BY_NAME
  const sorted = useMemo(() => sortDirectory(people, sort), [people, sort])

  return (
    <SortedTable
      ref={ref}
      label="People"
      headings={HEADINGS}
      fit={fit}
      sort={sort}
      onSort={setChosen}
      beside="lastSeen"
      empty={sorted.length === 0 && empty}
    >
      {fit && sorted.map((person) => (
        <PersonTableRow
          key={person.id}
          person={person}
          href={personHref(person.id, from)}
          open={person.id === openPersonId}
          fit={fit}
          onOpen={onOpen}
        />
      ))}
    </SortedTable>
  )
}

/** A person in the table, opening their dialog. Redraws only when one of its props is a new value. */
const PersonTableRow = memo(function PersonTableRow({ person, href, open, fit, onOpen }: {
  person: DirectoryPerson
  href: string
  open: boolean
  fit: TableFit<PersonColumn>
  onOpen: () => void
}) {
  const dates = useDates()
  // The page behind a row is fetched once a click looks likely, not for every row on screen.
  const [likely, setLikely] = useState(false)
  const expectClick = () => setLikely(true)

  const never = person.transcript_count === 0
  const day = lastSeenDay(person)
  const lastSeen = day && dates.calendarDay(day)
  const cells: Record<PersonColumn, ReactNode> = {
    organisation: person.organisation_name && <span title={person.organisation_name}>{person.organisation_name}</span>,
    transcripts: person.transcript_count,
    lastSeen: lastSeen ?? (never ? null : 'Unavailable'),
  }
  const lost = (column: PersonColumn) => !fit.shown.includes(column)

  return (
    // Under the name the lines may be two or three, so the height can't be told before the row is drawn.
    <TableRow
      data-testid={`person-row-${person.id}`}
      className={cn(open && 'bg-subtle', fit.shown.length < 2 && '[--row-visibility:visible]')}
    >
      <TableCell className="relative flex items-center gap-2.5 self-stretch pl-3 md:pl-[18px]">
        <Avatar color={person.preferred_color}>{speakerInitials(person.name)}</Avatar>
        <div className="min-w-0 py-1.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <Link
              id={personLinkId(person.id)}
              href={href}
              // In full, or a route with an [id] prefetches nothing useful. The
              // page is all client code, so a copy fetched early is never stale.
              prefetch={likely}
              onPointerEnter={expectClick}
              onFocus={expectClick}
              onClick={onOpen}
              title={person.name}
              className={cn(ROW_NAME, ROW_LINK, 'after:absolute after:inset-0')}
            >
              {person.name}
            </Link>
            {person.hidden && <HiddenBadge />}
          </div>
          <CompactLine>{[
            lost('organisation') && person.organisation_name && <span className="truncate">{person.organisation_name}</span>,
          ]}</CompactLine>
          <CompactLine wrap>{[
            lost('transcripts') && (never ? 'Not in any transcript yet' : countLabel(person.transcript_count, 'transcript', 'transcripts')),
            lost('lastSeen') && !never && (lastSeen ?? 'Last seen unavailable'),
          ]}</CompactLine>
        </div>
      </TableCell>
      {fit.shown.map((column) => (
        <TableCell key={column} className={cn('truncate', column !== 'organisation' && 'tabular-nums')}>
          {cells[column] ?? <NothingHere />}
        </TableCell>
      ))}
    </TableRow>
  )
})
