'use client'

import { memo, useEffect, useRef, type ReactNode, type Ref } from 'react'
import { Building2, Folder, History } from 'lucide-react'
import type { SearchMeaning } from '@/contracts/search'
import { countLabel, formatDuration } from '@/components/Projects/format'
import { resultClassName } from '@/components/ui/found'
import { Avatar } from '@/components/ui/avatar'
import { Spinner } from '@/components/ui/spinner'
import { speakerInitials } from '@/lib/speakers/palette'
import type { RowSection, SearchRow } from '@/lib/search/rows'
import { cn, formatClockTime } from '@/lib/utils'
import { MarkedText, RowIcon, SpeakerFace } from './parts'
import type { SearchDetails } from './useSearchDetails'

/** An id may hold no spaces, and a recent search's key does. */
export const rowId = (listId: string, key: string) => `${listId}-${encodeURIComponent(key)}`

type ReadState = 'reading' | 'failed' | undefined
const NO_MEANINGS: readonly SearchMeaning[] = []

/**
 * The results as one list of options for the search box above it, which keeps
 * the focus and points here. Clicks are handled for the whole list, so a row's
 * props stay the same and only the rows that change are drawn again.
 */
export function SearchResultList({ id, sections, currentKey, meanings = NO_MEANINGS, details, reads, stale, onChoose, onScroll, ref }: {
  id: string
  sections: readonly RowSection[]
  currentKey: string | undefined
  meanings?: readonly SearchMeaning[]
  details: SearchDetails
  reads: Readonly<Record<string, 'reading' | 'failed'>>
  stale: boolean
  onChoose: (row: SearchRow) => void
  onScroll: (top: number) => void
  ref: Ref<HTMLDivElement>
}) {
  // Opened again, the list is put back where it was left, which may be away from the chosen row.
  const broughtIntoView = useRef(currentKey)
  useEffect(() => {
    if (broughtIntoView.current === currentKey) return
    broughtIntoView.current = currentKey
    const row = currentKey === undefined ? null : document.getElementById(rowId(id, currentKey))
    const above = row?.previousElementSibling
    // The first line of a transcript brings its title into view with it.
    if (above instanceof HTMLElement && above.dataset.key?.startsWith('group:')) above.scrollIntoView({ block: 'nearest' })
    row?.scrollIntoView({ block: 'nearest' })
  }, [currentKey, id])

  const lastClicked = useRef<string | undefined>(undefined)
  const rowAt = (target: EventTarget) => {
    const key = target instanceof Element ? target.closest<HTMLElement>('[data-key]')?.dataset.key : undefined
    return sections.flatMap(({ rows }) => rows).find((row) => row.key === key)
  }

  return (
    <div
      ref={ref}
      id={id}
      role="listbox"
      aria-label="Results"
      aria-busy={stale || undefined}
      // The search box keeps the focus.
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        const row = rowAt(event.target)
        // One that shows more puts a result where it was, which a double-click on it isn't meant for.
        if (event.detail > 1 && lastClicked.current?.startsWith('more')) return
        lastClicked.current = row?.key
        if (row) onChoose(row)
      }}
      onScroll={(event) => onScroll(event.currentTarget.scrollTop)}
      className={cn('min-h-0 flex-1 overflow-y-auto px-2.5 pb-3.5 pt-1.5 transition-opacity duration-150 empty:hidden', stale && 'opacity-45 delay-100')}
    >
      {sections.map(({ heading, rows }, index) => (
        <div key={heading ?? index} role="group" aria-label={heading ?? 'Results'}>
          {heading && (
            <div aria-hidden="true" className="px-2.5 pb-1.5 pt-3.5 font-mono text-[11px] uppercase tracking-wider text-muted">
              {heading}
            </div>
          )}
          {rows.map((row) => (
            <ResultRow
              key={row.key}
              id={rowId(id, row.key)}
              row={row}
              current={row.key === currentKey}
              meanings={meanings}
              details={details}
              read={row.kind === 'more-lines' ? reads[row.transcript.id] : row.kind === 'more-transcripts' ? reads.transcripts : undefined}
            />
          ))}
        </div>
      ))}
    </div>
  )
}

type ResultRowProps = {
  id: string
  row: SearchRow
  current: boolean
  meanings: readonly SearchMeaning[]
  details: SearchDetails
  read: ReadState
}

/** How long whoever the filters ask for spoke in a transcript, or 0 without such a filter. */
const askedForSpoke = (details: SearchDetails, transcriptId: string) => details.bySpeaker
  ? details.voicesOf(transcriptId).filter(details.isAskedFor).reduce((sum, { talk_ms }) => sum + talk_ms, 0)
  : 0

/**
 * Whether a row would look the same. Another page makes new rows and details,
 * but holds the same transcripts and lines. A line's speaker comes in the same
 * page as the line. A title found by name can get its voices from a later one.
 */
