'use client'

import { useMemo } from 'react'
import { ErrorFallback } from '@/components/ErrorFallback'
import { TranscriptActionDialogs } from '@/components/TranscriptActionDialogs'
import { Button } from '@/components/ui/button'
import { LoadingStatus } from '@/components/ui/loading-status'
import { ProjectActionDialogs } from '@/components/Projects/ProjectActionDialogs'
import { ProjectActionsMenu } from '@/components/Projects/ProjectActionsMenu'
import { ProjectList, ProjectListSkeleton } from '@/components/Projects/ProjectList'
import { ProjectRow } from '@/components/Projects/ProjectRow'
import { ProjectsEmptyState } from '@/components/Projects/ProjectsEmptyState'
import { TranscriptSection } from '@/components/Projects/TranscriptSection'
import {
  descendantCount,
  transcriptCountsByProject,
  transcriptsInProject,
} from '@/core/projects/tree'
import { useProjectsData, useTranscriptsData } from '@/lib/projects/ProjectsProvider'
import { useProjectActions } from '@/lib/projects/useProjectActions'
import { useProjectsLoadState } from '@/lib/projects/useProjectsLoadState'
import { useTranscriptActions } from '@/lib/transcripts/useTranscriptActions'

export default function ProjectsPage() {
  const { tree } = useProjectsData()
  const { transcripts } = useTranscriptsData()
  const { isLoading, loadError, retry } = useProjectsLoadState()
  const projectActions = useProjectActions()
  const transcriptActions = useTranscriptActions()
  const unfiled = useMemo(() => transcriptsInProject(transcripts, null), [transcripts])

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
  const isEmpty = !hasProjects && unfiled.length === 0
  const counts = transcriptCountsByProject(transcripts)

  return (
    <div className="space-y-8">
      <section aria-labelledby="projects-heading">
        <div className="mb-3 flex items-center justify-between border-b border-border pb-2">
          <h1 id="projects-heading" className="font-serif text-2xl text-foreground">Projects</h1>
          {!isEmpty && (
            <Button size="sm" variant="secondary" onClick={() => projectActions.openCreate(null)}>New Project</Button>
          )}
        </div>
        {hasProjects && (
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
        )}
        {isEmpty && <ProjectsEmptyState variant="no-projects" onAction={() => projectActions.openCreate(null)} />}
      </section>

      {!isEmpty && (
        <TranscriptSection
          id="unfiled"
          title="Unfiled"
          transcripts={unfiled}
          actions={transcriptActions}
          empty={<ProjectsEmptyState variant="empty-unfiled" />}
          className="scroll-mt-[var(--header-height)]"
        />
      )}
      <ProjectActionDialogs actions={projectActions} />
      <TranscriptActionDialogs actions={transcriptActions} />
    </div>
  )
}
