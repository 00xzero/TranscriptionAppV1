'use client'

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { notFound, useParams, useRouter } from 'next/navigation'
import { FolderClock, Plus } from 'lucide-react'
import { ErrorFallback } from '@/components/ErrorFallback'
import { TranscriptActionDialogs } from '@/components/TranscriptActionDialogs'
import { Button } from '@/components/ui/button'
import { LoadingStatus } from '@/components/ui/loading-status'
import { ADD_TRANSCRIPTS_ID, AddTranscriptsDialog } from '@/components/Projects/AddTranscriptsDialog'
import { ProjectActionDialogs } from '@/components/Projects/ProjectActionDialogs'
import { ProjectActionsMenu } from '@/components/Projects/ProjectActionsMenu'
import { ProjectHeaderCard } from '@/components/Projects/ProjectHeaderCard'
import { ProjectPeopleDialog } from '@/components/Projects/ProjectPeopleDialog'
import { ProjectsEmptyState } from '@/components/Projects/ProjectsEmptyState'
import { SubprojectsSection } from '@/components/Projects/SubprojectsSection'
import { TranscriptList } from '@/components/TranscriptTable/TranscriptList'
import { TableSkeleton } from '@/components/ui/table'
import {
  activeBranchIds,
  ancestorsOf,
  branchTotals,
} from '@/core/projects/tree'
import { useProjectsData, useTranscriptsData } from '@/lib/projects/ProjectsProvider'
import { usePeopleDialogRoute } from '@/lib/projects/usePeopleDialogRoute'
import { useProjectActions } from '@/lib/projects/useProjectActions'
import {
  transcriptRevision,
  useProjectSpeakerSummaries,
} from '@/lib/projects/useProjectSpeakerSummaries'
import { useProjectsLoadState } from '@/lib/projects/useProjectsLoadState'
import { useTranscriptActions } from '@/lib/transcripts/useTranscriptActions'
import { useTranscriptSelection } from '@/lib/transcripts/useTranscriptSelection'

// The project is the page's own, so it has no column.
const TRANSCRIPT_COLUMNS = ['date', 'duration', 'tags', 'added'] as const
const TRANSCRIPTS_HEADING = { id: 'project-transcripts-heading', title: 'Transcripts' }

function ProjectLoadingState({ label = 'Loading project' }: { label?: string }) {
  return (
    <LoadingStatus message={`${label}…`}>
      <div className="mb-6 h-8 w-52 animate-pulse rounded-sm bg-subtle" />
      <TableSkeleton />
    </LoadingStatus>
  )
}

export default function ProjectPage() {
  const { projectId } = useParams<{ projectId: string }>()

  // The people dialog reads the address (useSearchParams), which needs a
  // Suspense boundary.
  return (
    <Suspense fallback={<ProjectLoadingState />}>
      <ProjectPageContent key={projectId} projectId={projectId} />
    </Suspense>
  )
}

function ProjectBeingDeleted({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="flex items-center justify-center px-6 py-16 text-center">
      <div className="max-w-lg">
        <FolderClock className="mx-auto h-10 w-10 text-amber-600" aria-hidden="true" />
        <h1 className="mt-4 font-serif text-4xl text-foreground">This project is being deleted</h1>
        <p className="mt-3 text-sm leading-relaxed text-muted">
          Its contents are unavailable while deletion finishes.
        </p>
        <Button className="mt-5" variant="destructive" onClick={onRetry}>
          Retry Delete
        </Button>
      </div>
    </div>
  )
}

