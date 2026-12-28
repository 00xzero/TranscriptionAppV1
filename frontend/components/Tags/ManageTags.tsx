'use client'

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'
import { Pencil, Trash2 } from 'lucide-react'
import { ColourPicker } from '@/components/ColourPicker'
import { countLabel } from '@/components/Projects/format'
import { messageOf, RenameField } from '@/components/RenameField'
import { Dialog, DialogCloseButton, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { IconButton } from '@/components/ui/icon-button'
import { TryAgainLink } from '@/components/ui/try-again'
import type { Tag } from '@/contracts/db'
import { TEXT_LIMITS } from '@/contracts/limits'
import { useButtonFocus } from '@/lib/hooks/useButtonFocus'
import { useTranscriptsData } from '@/lib/projects/ProjectsProvider'
import { useTagActions } from '@/lib/tags/actions'
import { useTags } from '@/lib/tags/TagsProvider'
import { TagConfirmDialog, type TagConfirm } from './TagConfirmDialog'

/** Says where focus goes when the dialog closes: what had it may be gone by then. */
type ReturnFocus = () => HTMLElement | null

const ManageTagsContext = createContext<((returnFocus: ReturnFocus) => void) | null>(null)

/** Opens the Manage tags dialog. The same function for good; null outside the app shell. */
export const useManageTags = () => useContext(ManageTagsContext)

/** The one Manage tags dialog. It outlives the row or the filter it was opened from, which its changes can remove. */
export function ManageTagsProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const returnFocus = useRef<ReturnFocus>(() => null)
  const manage = useCallback((given: ReturnFocus) => {
    returnFocus.current = given
    setOpen(true)
  }, [])

  return (
    <ManageTagsContext.Provider value={manage}>
      {children}
      <ManageTagsDialog
        open={open}
        onClose={() => setOpen(false)}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          returnFocus.current()?.focus()
        }}
      />
    </ManageTagsContext.Provider>
  )
}

/** Every tag, with its colour, how many transcripts carry it, Rename and Delete. */
function ManageTagsDialog({ open, onClose, onCloseAutoFocus }: {
  open: boolean
  onClose: () => void
  onCloseAutoFocus: (event: Event) => void
}) {
  const store = useTags()
  const actions = useTagActions()
  const { transcripts } = useTranscriptsData()
  const listed = useMemo(() => new Set(transcripts.map((transcript) => transcript.id)), [transcripts])
  const countOf = (tagId: string) => store.countFor(tagId, listed)
  /** The tag whose name or colour is being changed, one at a time. */
  const [editing, setEditing] = useState<{ id: string; what: 'name' | 'colour' } | null>(null)
  const [confirm, setConfirm] = useState<TagConfirm>(null)

  const { content, focusOn, focusAfterRender } = useButtonFocus()
  const stopEditing = () => {
    if (editing) focusAfterRender(`${editing.what}-${editing.id}`)
    setEditing(null)
  }
  /** Where focus goes once the question has gone: where it was asked from, or the tag it became. */
  const askedFrom = useRef<string[]>([])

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
            <DialogTitle>Manage tags</DialogTitle>
            <DialogDescription className="mt-1">Changes show on every transcript with that tag.</DialogDescription>
          </div>
          <DialogCloseButton className="-mr-2 -mt-1" />
        </div>
        <div className="min-h-0 overflow-y-auto px-5 pb-5 md:px-6 md:pb-6">
          {store.tags.length > 0 ? (
            <ul className="divide-y divide-border rounded-sm border border-border">
              {store.tags.map((tag) => {
                const what = editing?.id === tag.id ? editing.what : null
                return (
                  <li key={tag.id}>
                    {what === 'name' ? (
                      <RenameField
                        entry={tag}
                        maxLength={TEXT_LIMITS.tagName}
                        others={store.tags.filter((other) => other.id !== tag.id)}
                        onRename={actions.rename}
                        onMerge={(into) => {
                          setEditing(null)
                          askedFrom.current = [`name-${tag.id}`, `name-${into.id}`]
                          setConfirm({ kind: 'merge', from: tag, into })
                        }}
                        onDone={stopEditing}
                      />
                    ) : (
                      <div className="flex h-12 items-center gap-1 pl-1.5 pr-2">
                        <IconButton
                          label="Change colour"
                          ariaLabel={`Change colour of ${tag.name}`}
                          aria-expanded={what === 'colour'}
                          data-button={`colour-${tag.id}`}
                          icon={<span className="h-3 w-3 rounded-full" style={{ backgroundColor: tag.color }} />}
                          onClick={() => setEditing(what === 'colour' ? null : { id: tag.id, what: 'colour' })}
                        />
                        <span title={tag.name} className="min-w-0 flex-1 truncate text-sm">{tag.name}</span>
                        <span className="shrink-0 px-2 text-xs tabular-nums text-muted">
                          {countLabel(countOf(tag.id), 'transcript', 'transcripts')}
                        </span>
                        <IconButton
                          label="Rename"
                          ariaLabel={`Rename ${tag.name}`}
                          data-button={`name-${tag.id}`}
                          icon={<Pencil className="h-4 w-4" aria-hidden="true" />}
                          onClick={() => setEditing({ id: tag.id, what: 'name' })}
                        />
                        <IconButton
                          label="Delete"
                          ariaLabel={`Delete ${tag.name}`}
                          data-button={`delete-${tag.id}`}
                          icon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
                          onClick={() => {
                            setEditing(null)
                            askedFrom.current = [`delete-${tag.id}`]
                            setConfirm({ kind: 'delete', tag })
                          }}
                        />
                      </div>
                    )}
                    {what === 'colour' && (
                      <div className="max-w-64 px-3 pb-3 pt-1">
                        <ColourPicker current={tag.color} onChoose={(color) => actions.recolour(tag, color)} describeError={messageOf} />
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          ) : (
            <p role="status" className="py-4 text-center text-sm text-muted">
              {store.error ? <>Couldn’t load your tags. <TryAgainLink onRetry={store.reload} /></>
                : store.loaded ? 'No tags yet. Add them from a transcript’s menu.' : 'Loading tags…'}
            </p>
          )}
        </div>
        <TagConfirmDialog
          confirm={confirm}
          countOf={countOf}
          onClose={() => setConfirm(null)}
          onDelete={actions.delete}
          onMerge={actions.merge}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            focusOn(askedFrom.current)
          }}
        />
      </DialogContent>
    </Dialog>
  )
}
