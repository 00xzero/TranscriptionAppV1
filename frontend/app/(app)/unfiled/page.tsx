'use client'

import { useMemo } from 'react'
import { ErrorFallback } from '@/components/ErrorFallback'
import { TranscriptActionDialogs } from '@/components/TranscriptActionDialogs'
import { ProjectListSkeleton } from '@/components/Projects/ProjectList'
import { ProjectsEmptyState } from '@/components/Projects/ProjectsEmptyState'
import { TranscriptSection } from '@/components/Projects/TranscriptSection'
import { LoadingStatus } from '@/components/ui/loading-status'
import { transcriptsInProject } from '@/core/projects/tree'
import { useTranscriptsData } from '@/lib/projects/ProjectsProvider'
import { useRetry } from '@/lib/projects/useProjectsLoadState'
import { useTranscriptActions } from '@/lib/transcripts/useTranscriptActions'

/** The transcripts in no project. */
export default function UnfiledPage() {
  const { transcripts, transcriptsLoading, transcriptError, refetchTranscripts } = useTranscriptsData()
  const retry = useRetry(refetchTranscripts)
  const actions = useTranscriptActions()
  const unfiled = useMemo(() => transcriptsInProject(transcripts, null), [transcripts])

  // A list that never loaded isn't an empty one; one that has keeps its rows.
  if (!transcriptsLoading && transcriptError && transcripts.length === 0) {
    return (
      <ErrorFallback
        title="We couldn't load your transcripts"
        description="The transcript list is temporarily unavailable. Try loading it again."
        primary={{ kind: 'button', label: 'Try again', onClick: retry }}
        secondary={{ kind: 'link', label: 'Go home', href: '/' }}
      />
    )
  }

  return (
    <div className="px-6 pb-10 pt-(--page-top) md:px-10">
      {transcriptsLoading ? (
        <LoadingStatus message="Loading transcripts…">
          <ProjectListSkeleton />
        </LoadingStatus>
      ) : (
        <TranscriptSection
          id="unfiled"
          title="Unfiled"
          titleAs="h1"
          transcripts={unfiled}
          actions={actions}
          empty={<ProjectsEmptyState variant="empty-unfiled" />}
        />
      )}
      <TranscriptActionDialogs actions={actions} />
    </div>
  )
}
