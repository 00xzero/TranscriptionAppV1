"use client"

import { useMemo } from 'react'
import { GuardedLink as Link } from '@/lib/recording/guardedNavigation'
import { useAuth } from '@/lib/auth/AuthProvider'
import { useProjectsData, useTranscriptsData } from '@/lib/projects/ProjectsProvider'
import { TranscriptActionsMenu } from '@/components/TranscriptActionsMenu'
import { TranscriptActionDialogs } from '@/components/TranscriptActionDialogs'
import { EmptyState } from '@/components/EmptyState'
import { useClockText } from '@/lib/clock'
import { useModal } from '@/lib/ModalContext'
import { ListRowSkeleton, ProjectList } from '@/components/Projects/ProjectList'
import { TranscriptRow } from '@/components/Projects/TranscriptRow'
import { ProjectActionDialogs } from '@/components/Projects/ProjectActionDialogs'
import { ProjectActionsMenu } from '@/components/Projects/ProjectActionsMenu'
import { RecentProjectsCarousel } from '@/components/Projects/RecentProjectsCarousel'
import { LoadingStatus } from '@/components/ui/loading-status'
import {
  selectRecentProjects,
  type RecentProjectScope,
} from '@/core/projects/activity'
import { useProjectActions } from '@/lib/projects/useProjectActions'
import {
  transcriptRevision,
  useProjectSpeakerSummaries,
} from '@/lib/projects/useProjectSpeakerSummaries'
import type { RecentProjectCardViewData } from '@/components/Projects/RecentProjectCard'
import { transcriptProjectLabel } from '@/components/Projects/format'
import { transcriptActionTarget } from '@/lib/transcripts/actions'
import { useTranscriptActions } from '@/lib/transcripts/useTranscriptActions'

/**
 * Escape hatch. `'top-level'` shows ground-level folders only, with branch rollups.
 * Switch to `'all'` to restore the previous mixed parent/nested cards with direct
 * counts and parent-path labels; nothing else needs to change.
 */
const RECENT_PROJECT_SCOPE: RecentProjectScope = 'top-level'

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
  const { projects, tree, projectsLoading } = useProjectsData()
  const { transcripts, transcriptsLoading: isLoading } = useTranscriptsData()
  const projectActions = useProjectActions()
  const { openCaptureModal } = useModal()
  const transcriptActions = useTranscriptActions()

  const recentProjectCards = useMemo(
    () =>
      selectRecentProjects({
        scope: RECENT_PROJECT_SCOPE,
        tree,
        projects,
        transcripts,
        limit: RECENT_PROJECT_LIMIT,
      }),
    [projects, transcripts, tree]
  )

  // One RPC for the whole rail. The scope has to track the card counts: at
  // 'top-level' those are branch rollups, so the speakers are the branch's too.
  const recentProjectIds = useMemo(
    () => recentProjectCards.map((card) => card.project.id),
    [recentProjectCards]
  )
  // Stamped over every transcript, not just the rail's: at 'top-level' the cards
  // roll up whole branches, so a transcript anywhere can change what they show.
  const transcriptsRevision = useMemo(() => transcriptRevision(transcripts), [transcripts])
  const speakers = useProjectSpeakerSummaries(
    recentProjectIds,
    RECENT_PROJECT_SCOPE === 'top-level',
    transcriptsRevision
  )

  const recentProjectCardsWithSpeakers = useMemo<RecentProjectCardViewData[]>(
    () =>
      recentProjectCards.map((card) => ({
        ...card,
        speakerSummary: speakers.summaries.get(card.project.id),
        speakersLoading: speakers.loading,
      })),
    [recentProjectCards, speakers.loading, speakers.summaries]
  )

  const projectsAreLoading = projectsLoading || isLoading

  const getUserFirstName = () => {
    if (!user) return 'there'
    const name = user.name || user.email?.split('@')[0] || 'there'
    return name.split(' ')[0]
  }

  return (
    <>
      <div className="pt-[80px] px-6 pb-6 md:pt-[80px] md:px-10 md:pb-10 space-y-10 scroll-smooth">
      <h2 className="font-serif text-3xl text-ink dark:text-paper mb-6">
        <Greeting name={getUserFirstName()} />
      </h2>

      <RecentProjectsCarousel
        cards={recentProjectCardsWithSpeakers}
        loading={projectsAreLoading}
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
          <h3 className="font-serif text-xl text-ink dark:text-paper">Recent Transcripts</h3>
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
            titleAs="h4"
          />
        ) : (
          <ProjectList>
            {transcripts.slice(0, 5).map((transcript) => {
              const target = transcriptActionTarget(transcript)
              return (
                <TranscriptRow
                  key={transcript.id}
                  transcript={transcript}
                  projectPath={transcriptProjectLabel(tree, transcript.project_id)}
                  actions={(
                    <TranscriptActionsMenu
                      title={target.title}
                      transcriptId={target.id}
                      onMove={() => transcriptActions.openMove(target)}
                      onDelete={() => transcriptActions.openDelete(target)}
                    />
                  )}
                />
              )
            })}
          </ProjectList>
        )}
      </section>
      </div>
      <ProjectActionDialogs actions={projectActions} />
      <TranscriptActionDialogs actions={transcriptActions} />
    </>
  )
}
