'use client'

import { useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { LoadingStatus } from '@/components/ui/loading-status'
import { TryAgainLink } from '@/components/ui/try-again'
import { useDialogFocusRestore } from '@/components/ui/use-dialog-focus-restore'
import { useAboveKeyboard } from '@/lib/hooks/useAboveKeyboard'
import { useProjectsData, useTranscriptsData } from '@/lib/projects/ProjectsProvider'
import { useRetry } from '@/lib/projects/useProjectsLoadState'
import { mapMoveError } from '@/lib/supabase/project-errors'
import { isRealtimeScopeAbortError } from '@/lib/supabase/realtime'
import type { TranscriptActionTarget } from '@/lib/transcripts/actions'
import { TranscriptsGoneError, useMoveTranscripts } from '@/lib/transcripts/useMoveTranscripts'
import type { MoveRequest } from '@/lib/transcripts/useTranscriptActions'
import { ProjectNameDialog } from './ProjectNameDialog'
import { ProjectTreePicker } from './ProjectTreePicker'

/** The row or the bar the dialog was opened from can go with the move. */
const listTickBox = () => document.querySelector<HTMLElement>('[data-tick-all]')

/** Moves one transcript or many. What it moves is settled as it opens. */
export function MoveTranscriptDialog({ request, onClose }: {
  /** Null while it is closed. */
  request: MoveRequest | null
  onClose: () => void
}) {
  // The last one stays while the dialog fades out, and each has a form of its own.
  const [opened, setOpened] = useState({ request, count: 0 })
  if (request && request !== opened.request) setOpened({ request, count: opened.count + 1 })
  const [pending, setPending] = useState(false)
  const { captureFocus, restoreFocus } = useDialogFocusRestore(listTickBox)

  return (
    <Dialog open={request !== null} onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent
        className="top-[8dvh] flex max-h-[min(84dvh,calc(92dvh-var(--keyboard,0px)-8px))] flex-col overflow-hidden p-0"
        // On a phone the search would bring up the keyboard, over the projects to choose from.
        focusSelfOnOpen={request !== null && window.matchMedia?.('(pointer: coarse)').matches}
        onOpenAutoFocus={captureFocus}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          restoreFocus({ preventScroll: true })
        }}
      >
        {opened.request && (
          <MoveForm key={opened.count} request={opened.request} pending={pending} onPending={setPending} onClose={onClose} />
        )}
      </DialogContent>
    </Dialog>
  )
}

