"use client"

import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { useTranscriptsData } from '@/lib/projects/ProjectsProvider'
import { isRealtimeScopeAbortError } from '@/lib/supabase/realtime'
import type { TranscriptActionTarget } from '@/lib/transcripts/actions'
import { DELETE_UNCONFIRMED_MESSAGE, deleteRefusal } from '@/lib/transcripts/deleteErrors'

/**
 * The editor's own delete. It waits for the answer, holding the page that has
 * the unsaved work, where a list leaves it to the queue (DeleteTranscriptsDialog).
 */
export function DeleteTranscriptDialog({ target, onClose, onDeleted }: {
  /** Null while it is closed. */
  target: TranscriptActionTarget | null
  onClose: () => void
  onDeleted: () => void
}) {
  const { deleteTranscript } = useTranscriptsData()
  if (!target) return null

  const confirm = async () => {
    try {
      await deleteTranscript(target.id)
    } catch (error) {
      if (isRealtimeScopeAbortError(error)) {
        onClose()
        return
      }
      console.error('Failed to delete transcript:', error)
      throw new Error(deleteRefusal(error) ?? DELETE_UNCONFIRMED_MESSAGE)
    }
    onDeleted()
  }

  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onClose()}
      heading={`Delete "${target.title}"?`}
      description="This will permanently remove the transcript and all associated data. This action cannot be undone."
      onConfirm={confirm}
      confirmLabel="Delete"
      pendingLabel="Deleting…"
    />
  )
}
