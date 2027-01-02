'use client'

import { useId, useState } from 'react'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Input } from '@/components/ui/input'
import { EmailSchema } from '@/contracts/auth'
import { useProjectsData, useTranscriptsData } from '@/lib/projects/ProjectsProvider'

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`

/** How much there is to lose. No numbers while a list hasn't loaded: a wrong one would be worse. */
function useContents(): string {
  const { transcripts, transcriptsLoading, transcriptError } = useTranscriptsData()
  const { projects, projectsLoading, projectError } = useProjectsData()
  if (transcriptsLoading || projectsLoading || transcriptError || projectError) return 'all your transcripts and projects'
  return `${count(transcripts.length, 'transcript')} and ${count(projects.length, 'project')}`
}

interface DeleteAccountDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  email: string
  /** Rejects with a sentence to show. */
  onDelete: () => Promise<void>
}

/** The last word before an account goes: its own email, typed. */
export function DeleteAccountDialog({ open, onOpenChange, email, onDelete }: DeleteAccountDialogProps) {
  const contents = useContents()
  const field = useId()
  const [typed, setTyped] = useState('')
  const matches = EmailSchema.safeParse(typed).data === email.trim().toLowerCase()
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setTyped('')
        onOpenChange(next)
      }}
      heading="Delete your account?"
      description={`This permanently deletes ${contents}, with their audio, and your people and tags. You'll be signed out on every device, and a recording still running on one can't be saved. This can't be undone.`}
      confirmLabel="Delete account"
      pendingLabel="Deleting…"
      confirmDisabled={!matches}
      onConfirm={onDelete}
    >
      <p className="mt-3 text-sm leading-relaxed text-foreground/80">Want to keep anything? Export it from All Transcripts first.</p>
      <label htmlFor={field} className="mt-4 mb-1.5 block text-sm text-foreground wrap-anywhere">
        Type <span className="font-semibold">{email}</span> to confirm
      </label>
      <Input
        id={field}
        type="email"
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
      />
    </ConfirmDialog>
  )
}
