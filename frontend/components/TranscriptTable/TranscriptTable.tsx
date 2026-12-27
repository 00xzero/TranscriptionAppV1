'use client'

import { useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import {
  columnOrderingFeature, columnVisibilityFeature, rowSortingFeature, tableFeatures, useTable, type Column, type ColumnDef,
} from '@tanstack/react-table'
import { ariaSort, SortButton, Table, TableBody, TableCell, TableHead, TableHeader, TableHeaderRow } from '@/components/ui/table'
import type { TranscriptSummary } from '@/contracts/db'
import { pathLabel } from '@/core/projects/tree'
import { NEWEST_FIRST, sortTranscripts, type TranscriptNames, type TranscriptSort, type TranscriptSortKey } from '@/core/transcripts/sort'
import { useProjectsData, useTranscriptStarts } from '@/lib/projects/ProjectsProvider'
import { useTags } from '@/lib/tags/TagsProvider'
import type { TranscriptActions } from '@/lib/transcripts/useTranscriptActions'
import { cn } from '@/lib/utils'
import type { TranscriptColumn } from './fit'
import { TranscriptTableRow } from './TranscriptTableRow'
import { useColumnFit } from './useColumnFit'

// Sorting is ours (sortTranscripts): it breaks ties and keeps empty values
// last, and reads names the rows don't hold. TanStack keeps which heading is
// on, which way each turns first, and which columns show and in what order.
const features = tableFeatures({ columnOrderingFeature, columnVisibilityFeature, rowSortingFeature })
/** The headings, and what the Columns menu calls them. */
export const COLUMN_NAMES: Record<TranscriptSortKey, string> = {
  title: 'Transcript', date: 'Date', project: 'Project', duration: 'Duration', tags: 'Tags', added: 'Date added',
}
const COLUMNS: (ColumnDef<typeof features, TranscriptSummary> & { id: TranscriptSortKey })[] = [
  { id: 'title', header: COLUMN_NAMES.title, accessorKey: 'title', sortDescFirst: false },
  { id: 'date', header: COLUMN_NAMES.date, accessorKey: 'meeting_date', sortDescFirst: true },
  { id: 'project', header: COLUMN_NAMES.project, accessorKey: 'project_id', sortDescFirst: false },
  { id: 'duration', header: COLUMN_NAMES.duration, accessorKey: 'duration_seconds', sortDescFirst: true },
  { id: 'tags', header: COLUMN_NAMES.tags, accessorKey: 'id', sortDescFirst: false },
  { id: 'added', header: COLUMN_NAMES.added, accessorKey: 'created_at', sortDescFirst: true },
]

/**
 * Transcripts under headings that sort them, the newest meeting first. Every
 * row is drawn, in one list. The parent says which columns belong here; how
 * many there is room for is worked out from the width (fitColumns).
 */
export function TranscriptTable({ transcripts, columns, actions, sortable = true, empty }: {
  /** The same array until the list changes. */
  transcripts: readonly TranscriptSummary[]
  /** After the title, in order. The same array until the choice changes: a new one measures again. */
  columns: readonly TranscriptColumn[]
  actions: TranscriptActions
  /** Off, the rows keep the order they are given in and the headings are only names. */
  sortable?: boolean
  /** Shown under the headings while there are no rows. */
  empty?: ReactNode
}) {
  const { tree } = useProjectsData()
  const { starting, startTranscript } = useTranscriptStarts()
  const { tagsOf } = useTags()
  const { ref, fit } = useColumnFit(columns)
  const [chosen, setChosen] = useState(NEWEST_FIRST)
  // Hiding the column sorted by goes back to the newest first, also once it is shown again.
  if (chosen !== NEWEST_FIRST && chosen.id !== 'title' && !columns.includes(chosen.id)) setChosen(NEWEST_FIRST)
  // A heading with no room sorts nothing: the date does, until it is back.
  const sort = chosen.id === 'title' || !fit || fit.shown.includes(chosen.id) || chosen.id === 'date' ? chosen : NEWEST_FIRST

  const projects = useMemo(() => new Map([...tree.byId.values()].map((project) =>
    [project.id, { name: project.name, path: pathLabel(tree, project.id) }])), [tree])
  const nameOf = useMemo<TranscriptNames>(() => ({
    project: (id) => projects.get(id)?.name,
    tags: tagsOf,
  }), [projects, tagsOf])
  const sorted = useMemo(
    () => (sortable ? sortTranscripts(transcripts, sort, nameOf) : transcripts),
    [transcripts, sortable, sort, nameOf]
  )
  const state = useMemo(() => ({
    sorting: sortable ? [sort] : [],
    columnOrder: ['title', ...(fit?.shown ?? [])],
    columnVisibility: Object.fromEntries(COLUMNS.map(({ id }) => [id, id === 'title' || !!fit?.shown.includes(id)])),
  }), [sortable, sort, fit])

  const table = useTable({
    features,
    columns: COLUMNS,
    data: sorted,
    getRowId: (transcript) => transcript.id,
    manualSorting: true,
    enableSorting: sortable,
    enableSortingRemoval: false,
    enableMultiSort: false,
    state,
    // From the order on screen, which may not be the one chosen.
    onSortingChange: (change) =>
      setChosen((typeof change === 'function' ? change([sort]) : change)[0] as TranscriptSort),
  })
  // Read from what is drawn, not from `columns`, which changes a moment sooner: the rows are then drawn once.
  const showsProject = !!fit && (fit.shown.includes('project') || (fit.compact && fit.lost.includes('project')))
  const dateInTitle = sortable && fit?.lost.includes('date') && table.getColumn('date')

  return (
    <Table
      ref={ref}
      aria-label="Transcripts"
      style={{ '--table-columns': fit?.template } as CSSProperties}
    >
      {fit && (
        <>
          <TableHeader>
            <TableHeaderRow>
              {table.getVisibleLeafColumns().map((column) => (
                <TableHead
                  key={column.id}
                  aria-sort={ariaSort(column.getIsSorted())}
                  className={cn('flex gap-3.5', column.id === 'title' && 'pl-3 md:pl-[18px]')}
                >
                  {sortable ? <SortHeading column={column} /> : headerOf(column)}
                  {/* On a phone the date is under the title, and so is its heading beside it. */}
                  {column.id === 'title' && dateInTitle && <SortHeading column={dateInTitle} describe />}
                </TableHead>
              ))}
              <TableHead className="px-0 md:px-0"><span className="sr-only">Actions</span></TableHead>
            </TableHeaderRow>
          </TableHeader>
          <TableBody>
            {table.getRowModel().rows.map(({ id, original }) => {
              // Only where it is shown: a project renamed elsewhere then draws no row again.
              const project = original.project_id !== null && showsProject ? projects.get(original.project_id) : undefined
              return (
                <TranscriptTableRow
                  key={id}
                  transcript={original}
                  tags={tagsOf(id)}
                  projectName={project?.name}
                  projectPath={project?.path}
                  fit={fit}
                  starting={starting.has(id)}
                  onStart={startTranscript}
                  onMove={actions.openMove}
                  onDelete={actions.openDelete}
                />
              )
            })}
            {sorted.length === 0 && (
              <div role="row">
                <TableCell className="px-4 py-8 text-center text-sm md:px-4">{empty}</TableCell>
              </div>
            )}
          </TableBody>
        </>
      )}
    </Table>
  )
}

type HeadingColumn = Column<typeof features, TranscriptSummary>
const headerOf = (column: HeadingColumn) => column.columnDef.header as string

function SortHeading({ column, describe }: { column: HeadingColumn; describe?: boolean }) {
  return (
    <SortButton
      label={headerOf(column)}
      sorted={column.getIsSorted()}
      onSort={column.getToggleSortingHandler()}
      describe={describe}
    />
  )
}
