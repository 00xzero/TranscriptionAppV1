'use client'

import { useEffect, useState } from 'react'
import type { Project } from '@/contracts/db'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { countLabel } from '@/components/Projects/format'
import { branchIds, descendantCount } from '@/core/projects/tree'
import { deleteProjectRequest, DeleteProjectRequestError } from '@/lib/projects/delete-client'
import { useProjectsData, useTranscriptsData } from '@/lib/projects/ProjectsProvider'
import { fetchProjectBranchTranscriptCount } from '@/lib/supabase/queries'
import { ACCOUNT_CHANGED_MESSAGE, isAccountChangedError } from '@/lib/auth/account-boundary'

function deleteErrorMessage(error: unknown): string {
  if (isAccountChangedError(error)) return ACCOUNT_CHANGED_MESSAGE
  if (!(error instanceof DeleteProjectRequestError)) {
    return 'The project could not be deleted. Try again.'
  }
  const remaining = error.remainingTranscripts
  return remaining
    ? `${error.message} ${countLabel(remaining, 'transcript remains', 'transcripts remain')}.`
    : error.message
}

export function DeleteProjectDialog({
  project,
  onClose,
}: {
  project: Project
  onClose: () => void
}) {
  const { tree, mutateProjects } = useProjectsData()
  const { mutateTranscripts } = useTranscriptsData()
  const [transcriptCount, setTranscriptCount] = useState<number | null>(null)
  const [countError, setCountError] = useState<string | null>(null)
  const [attempts, setAttempts] = useState(0)

  // Read again after each failed attempt, which may have deleted some. If that
  // read fails the last count stays, so that Retry is never blocked by it.
  useEffect(() => {
    let active = true
    void fetchProjectBranchTranscriptCount(project.id).then(
      (count) => active && setTranscriptCount(count),
      () => active && attempts === 0
        && setCountError('The transcript count could not be loaded. Close this dialog and try again.')
    )
    return () => { active = false }
  }, [project.id, attempts])

  const completeLocally = () => {
    const deletedIds = new Set(branchIds(tree, project.id))
    mutateProjects((current) => current.filter((item) => !deletedIds.has(item.id)))
    mutateTranscripts((current) => current.filter((item) => !item.project_id || !deletedIds.has(item.project_id)))
  }

  const handleConfirm = async () => {
    try {
      await deleteProjectRequest(project.id, project.user_id)
      completeLocally()
    } catch (error) {
      if (error instanceof DeleteProjectRequestError && error.gone) {
        completeLocally()
        return
      }
      setAttempts((current) => current + 1)
      throw new Error(deleteErrorMessage(error))
    }
  }

  const nestedCount = descendantCount(tree, project.id)
  const description = countError ?? (transcriptCount === null
    ? 'Loading the number of transcripts in this project…'
    : `This will permanently delete ${countLabel(nestedCount, 'nested project', 'nested projects')} and ${countLabel(transcriptCount, 'transcript', 'transcripts')}, including their media. This cannot be undone.`)

  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onClose()}
      heading={`Delete “${project.name}”?`}
      description={description}
      descriptionLive
      onConfirm={handleConfirm}
      confirmLabel={attempts > 0 ? 'Retry Delete' : 'Delete Project'}
      pendingLabel="Deleting…"
      confirmDisabled={transcriptCount === null || Boolean(countError)}
    />
  )
}
