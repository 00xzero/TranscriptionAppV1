'use client'

import { useMemo, useState, type ReactNode } from 'react'
import { SortedTable, type Heading } from '@/components/SortedTable'
import type { Project } from '@/contracts/db'
import { BY_NAME, sortProjects, type ProjectSortKey } from '@/core/projects/sort'
import { pathLabel, type BranchTotals } from '@/core/projects/tree'
import { useFit } from '@/lib/hooks/useFit'
import { useProjectsData } from '@/lib/projects/ProjectsProvider'
import type { ProjectActions } from '@/lib/projects/useProjectActions'
import { fitProjectColumns } from './fit'
import { ProjectTableRow } from './ProjectTableRow'

const HEADINGS: readonly Heading<ProjectSortKey>[] = [
  { id: 'name', header: 'Project', descFirst: false },
  { id: 'transcripts', header: 'Transcripts', descFirst: true },
  { id: 'projects', header: 'Sub-projects', descFirst: true },
  { id: 'latest', header: 'Latest date', descFirst: true },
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

  return (
    <SortedTable
      ref={ref}
      label={label}
      headings={HEADINGS}
      fit={fit}
      sort={sort}
      onSort={setChosen}
      beside="latest"
      actions
      empty={sorted.length === 0 && empty}
    >
      {fit && sorted.map((project) => {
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
    </SortedTable>
  )
}
