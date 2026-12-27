'use client'

import { useDeferredValue, useMemo, useState } from 'react'
import { Plus } from 'lucide-react'
import { ErrorFallback } from '@/components/ErrorFallback'
import { countLabel } from '@/components/Projects/format'
import { ProjectActionDialogs } from '@/components/Projects/ProjectActionDialogs'
import { ProjectsEmptyState } from '@/components/Projects/ProjectsEmptyState'
import { ProjectTable } from '@/components/ProjectTable/ProjectTable'
import { Button } from '@/components/ui/button'
import { LoadingStatus } from '@/components/ui/loading-status'
import { SearchField } from '@/components/ui/search-field'
import { TableSkeleton } from '@/components/ui/table'
import { matchByName } from '@/core/names'
import { branchTotals } from '@/core/projects/tree'
import { useProjectsData, useTranscriptsData } from '@/lib/projects/ProjectsProvider'
import { useProjectActions, type ProjectActions } from '@/lib/projects/useProjectActions'
import { useProjectsLoadState } from '@/lib/projects/useProjectsLoadState'

export default function ProjectsPage() {
  const { tree } = useProjectsData()
  const { isLoading, loadError, retry } = useProjectsLoadState()
  const projectActions = useProjectActions()

  if (isLoading) {
    return (
      <LoadingStatus message="Loading projects…">
        <TableSkeleton search />
      </LoadingStatus>
    )
  }

  if (loadError) {
    return (
      <ErrorFallback
        title="We couldn't load your projects"
        description="The project list is temporarily unavailable. Try loading it again."
        primary={{ kind: 'button', label: 'Try again', onClick: retry }}
        secondary={{ kind: 'link', label: 'Go home', href: '/' }}
      />
    )
  }

  return (
    <>
      {/* The header above shows the same name. */}
      <h1 className="sr-only">Projects</h1>
      {tree.roots.length > 0
        ? <ProjectsList actions={projectActions} />
        : <ProjectsEmptyState variant="no-projects" onAction={() => projectActions.openCreate(null)} />}
      <ProjectActionDialogs actions={projectActions} />
    </>
  )
}

/** The top-level projects, or every project whose name holds what is searched for. */
function ProjectsList({ actions }: { actions: ProjectActions }) {
  const { tree } = useProjectsData()
  const { transcripts } = useTranscriptsData()
  const [query, setQuery] = useState('')
  // Typing never waits for the table to be drawn again.
  const searched = useDeferredValue(query).trim()

  const totals = useMemo(() => branchTotals(tree, transcripts), [tree, transcripts])
  const shown = useMemo(
    () => (searched ? matchByName([...tree.byId.values()], searched) : tree.roots),
    [tree, searched]
  )
  const nested = tree.roots.reduce((sum, root) => sum + (totals.get(root.id)?.projects ?? 0), 0)
  const count = countLabel(shown.length, 'project', 'projects')

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <SearchField label="Search projects" value={query} onChange={setQuery} className="min-w-0 max-w-[340px] flex-1" />
        <Button size="sm" variant="primary" className="ml-auto h-[34px] shrink-0 gap-1.5" onClick={() => actions.openCreate(null)}>
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          New Project
        </Button>
      </div>
      <ProjectTable
        label="Projects"
        projects={shown}
        totals={totals}
        showPaths={searched !== ''}
        actions={actions}
        empty={(
          <>
            <p>No projects match.</p>
            <Button size="sm" className="mt-4" onClick={() => setQuery('')}>Clear search</Button>
          </>
        )}
      />
      <p role="status" className="text-xs tabular-nums text-muted">
        {searched
          ? `${count} found, sub-projects included`
          : `${count}${nested > 0 ? ` · ${countLabel(nested, 'sub-project', 'sub-projects')} inside ${shown.length === 1 ? 'it' : 'them'}` : ''}`}
      </p>
    </div>
  )
}