function ProjectPageContent({ projectId }: { projectId: string }) {
  const router = useRouter()
  const { tree } = useProjectsData()
  const { transcripts } = useTranscriptsData()
  const { isLoading, loadError, retry } = useProjectsLoadState()
  const project = tree.byId.get(projectId)
  const currentAncestorIds = project
    ? (ancestorsOf(tree, projectId) ?? []).map((ancestor) => ancestor.id)
    : null
  const [lastKnownAncestorIds, setLastKnownAncestorIds] = useState<string[] | null>(
    currentAncestorIds
  )
  const [addOpen, setAddOpen] = useState(false)
  const projectActions = useProjectActions()
  const transcriptActions = useTranscriptActions()
  const selection = useTranscriptSelection()
  const directTranscripts = useMemo(
    () => transcripts.filter((transcript) => transcript.project_id === projectId),
    [transcripts, projectId]
  )
  const totals = useMemo(() => branchTotals(tree, transcripts), [tree, transcripts])
  // The whole branch, as the people dialog lists it: a project's speakers
  // include everyone in the projects nested in it.
  //
  // Gated on a resolved, active project. The hook itself must be called
  // unconditionally — the early returns below would otherwise skip it — so the
  // gate is an empty id set instead, which the hook short-circuits without a
  // request. Asking earlier would fire against a route id that may not be a uuid
  // at all, or against a project that turns out to be missing or mid-deletion,
  // and Postgres would reject the cast noisily for nothing.
  const speakerProject = !isLoading && !loadError && project && !project.deleting_at ? project : null
  const speakerIds = useMemo(
    () => (speakerProject ? [speakerProject.id] : []),
    [speakerProject]
  )
  // Only the branch's transcripts can change a branch-scope answer.
  const branchTranscripts = useMemo(() => {
    if (!speakerProject) return []
    const branch = new Set(activeBranchIds(tree, speakerProject.id))
    return transcripts.filter((t) => t.project_id !== null && branch.has(t.project_id))
  }, [tree, transcripts, speakerProject])
  const speakersRevision = useMemo(
    () => (speakerProject ? transcriptRevision(branchTranscripts) : ''),
    [branchTranscripts, speakerProject]
  )
  const speakers = useProjectSpeakerSummaries(speakerIds, true, speakersRevision)
  // Open while the address says so (`?people`, `?people=<person>`), so browser
  // Back and Forward step through it and coming back finds it as it was.
  const peopleRoute = usePeopleDialogRoute()
  const peopleOpen = peopleRoute.screen.kind !== 'closed'
  const speakersButtonRef = useRef<HTMLButtonElement>(null)
  const headerSpeakerCount = speakerProject ? speakers.summaries.get(speakerProject.id)?.speaker_count : undefined
  const reloadSpeakers = speakers.reload
  // The dialog and the header load separately. When the dialog's fresher answer
  // disagrees, the header reads again: once per dialog load, never in a loop.
  const onPeopleLoaded = useCallback((total: number) => {
    if (headerSpeakerCount !== undefined && headerSpeakerCount !== total) reloadSpeakers()
  }, [headerSpeakerCount, reloadSpeakers])

  if (
    currentAncestorIds &&
    (lastKnownAncestorIds === null ||
      lastKnownAncestorIds.length !== currentAncestorIds.length ||
      lastKnownAncestorIds.some((id, index) => id !== currentAncestorIds[index]))
  ) {
    setLastKnownAncestorIds(currentAncestorIds)
  }

  useEffect(() => {
    if (isLoading || loadError || project || lastKnownAncestorIds === null) return

    const destination = [...lastKnownAncestorIds]
      .reverse()
      .find((ancestorId) => tree.byId.has(ancestorId))
    router.replace(destination ? `/projects/${destination}` : '/projects')
  }, [isLoading, lastKnownAncestorIds, loadError, project, router, tree])

  if (isLoading) return <ProjectLoadingState />

  if (loadError) {
    return (
      <ErrorFallback
        title="We couldn't load this project"
        description="The project is temporarily unavailable. Try loading it again."
        primary={{ kind: 'button', label: 'Try again', onClick: retry }}
        secondary={{ kind: 'link', label: 'Back to projects', href: '/projects' }}
      />
    )
  }

  if (!project) {
    if (lastKnownAncestorIds !== null) {
      return <ProjectLoadingState label="Opening the nearest project" />
    }
    notFound()
  }

  const children = tree.childrenOf.get(project.id) ?? []
  // Also while some are ticked that have all moved elsewhere: the list holds their bar.
  const showsTranscripts = directTranscripts.length > 0 || selection.ticked.size > 0
  const isEmpty = children.length === 0 && !showsTranscripts
  return (
    <>
      {project.deleting_at ? (
        <ProjectBeingDeleted onRetry={() => projectActions.openDelete(project)} />
      ) : (
        <div className="space-y-6">
          <ProjectHeaderCard
            project={project}
            directTranscriptCount={directTranscripts.length}
            totals={totals.get(project.id) ?? { transcripts: directTranscripts.length, projects: 0, latestDay: null }}
            speakerSummary={speakers.summaries.get(project.id)}
            speakersLoading={speakers.loading}
            onOpenSpeakers={peopleRoute.open}
            speakersOpen={peopleOpen}
            speakersButtonRef={speakersButtonRef}
            actions={(
              <>
                <Button size="sm" variant="secondary" className="gap-1.5" onClick={() => projectActions.openCreate(project.id)}>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  New Project
                </Button>
                {/* While the project is empty, its empty state offers this. */}
                {!isEmpty && (
                  <Button id={ADD_TRANSCRIPTS_ID} size="sm" variant="secondary" className="gap-1.5" onClick={() => setAddOpen(true)}>
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    Add Transcripts
                  </Button>
                )}
              </>
            )}
            menu={(
              <ProjectActionsMenu
                project={project}
                onRename={() => projectActions.openRename(project)}
                onDelete={() => projectActions.openDelete(project)}
              />
            )}
          />

          {isEmpty && <ProjectsEmptyState variant="empty-project" onAction={() => setAddOpen(true)} />}
          {children.length > 0 && (
            <SubprojectsSection projectId={project.id} projects={children} totals={totals} actions={projectActions} />
          )}
          {showsTranscripts && (
            <TranscriptList
              transcripts={directTranscripts}
              columns={TRANSCRIPT_COLUMNS}
              actions={transcriptActions}
              selection={selection}
              name={project.name}
              heading={TRANSCRIPTS_HEADING}
            />
          )}
          {addOpen && <AddTranscriptsDialog projectId={project.id} onClose={() => setAddOpen(false)} />}
          {peopleOpen && (
            <ProjectPeopleDialog
              key={project.id}
              project={project}
              tree={tree}
              branchTranscripts={branchTranscripts}
              returnFocusRef={speakersButtonRef}
              route={peopleRoute}
              onLoaded={onPeopleLoaded}
            />
          )}
          <TranscriptActionDialogs actions={transcriptActions} />
        </div>
      )}
      {/* One place for both states: a delete marks the project partway through, and its dialog must stay. */}
      <ProjectActionDialogs actions={projectActions} />
    </>
  )
}
