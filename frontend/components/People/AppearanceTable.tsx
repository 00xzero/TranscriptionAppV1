'use client'

import { memo, useCallback, useMemo, type ReactNode } from 'react'
import { SortedTable, type Heading } from '@/components/SortedTable'
import { CompactLine, NothingHere, ROW_LINK, ROW_NAME, TableCell, TableRow } from '@/components/ui/table'
import type { PersonAppearance } from '@/contracts/db'
import { LATEST_FIRST, sortAppearances, type AppearanceSort, type AppearanceSortKey } from '@/core/people/directory'
import { pathLabel, type ProjectTree } from '@/core/projects/tree'
import { meetingDay } from '@/core/transcripts/meeting-date'
import { useFit } from '@/lib/hooks/useFit'
import { GuardedLink as Link } from '@/lib/recording/guardedNavigation'
import { useDates } from '@/lib/settings/DateFormats'
import { useDeletes } from '@/lib/transcripts/deleteQueue'
import { cn } from '@/lib/utils'
import { NoAppearances, type AppearancesProps } from './AppearanceList'
import { fitAppearanceColumns, type AppearanceColumn } from './fit'
import { formatTalk } from './format'

const HEADINGS: readonly Heading<AppearanceSortKey>[] = [
  { id: 'title', header: 'Transcript', descFirst: false },
  { id: 'project', header: 'Project', descFirst: false },
  { id: 'date', header: 'Date', descFirst: true },
  { id: 'speaking', header: 'Speaking', descFirst: true },
]

/**
 * The transcripts a person appears in, in a dialog, under headings that sort
 * them. Each opens the editor.
 */
export function AppearanceTable({ label, tree, sort: chosen, onSort, showProject = true, action, rows: all, ...none }: AppearancesProps & {
  label: string
  tree: ProjectTree
  sort: AppearanceSort
  onSort: (sort: AppearanceSort) => void
  /** Off where they are all in one project. */
  showProject?: boolean
  /** A button at the end of each row. A stable function. */
  action?: (appearance: PersonAppearance, title: string) => ReactNode
}) {
  const actions = action !== undefined
  // Read apart from the transcripts' list, so these can still hold one that this tab has deleted.
  const { deleting, deleted } = useDeletes()
  const rows = useMemo(() => all?.filter(({ transcript_id }) => !deleted.has(transcript_id)) ?? null, [all, deleted])
  // Measured from the box around it, which is there while the rows load: they
  // are then drawn at once when they come, and a scroll put back has them to land on.
  const { ref, fit } = useFit(useCallback(
    (width: number) => fitAppearanceColumns(width, { project: showProject, actions }), [showProject, actions]))
  // The date has a heading even where it has no column. Another with no room sorts nothing until it is back.
  const sort = chosen.id === 'title' || chosen.id === 'date' || !fit || fit.shown.includes(chosen.id) ? chosen : LATEST_FIRST
  const sorted = useMemo(
    () => sortAppearances(rows ?? [], sort, (id) => tree.byId.get(id)?.name),
    [rows, sort, tree]
  )

  return (
    // Its headings stay at the top of the dialog's own scroller, which has no page header over it, and a
    // pixel beyond, or a phone shows a hairline of the rows there. The space above them is here: as the
    // scroller's own padding it would hold them down, with rows passing over them.
    <div ref={ref} className="pt-4 [--header-height:-1px]">
      {!rows?.length ? <NoAppearances rows={rows} {...none} /> : (
        <SortedTable label={label} headings={HEADINGS} fit={fit} sort={sort} onSort={onSort} beside="date" actions={actions}>
          {fit && sorted.map((appearance) => (
            <AppearanceRow
              key={appearance.transcript_id}
              appearance={appearance}
              tree={tree}
              shown={fit.shown}
              showProject={showProject}
              action={action}
              deleting={deleting.has(appearance.transcript_id)}
            />
          ))}
        </SortedTable>
      )}
    </div>
  )
}

/** Redraws only when one of its props is a new value. */
const AppearanceRow = memo(function AppearanceRow({ appearance, tree, shown, showProject, action, deleting }: {
  appearance: PersonAppearance
  tree: ProjectTree
  shown: readonly AppearanceColumn[]
  showProject: boolean
  action?: (appearance: PersonAppearance, title: string) => ReactNode
  /** From this tab: it can't be opened or changed. */
  deleting: boolean
}) {
  const dates = useDates()
  const title = appearance.title || 'Untitled'
  // A project that isn't in the tree is not known yet, which is not the same as Unfiled.
  const projectName = appearance.project_id === null ? null : tree.byId.get(appearance.project_id)?.name
  const project = projectName === null ? 'Unfiled' : projectName && (
    <Link
      href={`/projects/${appearance.project_id}`}
      prefetch={false}
      title={pathLabel(tree, appearance.project_id!)}
      // Above the title's link, which fills its cell.
      className={cn('relative z-1 block truncate text-foreground/85', ROW_LINK)}
    >
      {projectName}
    </Link>
  )
  const talk = (short: boolean) => formatTalk(appearance.talk_ms, appearance.transcript_talk_ms, short)
  const cells: Record<AppearanceColumn, ReactNode> = {
    project,
    date: dates.calendarDay(meetingDay(appearance)),
    speaking: <span title={talk(false)}>{talk(true)}</span>,
  }
  const lost = (column: AppearanceColumn) => !shown.includes(column)

  return (
    // Under the title the lines may be two or three, so the height can't be told before the row is drawn.
    <TableRow
      data-testid={`appearance-${appearance.transcript_id}`}
      aria-disabled={deleting || undefined}
      className={cn(shown.length < 2 && '[--row-visibility:visible]', deleting && 'opacity-55 transition-none')}
    >
      <TableCell className="relative self-stretch pl-3 md:pl-[18px]">
        <div className="flex h-full flex-col justify-center py-1.5">
          <div className="flex min-w-0 items-center gap-2.5">
            {deleting ? (
              <>
                <span title={title} className={ROW_NAME}>{title}</span>
                <span className="shrink-0 text-xs">Deleting…</span>
              </>
            ) : (
              <Link
                href={`/editor/${appearance.transcript_id}`}
                prefetch={false}
                title={title}
                className={cn(ROW_NAME, ROW_LINK, 'after:absolute after:inset-0')}
              >
                {title}
              </Link>
            )}
          </div>
          <CompactLine>{[showProject && lost('project') && project]}</CompactLine>
          <CompactLine wrap>{[lost('date') && cells.date, lost('speaking') && talk(false)]}</CompactLine>
        </div>
      </TableCell>
      {shown.map((column) => (
        <TableCell key={column} className={cn('truncate', column !== 'project' && 'tabular-nums')}>
          {cells[column] || <NothingHere />}
        </TableCell>
      ))}
      {action && <TableCell className="flex justify-end pl-0 pr-2 md:pl-0">{!deleting && action(appearance, title)}</TableCell>}
    </TableRow>
  )
})
