'use client'

import { ErrorFallback } from '@/components/ErrorFallback'
import { Button } from '@/components/ui/button'
import { LoadingStatus } from '@/components/ui/loading-status'
import { ProjectActionDialogs } from '@/components/Projects/ProjectActionDialogs'
import { ProjectActionsMenu } from '@/components/Projects/ProjectActionsMenu'
import { ProjectList, ProjectListSkeleton } from '@/components/Projects/ProjectList'
import { ProjectRow } from '@/components/Projects/ProjectRow'
import { ProjectsEmptyState } from '@/components/Projects/ProjectsEmptyState'
import {
  descendantCount,
  transcriptCountsByProject,
} from '@/core/projects/tree'
import { useProjectsData, useTranscriptsData } from '@/lib/projects/ProjectsProvider'
import { useProjectActions } from '@/lib/projects/useProjectActions'
import { useProjectsLoadState } from '@/lib/projects/useProjectsLoadState'

export default function ProjectsPage() {
  const { tree } = useProjectsData()
  const { transcripts } = useTranscriptsData()
  const { isLoading, loadError, retry } = useProjectsLoadState()
  const projectActions = useProjectActions()

  if (isLoading) {
    return (
      <LoadingStatus message="Loading projects…">
        <ProjectListSkeleton />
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

  const hasProjects = tree.roots.length > 0
  const counts = transcriptCountsByProject(transcripts)

  return (
    <>
      <section aria-labelledby="projects-heading">
        <div className="mb-3 flex items-center justify-between border-b border-border pb-2">
          <h1 id="projects-heading" className="font-serif text-2xl text-foreground">Projects</h1>
          {hasProjects && (
            <Button size="sm" variant="secondary" onClick={() => projectActions.openCreate(null)}>New Project</Button>
          )}
        </div>
        {hasProjects ? (
          <ProjectList>
            {tree.roots.map((project) => (
              <ProjectRow
                key={project.id}
                project={project}
                directTranscriptCount={counts.get(project.id) ?? 0}
                nestedProjectCount={descendantCount(tree, project.id)}
                actions={(
                  <ProjectActionsMenu
                    project={project}
                    onRename={() => projectActions.openRename(project)}
                    onDelete={() => projectActions.openDelete(project)}
                  />
                )}
              />
            ))}
          </ProjectList>
        ) : (
          <ProjectsEmptyState variant="no-projects" onAction={() => projectActions.openCreate(null)} />
        )}
      </section>

      <ProjectActionDialogs actions={projectActions} />
    </>
  )
}
