'use client'

import { useId, useRef, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { CharacterCount } from '@/components/ui/character-count'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useDialogFocusRestore } from '@/components/ui/use-dialog-focus-restore'
import { nameLength, nameProblem } from '@/core/names'

type NameDialogProps = {
  /** Leave out when it is mounted only while open. */
  open?: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  /** The field's accessible name. */
  label: string
  initialName?: string
  maxLength: number
  /** How `check` counts the name against `maxLength`, for the counter; characters unless given. */
  lengthOf?: (name: string) => number
  /** What is wrong with the name, already trimmed, or null. Checked before saving. */
  check?: (name: string) => string | null
  /** What to say when saving fails. */
  errorText: (error: unknown) => string
  /** The submit button's text for the name as typed, e.g. Create or Create another. */
  submitLabel: (name: string) => string
  pendingLabel: string
  /** Rejects to show an error in the dialog; resolves to close it. */
  onSubmit: (name: string) => Promise<void>
  /**
   * What to focus on closing if nothing had the focus: Safari gives a button none
   * when it is clicked. A constant.
   */
  returnFocus?: () => HTMLElement | null
  /** Shown under the field for the name as typed, e.g. existing namesakes. */
  children?: (name: string) => ReactNode
}

/**
 * One name field: creating or renaming a project, person, organisation or tag.
 * Names are trimmed and, unless `check` says otherwise, 1 to `maxLength`
 * characters; a name left unchanged closes without writing.
 */
export function NameDialog({
  open = true,
  onOpenChange,
  title,
  description,
  label,
  initialName = '',
  maxLength,
  lengthOf = nameLength,
  check = (name) => nameProblem(name, maxLength),
  errorText,
  submitLabel,
  pendingLabel,
  onSubmit,
  returnFocus,
  children,
}: NameDialogProps) {
  const [name, setName] = useState(initialName)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const counterId = useId()
  const field = useRef<HTMLInputElement>(null)
  const { captureFocus, restoreFocus } = useDialogFocusRestore(returnFocus)

  // Every opening starts from `initialName` as it is by then, also where the dialog stays mounted.
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setName(initialName)
      setError(null)
    }
  }
  const close = () => onOpenChange(false)

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) onOpenChange(true)
    else if (!pending) close()
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    const trimmed = name.trim()
    const problem = check(trimmed)
    if (problem) {
      setError(problem)
      return
    }
    if (trimmed === initialName) {
      close()
      return
    }
    setPending(true)
    setError(null)
    try {
      await onSubmit(trimmed)
      close()
    } catch (caught) {
      setError(errorText(caught))
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        className="overflow-hidden p-0"
        // Not autoFocus on the field: that takes the focus before there is a
        // chance to note what had it, and to give it back on closing.
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          captureFocus()
          field.current?.focus()
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          restoreFocus()
        }}
      >
        <form onSubmit={handleSubmit}>
          <div className="space-y-4 px-6 pb-5 pt-6">
            <div>
              <DialogTitle>{title}</DialogTitle>
              <DialogDescription className="mt-1">{description}</DialogDescription>
            </div>
            <Input
              ref={field}
              aria-label={label}
              value={name}
              aria-describedby={counterId}
              aria-invalid={error ? true : undefined}
              disabled={pending}
              onChange={(event) => {
                setName(event.target.value)
                setError(null)
              }}
            />
            <div className="-mt-2 flex items-start justify-between gap-3">
              {error ? <p role="alert" className="text-sm text-ember-red">{error}</p> : <span />}
              <CharacterCount id={counterId} length={lengthOf(name)} max={maxLength} />
            </div>
            {children?.(name)}
          </div>
          <div className="flex justify-end gap-3 border-t border-border bg-subtle px-6 py-4">
            <Button type="button" variant="ghost" disabled={pending} onClick={() => handleOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={pending}>
              {pending ? pendingLabel : submitLabel(name)}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