function MoveForm({ request, pending, onPending, onClose }: {
  request: MoveRequest
  pending: boolean
  onPending: (pending: boolean) => void
  onClose: () => void
}) {
  const { transcripts: moving, notShown, onMoved } = request
  const many = moving.length > 1
  const { tree, createProject, projectsLoading, projectError, refetchProjects } = useProjectsData()
  const retryProjects = useRetry(refetchProjects)
  // The transcripts can be here before the projects: a list that never loaded isn't an empty one.
  const projectsUnread = Boolean(projectError) && tree.byId.size === 0
  const move = useMoveTranscripts()
  const current = useCurrentProject(moving)
  const [selection, setSelection] = useState(current)
  const [syncedProject, setSyncedProject] = useState(current)
  // Follow a live move made elsewhere, unless the user has already picked another destination.
  // Not this move, which shows at once and is taken back if it fails: the choice is still wanted then.
  if (!pending && syncedProject !== current) {
    setSyncedProject(current)
    if (selection === syncedProject) setSelection(current)
  }
  const [createOpen, setCreateOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const picker = useRef<HTMLDivElement>(null)
  useAboveKeyboard(picker)

  const handleMove = async () => {
    if (selection === undefined) return
    onPending(true)
    setError(null)
    try {
      await move(moving, selection)
      onMoved?.()
      onClose()
    } catch (caught) {
      if (isRealtimeScopeAbortError(caught)) {
        onClose()
        return
      }
      setError(caught instanceof TranscriptsGoneError
        ? many ? 'Those transcripts no longer exist.' : 'That transcript no longer exists.'
        : mapMoveError(caught))
    } finally {
      onPending(false)
    }
  }

  return (
    <>
      {/* The title scrolls too: above a phone's keyboard there is only room for the projects found. */}
      <div className="min-h-0 space-y-4 overflow-y-auto px-6 pb-5 pt-6">
        <div>
          <DialogTitle className="[overflow-wrap:anywhere]">
            {many ? `Move ${moving.length} transcripts` : `Move “${moving[0].title}”`}
          </DialogTitle>
          <DialogDescription className="mt-1">Choose a new project or move {many ? 'them' : 'it'} to Unfiled.</DialogDescription>
        </div>
        <div ref={picker}>
          {projectsLoading ? (
            <LoadingStatus message="Loading projects…" className="text-sm text-muted">
              <span aria-hidden="true">Loading projects…</span>
            </LoadingStatus>
          ) : projectsUnread ? (
            <p role="alert" className="text-sm text-muted">
              We couldn&apos;t load your projects. <TryAgainLink onRetry={retryProjects} />
            </p>
          ) : (
            <ProjectTreePicker tree={tree} value={selection} onChange={setSelection} />
          )}
        </div>
        {/* A new project goes under the selected one, so it waits until that can be seen. */}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={pending || projectsLoading || projectsUnread}
          onClick={() => setCreateOpen(true)}
        >
          New Project
        </Button>
        {many && <MovingList transcripts={moving} notShown={notShown} />}
      </div>
      <div className="shrink-0 border-t border-border bg-subtle px-6 py-4">
        {error && <p role="alert" className="mb-3 text-sm text-ember-red">{error}</p>}
        <div className="flex justify-end gap-3">
          <Button type="button" variant="ghost" disabled={pending} onClick={onClose}>Cancel</Button>
          <Button
            type="button"
            variant="primary"
            // After an answer that was lost, trying again is worth it even if they turn out to be there.
            disabled={pending || selection === undefined || (selection === current && !error)}
            onClick={() => void handleMove()}
          >
            {pending ? 'Moving…' : 'Move'}
          </Button>
        </div>
      </div>
      <ProjectNameDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        mode="create"
        parentId={selection ?? null}
        onSubmit={async (name) => {
          const created = await createProject({ name, parent_id: selection ?? null })
          setSelection(created.id)
          return created
        }}
      />
    </>
  )
}

/** The one project they are all in by now, null for Unfiled; undefined while they are in several. */
function useCurrentProject(moving: readonly TranscriptActionTarget[]): string | null | undefined {
  const { transcripts } = useTranscriptsData()
  return useMemo(() => {
    const live = new Map(transcripts.map((row) => [row.id, row.project_id]))
    // The live row wins over how it was when the dialog opened, so a move made elsewhere is respected.
    const projects = new Set(moving.map(({ id, project_id }) => {
      const now = live.get(id)
      return now === undefined ? project_id : now
    }))
    return projects.size === 1 ? [...projects][0] : undefined
  }, [moving, transcripts])
}

/** Every one that would move, and which of them the list behind isn't showing. */
function MovingList({ transcripts, notShown }: Pick<MoveRequest, 'transcripts' | 'notShown'>) {
  const hidden = notShown?.size ?? 0
  return (
    <div>
      <p className="mb-1.5 text-xs text-muted">
        These {transcripts.length} will move.
        {hidden > 0 && ` ${hidden} of them ${hidden === 1 ? 'isn’t' : 'aren’t'} shown in the list at the moment.`}
      </p>
      <ul
        tabIndex={0}
        aria-label="Transcripts to move"
        className="max-h-44 divide-y divide-border overflow-y-auto rounded-sm border border-border text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-trust-blue/60"
      >
        {transcripts.map(({ id, title }) => (
          <li key={id} className="flex items-center justify-between gap-3 px-3 py-2">
            <span className="min-w-0 [overflow-wrap:anywhere]">{title}</span>
            {notShown?.has(id) && <span className="shrink-0 text-xs text-muted">Not shown</span>}
          </li>
        ))}
      </ul>
    </div>
  )
}
