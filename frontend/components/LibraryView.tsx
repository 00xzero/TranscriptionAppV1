"use client"

import { useMemo } from 'react'
import { GuardedLink as Link } from '@/lib/recording/guardedNavigation'
import { useAuth } from '@/lib/auth/AuthProvider'
import { useProjectsData, useTranscriptsData } from '@/lib/projects/ProjectsProvider'
import { TranscriptActionDialogs } from '@/components/TranscriptActionDialogs'
import { EmptyState } from '@/components/EmptyState'
import { ErrorFallback } from '@/components/ErrorFallback'
import { useClockText } from '@/lib/clock'
import { useModal } from '@/lib/ModalContext'
import { ListRowSkeleton, ProjectList } from '@/components/Projects/ProjectList'
import { TranscriptRow } from '@/components/Projects/TranscriptRow'
import { ProjectActionDialogs } from '@/components/Projects/ProjectActionDialogs'
import { ProjectActionsMenu } from '@/components/Projects/ProjectActionsMenu'
import { RecentProjectsCarousel } from '@/components/Projects/RecentProjectsCarousel'
import { LoadingStatus } from '@/components/ui/loading-status'
import { selectRecentProjects } from '@/core/projects/activity'
import { useProjectActions } from '@/lib/projects/useProjectActions'
import { useProjectsLoadState, useRetry } from '@/lib/projects/useProjectsLoadState'
import {
  transcriptRevision,
  useProjectSpeakerSummaries,
} from '@/lib/projects/useProjectSpeakerSummaries'
import type { RecentProjectCardViewData } from '@/components/Projects/RecentProjectCard'
import { transcriptProjectLabel } from '@/components/Projects/format'
import { useTags } from '@/lib/tags/TagsProvider'
import { useTranscriptActions } from '@/lib/transcripts/useTranscriptActions'

/** Cards in the carousel. The creation control is extra and never counts against it. */
const RECENT_PROJECT_LIMIT = 6

function greeting(): string {
  const hour = new Date().getHours()
  if (hour < 12) return 'Good morning'
  if (hour < 17) return 'Good afternoon'
  return 'Good evening'
}

/**
 * The page is prerendered, so its HTML can't know the reader's time of day:
 * until it has hydrated, a space holds the heading's line.
 */
function Greeting({ name }: { name: string }) {
  const words = useClockText(greeting, null)
  return words === null ? '\u00a0' : `${words}, ${name}.`
}

export default function LibraryView() {
  const { user } = useAuth()
  const { tree, projectsLoading, projectError, refetchProjects } = useProjectsData()
  const { transcripts, transcriptsLoading: isLoading, transcriptError } = useTranscriptsData()
  const { retry } = useProjectsLoadState()
  const retryProjects = useRetry(refetchProjects)
  const projectActions = useProjectActions()
  const { openCaptureModal } = useModal()
  const transcriptActions = useTranscriptActions()

  const recentProjectCards = useMemo(
    () => selectRecentProjects({ tree, transcripts, limit: RECENT_PROJECT_LIMIT }),
    [transcripts, tree]
  )

  // One RPC for the whole rail. The cards count whole branches, so the
  // speakers are the branch's too.
  const recentProjectIds = useMemo(
    () => recentProjectCards.map((card) => card.project.id),
    [recentProjectCards]
  )
  // Stamped over every transcript, not just the rail's: the cards cover whole
  // branches, so a transcript anywhere can change what they show.
  const transcriptsRevision = useMemo(() => transcriptRevision(transcripts), [transcripts])
  const speakers = useProjectSpeakerSummaries(recentProjectIds, true, transcriptsRevision)

  const recentProjectCardsWithSpeakers = useMemo<RecentProjectCardViewData[]>(
    () =>
      recentProjectCards.map((card) => ({
        ...card,
        speakerSummary: speakers.summaries.get(card.project.id),
        speakersLoading: speakers.loading,
      })),
    [recentProjectCards, speakers.loading, speakers.summaries]
  )

  const tags = useTags()
  const recentTranscripts = useMemo(
    () => transcripts.slice(0, 5).map((transcript) => ({
      transcript,
      projectPath: transcriptProjectLabel(tree, transcript.project_id),
    })),
    [transcripts, tree]
  )

  const projectsAreLoading = projectsLoading || isLoading

  const getUserFirstName = () => {
    if (!user) return 'there'
    const name = user.name || user.email?.split('@')[0] || 'there'
    return name.split(' ')[0]
  }

  return (
    <>
      {/* A list that never loaded isn't an empty one. Without the transcripts
          nothing here is right, since the cards count them; without the
          projects, the transcripts still are. */}
      {transcriptError ? (
        <ErrorFallback
          title="We couldn't load your library"
          description="Your projects and transcripts are temporarily unavailable. Try loading them again."
          primary={{ kind: 'button', label: 'Try again', onClick: retry }}
        />
      ) : (
      <div className="pt-[80px] px-6 pb-6 md:pt-[80px] md:px-10 md:pb-10 space-y-10 scroll-smooth">
      <h1 className="font-serif text-3xl text-foreground mb-6">
        <Greeting name={getUserFirstName()} />
      </h1>

      <RecentProjectsCarousel
        cards={recentProjectCardsWithSpeakers}
        loading={projectsAreLoading}
        onRetry={projectError ? retryProjects : undefined}
        onCreate={() => projectActions.openCreate(null)}
        renderCardActions={(project) => (
          <ProjectActionsMenu
            project={project}
            onRename={() => projectActions.openRename(project)}
            onDelete={() => projectActions.openDelete(project)}
          />
        )}
      />

      {/* Recent Transcripts Section - Using Real Data */}
      <section className="mt-8">
        <div className="flex items-center justify-between mb-4 border-b border-(--border) pb-2">
          <h2 className="font-serif text-xl text-foreground">Recent Transcripts</h2>
          <Link href="/transcripts" title="View all transcripts" className="text-xs font-mono text-trust-blue hover:underline uppercase tracking-wide">
            View All
          </Link>
        </div>

        {isLoading ? (
          <LoadingStatus message="Loading recent transcripts…">
            <ProjectList>
              {[0, 1, 2].map((row) => (
                <ListRowSkeleton key={row} />
              ))}
            </ProjectList>
          </LoadingStatus>
        ) : transcripts.length === 0 ? (
          <EmptyState
            size="compact"
            figure="typewriter"
            eyebrow="Transcripts"
            title="A page waiting for a voice"
            description="Record a conversation or upload a file, and its transcript lands here."
            action={{ label: 'Capture', onClick: () => openCaptureModal() }}
            titleAs="h3"
          />
        ) : (
          <ProjectList>
            {recentTranscripts.map(({ transcript, projectPath }) => (
              <TranscriptRow
                key={transcript.id}
                transcript={transcript}
                tags={tags.tagsOf(transcript.id)}
                projectPath={projectPath}
                onMove={transcriptActions.openMove}
                onDelete={transcriptActions.openDelete}
              />
            ))}
          </ProjectList>
        )}
      </section>
      </div>
      )}
      <ProjectActionDialogs actions={projectActions} />
      <TranscriptActionDialogs actions={transcriptActions} />
    </>
  )
}