function looksTheSame(before: ResultRowProps, after: ResultRowProps): boolean {
  const [was, is] = [before.row, after.row] as [Record<string, unknown>, Record<string, unknown>]
  return before.id === after.id && before.current === after.current && before.read === after.read
    && before.meanings === after.meanings
    && before.details.about === after.details.about && before.details.isAskedFor === after.details.isAskedFor
    && (after.row.kind !== 'transcript'
      || askedForSpoke(before.details, after.row.transcript.id) === askedForSpoke(after.details, after.row.transcript.id))
    && Object.keys(is).every((key) => was[key] === is[key])
}

const ResultRow = memo(function ResultRow({ id, row, current, meanings, details, read }: ResultRowProps) {
  return (
    <div
      id={id}
      data-key={row.key}
      role="option"
      aria-selected={current}
      className={cn(
        resultClassName(current),
        'flex cursor-pointer select-none items-center gap-2.5 px-2.5 py-2',
        row.kind === 'group' && 'mt-1.5',
        row.kind === 'line' && 'items-start pl-[22px]',
        row.kind === 'more-lines' && 'pl-[116px]',
        row.kind === 'unnamed' && !current && 'mt-2.5 border-dashed border-border'
      )}
    >
      <RowContent row={row} meanings={meanings} details={details} read={read} />
    </div>
  )
}, looksTheSame)

function RowContent({ row, meanings, details, read }: {
  row: SearchRow
  meanings: readonly SearchMeaning[]
  details: SearchDetails
  read: ReadState
}): ReactNode {
  switch (row.kind) {
    case 'recent':
      return <TitledRow icon={<History />} title={row.typed} />
    case 'transcript': {
      const spoken = askedForSpoke(details, row.transcript.id)
      return (
        <TitledRow
          icon="¶"
          title={row.transcript.title || 'Untitled'}
          about={details.about(row.transcript)}
          aside={spoken > 0 ? `spoke ${formatDuration(spoken / 1000)}` : undefined}
        />
      )
    }
    case 'group':
      return (
        <TitledRow
          icon="¶"
          title={row.transcript.title || 'Untitled'}
          about={details.about(row.transcript)}
          aside={countLabel(row.transcript.line_count, 'match', 'matches')}
        />
      )
    case 'project':
      return <TitledRow icon={<Folder />} title={row.project.name} aside="project" />
    case 'person':
      return (
        <TitledRow
          face={<Avatar size="sm" color={row.person.preferred_color} className="h-[26px] min-w-[26px]">{speakerInitials(row.person.name)}</Avatar>}
          title={row.person.name}
          about={row.person.organisation_name ?? undefined}
          aside="person"
        />
      )
    case 'organisation':
      return (
        <TitledRow
          icon={<Building2 />}
          title={row.organisation.name}
          about={countLabel(row.organisation.person_count, 'person', 'people')}
          aside="organisation"
        />
      )
    case 'line': {
      const speaker = details.speakersIn(row.transcript.id)(row.line.speaker_id)
      return (
        <>
          <SpeakerFace speaker={speaker} />
          <span className="sr-only">{speaker.label}, </span>
          <span className="w-[54px] shrink-0 font-mono text-[11px] leading-5 tabular-nums text-muted">{formatClockTime(row.line.start_ms / 1000)}</span>
          <span className="line-clamp-2 min-w-0 flex-1 text-sm leading-5 [overflow-wrap:anywhere]">
            <MarkedText text={row.line.text} meanings={meanings} clip />
          </span>
        </>
      )
    }
    case 'more-lines':
      return <MoreLabel read={read}>+ {row.count.toLocaleString('en-US')} more in this meeting</MoreLabel>
    case 'more-transcripts':
      return <MoreLabel read={read}>Show more</MoreLabel>
    case 'unnamed':
      return (
        <span className="text-sm text-muted">
          {countLabel(row.count, 'match', 'matches')} from unnamed voices, which can’t be matched to a person yet.{' '}
          <span className="font-medium text-accent dark:text-foreground">{row.count === 1 ? 'Show it' : 'Show them'}</span>
        </span>
      )
  }
}

function TitledRow({ icon, face, title, about, aside }: { icon?: ReactNode; face?: ReactNode; title: string; about?: string; aside?: string }) {
  return (
    <>
      {face ?? <RowIcon>{icon}</RowIcon>}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{title}</span>
        {about && <span className="mt-0.5 block truncate font-mono text-[11px] text-muted">{about}</span>}
      </span>
      {aside && <span className="shrink-0 font-mono text-[11px] text-muted">{aside}</span>}
    </>
  )
}

function MoreLabel({ read, children }: { read: ReadState; children: ReactNode }) {
  return (
    <span className="flex items-center gap-2 text-sm text-accent dark:text-foreground/80">
      {read === 'failed' ? 'That couldn’t be loaded. Try again' : children}
      {read === 'reading' && <Spinner className="h-3.5 w-3.5 motion-reduce:animate-none" />}
    </span>
  )
}
