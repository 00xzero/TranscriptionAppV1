'use client'

import { useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import {
  columnVisibilityFeature, rowSortingFeature, tableFeatures, useTable, type Column, type ColumnDef,
} from '@tanstack/react-table'
import { ariaSort, SortButton, Table, TableBody, TableCell, TableHead, TableHeader, TableHeaderRow } from '@/components/ui/table'
import type { Project } from '@/contracts/db'
import { BY_NAME, sortProjects, type ProjectSort, type ProjectSortKey } from '@/core/projects/sort'
import { pathLabel, type BranchTotals } from '@/core/projects/tree'
import { useFit } from '@/lib/hooks/useFit'
import { useProjectsData } from '@/lib/projects/ProjectsProvider'
import type { ProjectActions } from '@/lib/projects/useProjectActions'
import { cn } from '@/lib/utils'
import { fitProjectColumns } from './fit'
import { ProjectTableRow } from './ProjectTableRow'

// As in TranscriptTable: the sorting is ours, and TanStack keeps the headings.
const features = tableFeatures({ columnVisibilityFeature, rowSortingFeature })
const COLUMNS: (ColumnDef<typeof features, Project> & { id: ProjectSortKey; header: string })[] = [
  { id: 'name', header: 'Project', accessorKey: 'name', sortDescFirst: false },
  { id: 'transcripts', header: 'Transcripts', accessorKey: 'id', sortDescFirst: true },
  { id: 'projects', header: 'Sub-projects', accessorKey: 'id', sortDescFirst: true },
  { id: 'latest', header: 'Latest date', accessorKey: 'id', sortDescFirst: true },
]

/** Projects under headings that sort them, by name to begin with. What they count includes their sub-projects. */
export function ProjectTable({ label, projects, totals, showPaths = false, actions, empty }: {
  label: string
  /** The same array until the list changes. */
  projects: readonly Project[]
  totals: ReadonlyMap<string, BranchTotals>
  /** Says under a sub-project's name which projects it is in. */
  showPaths?: boolean
  /** Their dialogs belong to the page. */
  actions: Pick<ProjectActions, 'openRename' | 'openDelete'>
  /** Shown under the headings while there are no rows. */
  empty?: ReactNode
}) {
  const { tree } = useProjectsData()
  const { ref, fit } = useFit(fitProjectColumns)
  const [chosen, setChosen] = useState(BY_NAME)
  // The date has a heading even where it has no column. Another with no room sorts nothing until it is back.
  const sort = chosen.id === 'name' || chosen.id === 'latest' || !fit || fit.shown.includes(chosen.id) ? chosen : BY_NAME

  const sorted = useMemo(() => sortProjects(projects, sort, totals), [projects, sort, totals])
  const state = useMemo(() => ({
    sorting: [sort],
    columnVisibility: Object.fromEntries(COLUMNS.map(({ id }) => [id, id === 'name' || !!fit?.shown.includes(id)])),
  }), [sort, fit])

  const table = useTable({
    features,
    columns: COLUMNS,
    data: sorted,
    getRowId: (project) => project.id,
    manualSorting: true,
    enableSortingRemoval: false,
    enableMultiSort: false,
    state,
    // From the order on screen, which may not be the one chosen.
    onSortingChange: (change) =>
      setChosen((typeof change === 'function' ? change([sort]) : change)[0] as ProjectSort),
  })
  const dateInName = fit && !fit.shown.includes('latest') && table.getColumn('latest')

  return (
    <Table ref={ref} aria-label={label} style={{ '--table-columns': fit?.template } as CSSProperties}>
      {fit && (
        <>
          <TableHeader>
            <TableHeaderRow>
              {table.getVisibleLeafColumns().map((column) => (
                <TableHead
                  key={column.id}
                  aria-sort={ariaSort(column.getIsSorted())}
                  className={cn('flex gap-3.5', column.id === 'name' && 'pl-3 md:pl-[18px]')}
                >
                  <SortHeading column={column} />
                  {column.id === 'name' && dateInName && <SortHeading column={dateInName} describe />}
                </TableHead>
              ))}
              <TableHead className="px-0 md:px-0"><span className="sr-only">Actions</span></TableHead>
            </TableHeaderRow>
          </TableHeader>
          <TableBody>
            {sorted.map((project) => {
              const total = totals.get(project.id)
              return (
                <ProjectTableRow
                  key={project.id}
                  project={project}
                  path={showPaths && project.parent_id ? pathLabel(tree, project.parent_id) : ''}
                  transcripts={total?.transcripts ?? 0}
                  projects={total?.projects ?? 0}
                  latestDay={total?.latestDay ?? null}
                  fit={fit}
                  onRename={actions.openRename}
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

function SortHeading({ column, describe }: { column: Column<typeof features, Project>; describe?: boolean }) {
  return (
    <SortButton
      label={column.columnDef.header as string}
      sorted={column.getIsSorted()}
      onSort={column.getToggleSortingHandler()}
      describe={describe}
    />
  )
}
