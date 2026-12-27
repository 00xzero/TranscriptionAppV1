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

/** What an Export dialog is open for, settled as it opens like a move. Those that aren't finished are named and skipped. */
export type ExportRequest = {
  transcripts: readonly TranscriptActionTarget[]
  /** Saves the editor's waiting edits, which an export reads from the database; false if some weren't saved. */
  saveEdits?: () => Promise<boolean>
  /** Once the files have arrived, with those that failed and can be tried again. */
  onExported?: (failed: ReadonlySet<string>) => void
}

/** What a surface's single Move, Export or Delete dialog is open for, if anything. */
export function useTranscriptActions() {
  const [moveRequest, setMoveRequest] = useState<MoveRequest | null>(null)
  const [exportRequest, setExportRequest] = useState<ExportRequest | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<TranscriptActionTarget | null>(null)

  return {
    moveRequest,
    exportRequest,
    deleteTarget,
    /** For one transcript, from its own menu. Stable, as the rows need. */
    openMove: useCallback((target: TranscriptActionTarget) => setMoveRequest({ transcripts: [target] }), []),
    /** For the ticked ones. */
    openMoveAll: setMoveRequest,
    openExport: useCallback((target: TranscriptActionTarget) => setExportRequest({ transcripts: [target] }), []),
    /** For the ticked ones, and for the editor, which saves first. */
    openExportWith: setExportRequest,
    openDelete: setDeleteTarget,
    closeMove: useCallback(() => setMoveRequest(null), []),
    closeExport: useCallback(() => setExportRequest(null), []),
    closeDelete: useCallback(() => setDeleteTarget(null), []),
  }
}

export type TranscriptActions = ReturnType<typeof useTranscriptActions>
