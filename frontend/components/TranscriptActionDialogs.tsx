'use client'

import { DeleteTranscriptsDialog } from '@/components/DeleteTranscriptsDialog'
import { MoveTranscriptDialog } from '@/components/Projects/MoveTranscriptDialog'
import type { TranscriptActions } from '@/lib/transcripts/useTranscriptActions'

/**
 * The one Move and one Delete dialog a surface mounts for all of its transcript rows, ticked or not.
 * They read provider data themselves, which keeps the owning surface off the context subscription.
 */
export function TranscriptActionDialogs({ actions }: { actions: TranscriptActions }) {
  return (
    <>
      <DeleteTranscriptsDialog request={actions.deleteRequest} onClose={actions.closeDelete} />
      <MoveTranscriptDialog request={actions.moveRequest} onClose={actions.closeMove} />
    </>
  )
}
