import { useCallback, useState } from 'react'
import type { TranscriptActionTarget } from '@/lib/transcripts/actions'

/** What a dialog is open for. It stays the same while the dialog is open, whatever the list does. */
type ActionRequest = {
  transcripts: readonly TranscriptActionTarget[]
  /** Those among them that the list isn't showing. */
  notShown?: ReadonlySet<string>
}
export type MoveRequest = ActionRequest & {
  /** Once they have moved. */
  onMoved?: () => void
}
export type DeleteRequest = ActionRequest & {
  /** Once deleting them is left to the queue. */
  onConfirmed?: () => void
}

/** What a surface's single Move or Delete dialog is open for, if anything. */
export function useTranscriptActions() {
  const [moveRequest, setMoveRequest] = useState<MoveRequest | null>(null)
  const [deleteRequest, setDeleteRequest] = useState<DeleteRequest | null>(null)

  return {
    moveRequest,
    deleteRequest,
    /** For one transcript, from its own menu. Stable, as the rows need. */
    openMove: useCallback((target: TranscriptActionTarget) => setMoveRequest({ transcripts: [target] }), []),
    openDelete: useCallback((target: TranscriptActionTarget) => setDeleteRequest({ transcripts: [target] }), []),
    /** For the ticked ones. */
    openMoveAll: setMoveRequest,
    openDeleteAll: setDeleteRequest,
    closeMove: useCallback(() => setMoveRequest(null), []),
    closeDelete: useCallback(() => setDeleteRequest(null), []),
  }
}

export type TranscriptActions = ReturnType<typeof useTranscriptActions>
