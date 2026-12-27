'use client'

import { ChevronDown, ChevronRight } from 'lucide-react'
import { ProjectTable } from '@/components/ProjectTable/ProjectTable'
import type { Project } from '@/contracts/db'
import type { BranchTotals } from '@/core/projects/tree'
import { useProjectsData } from '@/lib/projects/ProjectsProvider'
import type { ProjectActions } from '@/lib/projects/useProjectActions'
import { usePreferences } from '@/lib/settings/usePreferences'
import { ListCount, ListSectionHeading } from './ProjectList'

const HEADING_ID = 'project-subprojects-heading'

/** The projects directly inside one, under a heading that closes them. Each project remembers whether it was closed. */
export function SubprojectsSection({ projectId, projects, totals, actions }: {
  projectId: string
  /** At least one, and the same array until the list changes. */
  projects: readonly Project[]
  totals: ReadonlyMap<string, BranchTotals>
  actions: ProjectActions
}) {
  const { tree } = useProjectsData()
  const { preferences: { closedSubprojects }, update } = usePreferences()
  const open = !closedSubprojects.includes(projectId)
  const toggle = () => {
    // Those deleted since are forgotten, so the list never outgrows the projects.
    const others = closedSubprojects.filter((id) => id !== projectId && tree.byId.has(id))
    update({ closedSubprojects: open ? [...others, projectId] : others })
  }
  const Chevron = open ? ChevronDown : ChevronRight

  return (
    <section aria-labelledby={HEADING_ID}>
      <ListSectionHeading
        id={HEADING_ID}
        title={(
          <button
            type="button"
            aria-expanded={open}
            onClick={toggle}
            className="group/toggle -ml-1 flex items-center gap-1.5 rounded-sm pr-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-trust-blue/60"
          >
            <Chevron className="h-4 w-4 text-muted transition-colors group-hover/toggle:text-foreground" aria-hidden="true" />
            Sub-projects
          </button>
        )}
        meta={<ListCount shown={projects.length} total={projects.length} noun="sub-project" />}
      />
      {open && <ProjectTable label="Sub-projects" projects={projects} totals={totals} actions={actions} />}
    </section>
  )
}
