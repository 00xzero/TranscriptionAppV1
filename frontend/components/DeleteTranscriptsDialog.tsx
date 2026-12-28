'use client'

import { useState } from 'react'
import { CircleAlert } from 'lucide-react'
import { TitleList } from '@/components/TitleList'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { useDialogFocusRestore } from '@/components/ui/use-dialog-focus-restore'
import { useAuth } from '@/lib/auth/AuthProvider'
import { useTranscriptsData, useTranscriptStarts } from '@/lib/projects/ProjectsProvider'
import { deleteQueue } from '@/lib/transcripts/deleteQueue'
import { focusableInList } from '@/lib/transcripts/focusableInList'
import type { DeleteRequest } from '@/lib/transcripts/useTranscriptActions'

/**
 * Asks before deleting one transcript or many, then leaves it to the queue.
 * What it deletes is settled as it opens, and all of it is named.
 */
export function DeleteTranscriptsDialog({ request, onClose }: {
  /** Null while it is closed. */
  request: DeleteRequest | null
  onClose: () => void
}) {
  // The last one stays while the dialog fades out.
  const [opened, setOpened] = useState(request)
  if (request && request !== opened) setOpened(request)
  const { captureFocus, restoreFocus } = useDialogFocusRestore(focusableInList)

  return (
    <AlertDialog open={request !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent
        className="top-[8dvh] flex max-h-[84dvh] flex-col overflow-hidden p-0"
        onOpenAutoFocus={captureFocus}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          restoreFocus({ preventScroll: true })
        }}
      >
        {opened && <Question request={opened} />}
      </AlertDialogContent>
    </AlertDialog>
  )
}

function Question({ request: { transcripts, notShown, onConfirmed } }: { request: DeleteRequest }) {
  const { userId } = useAuth()
  const { transcripts: rows } = useTranscriptsData()
  const { starting } = useTranscriptStarts()
  const many = transcripts.length > 1
  const outOfView = !many && notShown?.has(transcripts[0].id)
  const asked = new Set(transcripts.map(({ id }) => id))
  const unfinished = new Map<string, string>()
  for (const { id, status } of rows) {
    if (!asked.has(id)) continue
    if (status === 'processing' || starting.has(id)) unfinished.set(id, 'Transcribing')
    else if (status === 'queued') unfinished.set(id, 'Queued')
  }

  return (
    <>
      <div className="min-h-0 overflow-y-auto px-6 pb-5 pt-6">
        <AlertDialogTitle className="[overflow-wrap:anywhere]">
          {many ? `Delete ${transcripts.length} transcripts?` : `Delete “${transcripts[0].title}”?`}
        </AlertDialogTitle>
        <AlertDialogDescription className="mt-1">
          {outOfView && 'It isn’t shown in the list at the moment. '}
          {many ? 'Their' : 'Its'} audio goes too. This can’t be undone.
        </AlertDialogDescription>
        {many && (
          <TitleList
            label="Transcripts to delete"
            transcripts={transcripts}
            noteOf={(id) => [unfinished.get(id), notShown?.has(id) && 'Not shown'].filter(Boolean).join(' · ')}
            className="mt-4 max-h-[min(300px,38vh)]"
          />
        )}
        {unfinished.size > 0 && (
          <p className="mt-3 flex items-center gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-[13px] text-ember-red dark:border-red-800 dark:bg-red-900/20 dark:text-red-300">
            <CircleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
            {many ? `${unfinished.size} ${unfinished.size === 1 ? 'is' : 'are'}` : 'It is'} still being transcribed, and won’t be finished.
          </p>
        )}
      </div>
      <div className="flex shrink-0 items-center justify-end gap-3 border-t border-border bg-subtle px-6 py-4">
        <AlertDialogCancel>Cancel</AlertDialogCancel>
        <AlertDialogAction
          onClick={() => {
            if (!userId) return
            deleteQueue.add(transcripts, userId)
            onConfirmed?.()
          }}
        >
          Delete
        </AlertDialogAction>
      </div>
    </>
  )
}
