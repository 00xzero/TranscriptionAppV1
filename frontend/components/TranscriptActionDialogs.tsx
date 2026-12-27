'use client'

import { DeleteTranscriptDialog } from '@/components/DeleteTranscriptDialog'
import ExportModal from '@/components/ExportModal'
import { MoveTranscriptDialog } from '@/components/Projects/MoveTranscriptDialog'
import { useTranscriptsData } from '@/lib/projects/ProjectsProvider'
import { isRealtimeScopeAbortError } from '@/lib/supabase/realtime'
import { deleteTranscriptErrorMessage } from '@/lib/transcripts/deleteErrors'
import type { TranscriptActions } from '@/lib/transcripts/useTranscriptActions'

/**
 * The one Move, Export and Delete dialog a surface mounts for all of its transcript rows, ticked or not.
 * Reading provider data here keeps the owning surface off the context subscription.
 */
export function TranscriptActionDialogs({
  actions,
  onDeleted,
}: {
  actions: TranscriptActions
  onDeleted?: () => void
}) {
  const { deleteTranscript } = useTranscriptsData()
  const { moveRequest, exportRequest, deleteTarget } = actions

  const confirmDelete = async (id: string) => {
    try {
      await deleteTranscript(id)
    } catch (error) {
      if (isRealtimeScopeAbortError(error)) {
        actions.closeDelete()
        return
      }
      console.error('Failed to delete transcript:', error)
      throw new Error(deleteTranscriptErrorMessage(error))
    }
    onDeleted?.()
  }

  return (
    <>
      {deleteTarget && (
        <DeleteTranscriptDialog
          open
          title={deleteTarget.title}
          onOpenChange={(open) => !open && actions.closeDelete()}
          onConfirm={() => confirmDelete(deleteTarget.id)}
        />
      )}
      <MoveTranscriptDialog request={moveRequest} onClose={actions.closeMove} />
      <ExportModal request={exportRequest} onClose={actions.closeExport} />
    </>
  )
}
