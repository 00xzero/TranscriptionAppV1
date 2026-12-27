'use client'

import { memo, type ReactNode } from 'react'
import { formatDuration } from '@/components/Projects/format'
import { TagChip } from '@/components/Tags/TagChip'
import { TranscriptActionsMenu } from '@/components/TranscriptActionsMenu'
import { Checkbox } from '@/components/ui/checkbox'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { CompactLine, NothingHere, ROW_LINK, ROW_NAME, TableCell, TableRow } from '@/components/ui/table'
import type { Tag, TranscriptSummary } from '@/contracts/db'
import { calendarDay, meetingDay } from '@/core/transcripts/meeting-date'
import { GuardedLink as Link } from '@/lib/recording/guardedNavigation'
import { useDates } from '@/lib/settings/DateFormats'
import { transcriptActionTarget, type TranscriptActionTarget } from '@/lib/transcripts/actions'
import { cn } from '@/lib/utils'
import type { ColumnFit, TranscriptColumn } from './fit'
import { hasStatus, TranscriptStatus } from './TranscriptStatus'

export type TranscriptTableRowProps = {
  transcript: TranscriptSummary
  tags: readonly Tag[]
  /** The project's name and its whole path; undefined while it isn't known. */
  projectName: string | undefined
  projectPath: string | undefined
  fit: ColumnFit
  starting: boolean
  onStart: (transcript: TranscriptSummary) => void
  onMove: (target: TranscriptActionTarget) => void
  onDelete: (target: TranscriptActionTarget) => void
  /** Left out, the row has no tick box. */
  onTick?: (id: string, ticked: boolean, range: boolean) => void
  ticked?: boolean
}

/**
 * A transcript in a table. Redraws only when one of its props is a new value,
 * which is why it takes the transcript and not TanStack's row or cells: those
 * are made anew whenever any row of the list changes.
 */
export const TranscriptTableRow = memo(function TranscriptTableRow({
  transcript, tags, projectName, projectPath, fit, starting, onStart, onMove, onDelete, onTick, ticked = false,
}: TranscriptTableRowProps) {
  const dates = useDates()
  const target = transcriptActionTarget(transcript)
  const { title } = target
  const status = (starting || hasStatus(transcript)) && (
    <TranscriptStatus transcript={transcript} title={title} starting={starting} onStart={onStart} />
  )

  const project = transcript.project_id === null ? 'Unfiled' : projectName && (
    <Link
      href={`/projects/${transcript.project_id}`}
      prefetch={false}
      title={projectPath}
      // Above the title's link, which fills the cell of a compact row.
      className={cn('relative z-1 block truncate text-foreground/85', ROW_LINK)}
    >
      {projectName}
    </Link>
  )
  const cells: Record<TranscriptColumn, () => ReactNode> = {
    date: () => dates.calendarDay(meetingDay(transcript)),
    project: () => project,
    duration: () => formatDuration(transcript.duration_seconds),
    tags: () => tags.length > 0 && <TagsCell tags={tags} max={fit.tags} title={title} />,
    added: () => dates.calendarDay(calendarDay(transcript.created_at)),
  }

  return (
    <TableRow
      data-testid={`transcript-row-${transcript.id}`}
      className={cn(ticked && 'bg-accent-soft hover:bg-accent-soft')}
    >
      {onTick && (
        <TableCell className="relative self-stretch">
          <Checkbox aria-label={`Select ${title}`} checked={ticked} onChange={(on, range) => onTick(transcript.id, on, range)} />
        </TableCell>
      )}
      <TableCell className={cn('relative self-stretch', !onTick && 'pl-3 md:pl-[18px]')}>
        <div className="flex h-full flex-col justify-center gap-0.5">
          <div className="flex min-w-0 items-center gap-2.5">
            {transcript.status === 'completed' ? (
              // Not fetched ahead: that would read the database, and could open with an old title.
              <Link
                href={`/editor/${transcript.id}`}
                prefetch={false}
                title={title}
                className={cn(ROW_NAME, ROW_LINK, 'after:absolute after:inset-0')}
              >
                {title}
              </Link>
            ) : (
              <span title={title} className={ROW_NAME}>{title}</span>
            )}
            {!fit.compact && status}
          </div>
          {fit.compact && <CompactLine>{[
            status,
            fit.lost.includes('date') && <span className="shrink-0">{cells.date()}</span>,
            !status && fit.lost.includes('project') && transcript.project_id !== null && project,
            !status && fit.lost.includes('duration') && cells.duration(),
          ]}</CompactLine>}
        </div>
      </TableCell>
      {fit.shown.map((column) => (
        <TableCell key={column} className={cn('truncate', column !== 'project' && 'tabular-nums')}>
          {cells[column]() || <NothingHere />}
        </TableCell>
      ))}
      <TableCell className="flex justify-end pl-0 pr-2 md:pl-0">
        <TranscriptActionsMenu
          title={title}
          transcriptId={transcript.id}
          onMove={() => onMove(target)}
          onDelete={() => onDelete(target)}
        />
      </TableCell>
    </TableRow>
  )
})

/** The first tags, then how many more, which a press names. */
function TagsCell({ tags, max, title }: { tags: readonly Tag[]; max: number; title: string }) {
  const more = tags.slice(max)
  return (
    <span className="flex min-w-0 items-center gap-1">
      {tags.slice(0, max).map((tag) => <TagChip key={tag.id} tag={tag} size="sm" className="shrink" />)}
      {more.length > 0 && (
        // Modal, as the Failed box is: a tap outside doesn't open the row under it.
        <Popover modal>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={`${more.length} more: ${more.map((tag) => tag.name).join(', ')}`}
              className="h-5 shrink-0 rounded px-1 text-xs hover:bg-subtle-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-trust-blue/60"
            >
              +{more.length}
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" aria-label={`More tags on ${title}`} className="flex max-h-(--radix-popover-content-available-height) w-auto max-w-72 flex-wrap gap-1.5 overflow-y-auto p-2">
            {more.map((tag) => <TagChip key={tag.id} tag={tag} size="sm" />)}
          </PopoverContent>
        </Popover>
      )}
    </span>
  )
}
