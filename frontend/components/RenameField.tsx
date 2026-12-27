'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/toaster'
import { exactByName, nameProblem } from '@/core/names'
import { useAboveKeyboard } from '@/lib/hooks/useAboveKeyboard'

export const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : 'Something went wrong. Please try again.'

/**
 * A name changed where it stands, in a row of a dialog that manages many: tags,
 * organisations. Keeps itself in view above a phone's keyboard; the dialog's
 * height must leave room for `--keyboard`.
 */
export function RenameField<T extends { id: string; name: string }>({ entry, maxLength, onRename, others = [], onMerge, onDone }: {
  entry: T
  maxLength: number
  /** Rejects with a message to show. */
  onRename: (entry: T, name: string) => Promise<void>
  /** Given with `onMerge`: a name one of these has offers to merge the two. */
  others?: readonly T[]
  onMerge?: (into: T) => void
  onDone: () => void
}) {
  // As it was when Rename was pressed: the new name shows everywhere before it is confirmed,
  // and a name given in another tab since must not be written over.
  const [original] = useState(entry)
  const [draft, setDraft] = useState(entry.name)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const name = draft.trim()
  const clash = onMerge && exactByName(others, name)
  /** False once another name is being changed, or the dialog has closed: this one's answer is then not about what shows. */
  const here = useRef(true)
  useEffect(() => {
    here.current = true
    return () => { here.current = false }
  }, [])

  const form = useRef<HTMLFormElement>(null)
  useAboveKeyboard(form)
  // What it says under the field is in view too.
  useEffect(() => { form.current?.scrollIntoView?.({ block: 'nearest' }) }, [error, clash])

  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (pending) return
    const problem = nameProblem(name, maxLength)
    if (problem) return setError(problem)
    if (name === original.name) return onDone()
    if (clash) return onMerge?.(clash)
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
