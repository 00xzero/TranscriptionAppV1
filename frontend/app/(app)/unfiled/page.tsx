'use client'

import { useMemo } from 'react'
import { ErrorFallback } from '@/components/ErrorFallback'
import { ProjectsEmptyState } from '@/components/Projects/ProjectsEmptyState'
import { TranscriptActionDialogs } from '@/components/TranscriptActionDialogs'
import { TranscriptList, TranscriptListSkeleton } from '@/components/TranscriptTable/TranscriptList'
import { LoadingStatus } from '@/components/ui/loading-status'
import { useTranscriptsData } from '@/lib/projects/ProjectsProvider'
import { useRetry } from '@/lib/projects/useProjectsLoadState'
import { useTranscriptActions } from '@/lib/transcripts/useTranscriptActions'
import { useTranscriptSelection } from '@/lib/transcripts/useTranscriptSelection'

const COLUMNS = ['date', 'duration', 'tags', 'added'] as const

/** The transcripts in no project. */
export default function UnfiledPage() {
  const { transcripts, transcriptsLoading, transcriptError, refetchTranscripts } = useTranscriptsData()
  const retry = useRetry(refetchTranscripts)
  const actions = useTranscriptActions()
  const selection = useTranscriptSelection()
  const unfiled = useMemo(() => transcripts.filter((transcript) => transcript.project_id === null), [transcripts])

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
    <div className="px-3.5 pb-10 pt-(--page-top) md:px-6 xl:px-10">
      {/* The header above shows the same name. */}
      <h1 className="sr-only">Unfiled</h1>
      {transcriptsLoading ? (
        <LoadingStatus message="Loading transcripts…">
          <TranscriptListSkeleton />
        </LoadingStatus>
      ) : unfiled.length === 0 && selection.ticked.size === 0 ? (
        <ProjectsEmptyState variant="empty-unfiled" />
      ) : (
        <TranscriptList transcripts={unfiled} columns={COLUMNS} actions={actions} selection={selection} name="Unfiled" />
      )}
      <TranscriptActionDialogs actions={actions} />
    </div>
  )
}
