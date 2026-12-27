import { useCallback } from 'react'
import { toast } from '@/components/ui/toaster'
import { isProjectGoneError } from '@/core/db-errors'
import {
  moveOrigins, moveReport, NOTHING_UNDONE, undoReport, undoUnconfirmedReport, type MoveOrigin, type UndoTally,
} from '@/core/transcripts/move'
import { useProjectsData, useTranscriptsData } from '@/lib/projects/ProjectsProvider'
import { isRealtimeScopeAbortError } from '@/lib/supabase/realtime'
import type { TranscriptActionTarget } from '@/lib/transcripts/actions'
import { UNDO_WINDOW_MS } from '@/lib/undo'

/** An Undo that wasn't confirmed is worth a longer look than one that was. */
const TRY_AGAIN_MS = 20_000

/** None of what was to be moved is there any more. */
export class TranscriptsGoneError extends Error {}

/**
 * Moves transcripts and says so in a toast that offers to open where they went
 * and to undo it. Rejects if nothing could be moved, for the dialog to show.
 */
export function useMoveTranscripts() {
  const { tree } = useProjectsData()
  const { moveTranscripts, returnTranscripts } = useTranscriptsData()

  return useCallback(async (transcripts: readonly TranscriptActionTarget[], projectId: string | null) => {
    const place = projectId === null ? 'Unfiled' : tree.byId.get(projectId)?.name ?? 'the project'
    const href = projectId === null ? '/unfiled' : `/projects/${projectId}`
    const result = await moveTranscripts(transcripts.map(({ id }) => id), projectId)
    if (result.moved.length + result.already_there.length === 0) throw new TranscriptsGoneError()

    /**
     * Takes them back one project at a time, so that one deleted since holds up
     * only its own. At an answer that is lost it stops: those confirmed stand,
     * and Try again goes on from there.
     */
    const undo = async (origins: readonly MoveOrigin[], tally: UndoTally) => {
      let so = tally
      for (const [index, { projectId: origin, ids }] of origins.entries()) {
        try {
          const { returned, elsewhere, missing } = await returnTranscripts(ids, projectId, origin)
          so = {
            ...so,
            returned: so.returned + returned.length,
            elsewhere: so.elsewhere + elsewhere.length,
            missing: so.missing + missing.length,
          }
        } catch (error) {
          if (isRealtimeScopeAbortError(error)) return
          if (isProjectGoneError(error)) {
            so = { ...so, stranded: so.stranded + ids.length }
            continue
          }
          console.error('[transcripts] Failed to undo a move:', error)
          const left = origins.slice(index)
          toast({
            ...undoUnconfirmedReport(so, left.reduce((sum, group) => sum + group.ids.length, 0), place),
            variant: 'error',
            durationMs: TRY_AGAIN_MS,
            action: { label: 'Try again', onClick: () => void undo(left, so) },
          })
          return
        }
      }
      toast({ ...undoReport(so, place), variant: so.returned > 0 ? 'default' : 'error', durationMs: UNDO_WINDOW_MS })
    }

    const titles = new Map(transcripts.map(({ id, title }) => [id, title]))
    toast({
      ...moveReport(result, place, (id) => titles.get(id) ?? 'Untitled'),
      durationMs: UNDO_WINDOW_MS,
      link: window.location.pathname === href ? undefined : { label: `Open ${place}`, href },
      action: result.moved.length > 0
        ? { label: 'Undo', onClick: () => void undo(moveOrigins(result.moved), NOTHING_UNDONE) }
        : undefined,
    })
  }, [moveTranscripts, returnTranscripts, tree])
}
