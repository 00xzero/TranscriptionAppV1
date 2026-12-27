import { useCallback, useState } from 'react'
import type { TranscriptActionTarget } from '@/lib/transcripts/actions'

/** What a Move dialog is open for. It stays the same while the dialog is open, whatever the list does. */
export type MoveRequest = {
  transcripts: readonly TranscriptActionTarget[]
  /** Those among them that the list isn't showing. */
  notShown?: ReadonlySet<string>
  /** Once they have moved. */
  onMoved?: () => void
}

/** What a surface's single Move or Delete dialog is open for, if anything. */
export function useTranscriptActions() {
  const [moveRequest, setMoveRequest] = useState<MoveRequest | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<TranscriptActionTarget | null>(null)

  return {
    moveRequest,
    deleteTarget,
    /** For one transcript, from its own menu. Stable, as the rows need. */
    openMove: useCallback((target: TranscriptActionTarget) => setMoveRequest({ transcripts: [target] }), []),
    /** For the ticked ones. */
    openMoveAll: setMoveRequest,
    openDelete: setDeleteTarget,
    closeMove: useCallback(() => setMoveRequest(null), []),
    closeDelete: useCallback(() => setDeleteTarget(null), []),
  }
}

export type TranscriptActions = ReturnType<typeof useTranscriptActions>
