'use client'

import { useState } from 'react'
import { Pencil, Trash2 } from 'lucide-react'
import { countLabel } from '@/components/Projects/format'
import { RenameField } from '@/components/RenameField'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogCloseButton, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { IconButton } from '@/components/ui/icon-button'
import { toast } from '@/components/ui/toaster'
import type { DirectoryOrganisation } from '@/contracts/db'
import { TEXT_LIMITS } from '@/contracts/limits'
import { isConflict, isGone } from '@/core/db-errors'
import { removeDirectoryOrganisation, updateDirectoryOrganisation } from '@/core/people/directory'
import { useButtonFocus } from '@/lib/hooks/useButtonFocus'
import { mapPeopleWriteError } from '@/lib/people/errors'
import { usePeopleDirectoryContext } from '@/lib/people/PeopleDirectoryContext'
import { refreshAfterConflict } from '@/lib/people/refreshAfterConflict'
import { deleteOrganisation, renameOrganisation } from '@/lib/supabase/queries'

/** Every organisation, with how many people are in it, Rename and Delete. */
export function ManageOrganisations({ open, onClose, onCloseAutoFocus }: {
  open: boolean
  onClose: () => void
  onCloseAutoFocus: (event: Event) => void
}) {
  const { directory } = usePeopleDirectoryContext()
  const organisations = directory.data?.organisations ?? []
  const [editing, setEditing] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<DirectoryOrganisation | null>(null)
  // Keeps the question's text while it fades out.
  const [asked, setAsked] = useState(deleting)
  const { content, focusOn, focusAfterRender } = useButtonFocus()
  const stopEditing = () => {
    if (editing) focusAfterRender(`name-${editing}`)
    setEditing(null)
  }

  /** Runs a write. Refused because another tab changed or deleted the organisation, it reads again and says so instead. */
  async function guarded(write: () => Promise<void>) {
    try {
      await write()
    } catch (error) {
      if (!isConflict(error) && !isGone(error)) throw new Error(mapPeopleWriteError(error, 'organisation'))
      await refreshAfterConflict(directory.reload, isGone(error) ? 'That organisation no longer exists.' : undefined)
      return
    }
    void directory.reload()
  }

  return (
    <Dialog open={open} onOpenChange={(next) => {
      if (next) return
      setEditing(null)
      onClose()
    }}>
      <DialogContent
        ref={content}
        focusSelfOnOpen
        className="top-[12dvh] flex max-h-[min(76dvh,calc(88dvh-var(--keyboard,0px)-8px))] flex-col p-0"
        onCloseAutoFocus={onCloseAutoFocus}
        onEscapeKeyDown={(event) => {
          if (!editing) return
          event.preventDefault()
          stopEditing()
        }}
      >
        <div className="flex items-start justify-between gap-3 px-5 pb-4 pt-5 md:px-6 md:pt-6">
          <div>
            <DialogTitle>Manage organisations</DialogTitle>
            <DialogDescription className="mt-1">Changes show on everyone in that organisation.</DialogDescription>
          </div>
          <DialogCloseButton className="-mr-2 -mt-1" />
        </div>
        <div className="min-h-0 overflow-y-auto px-5 pb-5 md:px-6 md:pb-6">
          {organisations.length > 0 ? (
            <ul className="divide-y divide-border rounded-sm border border-border">
              {organisations.map((organisation) => (
                <li key={organisation.id}>
                  {editing === organisation.id ? (
                    <RenameField
                      entry={organisation}
                      maxLength={TEXT_LIMITS.organisationName}
                      onRename={({ id, name: expected }, name) => guarded(async () => {
                        const saved = await renameOrganisation(id, expected, name)
                        directory.update((data) => updateDirectoryOrganisation(data, saved))
                      })}
                      onDone={stopEditing}
                    />
                  ) : (
                    <div className="flex h-12 items-center gap-1 pl-3.5 pr-2">
                      <span title={organisation.name} className="min-w-0 flex-1 truncate text-sm">{organisation.name}</span>
                      <span className="shrink-0 px-2 text-xs tabular-nums text-muted">
                        {countLabel(organisation.person_count, 'person', 'people')}
                      </span>
                      <IconButton
                        label="Rename"
                        ariaLabel={`Rename ${organisation.name}`}
                        data-button={`name-${organisation.id}`}
                        icon={<Pencil className="h-4 w-4" aria-hidden="true" />}
                        onClick={() => setEditing(organisation.id)}
                      />
                      <IconButton
                        label="Delete"
                        ariaLabel={`Delete ${organisation.name}`}
                        data-button={`delete-${organisation.id}`}
                        icon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
                        onClick={() => {
                          setEditing(null)
                          setAsked(organisation)
                          setDeleting(organisation)
                        }}
                      />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p role="status" className="py-4 text-center text-sm text-muted">
              No organisations. Give someone one from their own page.
            </p>
          )}
        </div>
        {asked && (
          <ConfirmDialog
            open={deleting !== null}
            onOpenChange={(next) => { if (!next) setDeleting(null) }}
            onCloseAutoFocus={(event) => {
              event.preventDefault()
              focusOn([`delete-${asked.id}`])
            }}
            heading={`Delete ${asked.name}?`}
            description={(asked.person_count > 0
              ? `${countLabel(asked.person_count, 'person', 'people')} will have no organisation. ` : '') + 'No person is deleted.'}
            confirmLabel="Delete organisation"
            pendingLabel="Deleting…"
            onConfirm={() => guarded(async () => {
              await deleteOrganisation(asked.id)
              directory.update((data) => removeDirectoryOrganisation(data, asked.id))
              toast({ title: `Deleted ${asked.name}` })
            })}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
