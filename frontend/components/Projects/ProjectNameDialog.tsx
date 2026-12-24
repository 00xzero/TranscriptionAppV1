'use client'

import type { Project } from '@/contracts/db'
import { TEXT_LIMITS } from '@/contracts/limits'
import { siblingNameTaken } from '@/core/projects/tree'
import { validateProjectName } from '@/core/projects/validate'
import { NameDialog } from '@/components/NameDialog'
import { mapProjectWriteError, PROJECT_MISSING_MESSAGE } from '@/lib/supabase/project-errors'
import { isRealtimeScopeAbortError } from '@/lib/supabase/realtime'
import { useProjectsData } from '@/lib/projects/ProjectsProvider'

type ProjectNameDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  mode: 'create' | 'rename'
  parentId: string | null
  initialName?: string
  projectId?: string
  onSubmit: (name: string) => Promise<Project>
}

/** Creates or renames a project, whose name must be free among its siblings. */
export function ProjectNameDialog({
  open,
  onOpenChange,
  mode,
  parentId,
  initialName,
  projectId,
  onSubmit,
}: ProjectNameDialogProps) {
  const { tree } = useProjectsData()

  const check = (name: string) => {
    const validated = validateProjectName(name)
    if (!validated.valid) return validated.error
    return siblingNameTaken(tree, parentId, validated.name, projectId)
      ? 'A project with that name already exists here.'
      : null
  }

  const submit = async (name: string) => {
    try {
      await onSubmit(name)
    } catch (caught) {
      // The account's lists changed under it: there is nothing left to say here.
      if (!isRealtimeScopeAbortError(caught)) throw caught
    }
  }

  const isRename = mode === 'rename'
  return (
    <NameDialog
      open={open}
      onOpenChange={onOpenChange}
      title={isRename ? 'Rename Project' : 'New Project'}
      description={isRename ? 'Choose a new name for this project.' : 'Create a project in the selected location.'}
      label="Project name"
      initialName={initialName}
      maxLength={TEXT_LIMITS.projectName}
      lengthOf={(name) => name.trim().length}
      check={check}
      errorText={(error) => mapProjectWriteError(error, PROJECT_MISSING_MESSAGE)}
      submitLabel={() => (isRename ? 'Rename' : 'Create')}
      pendingLabel={isRename ? 'Renaming…' : 'Creating…'}
      onSubmit={submit}
    />
  )
}
