'use client'

import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode,
} from 'react'
import { Pencil, Trash2 } from 'lucide-react'
import { ColourPicker } from '@/components/ColourPicker'
import { countLabel } from '@/components/Projects/format'
import { Button } from '@/components/ui/button'
import { Dialog, DialogCloseButton, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { IconButton } from '@/components/ui/icon-button'
import { Input } from '@/components/ui/input'
import { TryAgainLink } from '@/components/ui/try-again'
import { toast } from '@/components/ui/toaster'
import type { Tag } from '@/contracts/db'
import { TEXT_LIMITS } from '@/contracts/limits'
import { exactByName, nameProblem } from '@/core/names'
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

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : 'Something went wrong. Please try again.'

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

  const content = useRef<HTMLDivElement>(null)
  /** Focuses the first of these buttons still there, else the dialog. */
  const focusOn = (names: readonly string[]) => {
    const buttons = names.map((name) => content.current?.querySelector<HTMLElement>(`[data-button="${name}"]`))
    ;(buttons.find(Boolean) ?? content.current)?.focus()
  }
  /** The button that opened what was being changed, which is back on the page only after the next render. */
  const editedFrom = useRef<string | null>(null)
  useEffect(() => {
    if (editing || !editedFrom.current) return
    focusOn([editedFrom.current])
    editedFrom.current = null
  }, [editing])
  const stopEditing = () => {
    if (editing) editedFrom.current = `${editing.what}-${editing.id}`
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
                      <RenameTag
                        tag={tag}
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

/** A tag's name as a field. One that another tag has offers to merge the two. */
function RenameTag({ tag, others, onRename, onMerge, onDone }: {
  tag: Tag
  others: readonly Tag[]
  /** Rejects with a message to show. */
  onRename: (tag: Tag, name: string) => Promise<void>
  onMerge: (into: Tag) => void
  onDone: () => void
}) {
  // As it was when Rename was pressed: the new name shows everywhere before it is confirmed,
  // and a name given in another tab since must not be written over.
  const [original] = useState(tag)
  const [draft, setDraft] = useState(tag.name)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const name = draft.trim()
  const clash = exactByName(others, name)
  /** False once another tag is being changed, or the dialog has closed: this one's answer is then not about what shows. */
  const here = useRef(true)
  useEffect(() => {
    here.current = true
    return () => { here.current = false }
  }, [])

  // A phone lays its keyboard over the page: the dialog ends above it, with this field in view.
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => {
    const view = window.visualViewport
    const dialog = form.current?.closest<HTMLElement>('[role="dialog"]')
    if (!view || !dialog) return
    const fit = () => {
      const covered = Math.round(window.innerHeight - view.height * view.scale)
      // An iPhone floats a bar above its keyboard, and only sometimes counts it as covering the page.
      dialog.style.setProperty('--keyboard', `${covered > 100 ? covered + 56 : 0}px`)
      form.current?.scrollIntoView({ block: 'nearest' })
    }
    view.addEventListener('resize', fit)
    return () => {
      view.removeEventListener('resize', fit)
      dialog.style.removeProperty('--keyboard')
    }
  }, [])

  // What it says under the field is in view too.
  useEffect(() => { form.current?.scrollIntoView?.({ block: 'nearest' }) }, [error, clash])

  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (pending) return
    const problem = nameProblem(name, TEXT_LIMITS.tagName)
    if (problem) return setError(problem)
    if (name === original.name) return onDone()
    if (clash) return onMerge(clash)
    setPending(true)
    setError(null)
    try {
      await onRename(original, name)
      if (here.current) onDone()
    } catch (caught) {
      if (here.current) setError(messageOf(caught))
      else toast({ title: messageOf(caught), variant: 'error' })
    } finally {
      setPending(false)
    }
  }

  return (
    <form ref={form} onSubmit={save} className="px-3 py-2">
      <div className="flex items-center gap-2">
        <Input
          autoFocus
          aria-label={`New name for ${original.name}`}
          value={draft}
          readOnly={pending}
          aria-invalid={error ? true : undefined}
          onFocus={(event) => event.target.select()}
          onChange={(event) => {
            setDraft(event.target.value)
            setError(null)
          }}
          // Safari on a phone zooms the whole page into a field with text under 16px.
          className="h-8 min-w-0 flex-1 py-0 pointer-coarse:text-base"
        />
        <Button size="sm" variant="ghost" className="px-2" disabled={pending} onClick={onDone} type="button">Cancel</Button>
        <Button size="sm" variant="primary" disabled={pending} type="submit">
          {pending ? 'Saving…' : clash ? 'Merge…' : 'Save'}
        </Button>
      </div>
      {error ? <p role="alert" className="pt-1.5 text-xs text-ember-red">{error}</p>
        : clash && <p role="status" className="pt-1.5 text-xs text-muted">“{clash.name}” already exists. Saving offers to merge them.</p>}
    </form>
  )
}
