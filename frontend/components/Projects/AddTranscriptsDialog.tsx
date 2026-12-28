'use client'

import { memo, useCallback, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useDialogFocusRestore } from '@/components/ui/use-dialog-focus-restore'
import { pathLabel } from '@/core/projects/tree'
import { mapMoveError } from '@/lib/supabase/project-errors'
import { isRealtimeScopeAbortError } from '@/lib/supabase/realtime'
import { useProjectsData, useTranscriptsData } from '@/lib/projects/ProjectsProvider'
import { useDates } from '@/lib/settings/DateFormats'
import { useDeletes } from '@/lib/transcripts/deleteQueue'

const dateFormat = new Intl.DateTimeFormat()

/** The button that opens this: in the empty state while the project is empty, then in the header. Safari doesn't focus a button that is clicked, and the first one goes as transcripts come. */
export const ADD_TRANSCRIPTS_ID = 'add-transcripts'
const addButton = () => document.getElementById(ADD_TRANSCRIPTS_ID)

/** Memoised, with a stable `onToggle`, so ticking one box draws one row. */
const CandidateRow = memo(function CandidateRow({ id, title, detail, checked, disabled, onToggle }: {
  id: string
  title: string
  detail: string
  checked: boolean
  disabled: boolean
  onToggle: (id: string, checked: boolean) => void
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3 px-3 py-3 hover:bg-subtle">
      <input
        type="checkbox"
        className="mt-1 accent-trust-blue"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onToggle(id, event.target.checked)}
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-foreground">{title}</span>
        <span className="block text-xs text-muted">{detail}</span>
      </span>
    </label>
  )
})

export function AddTranscriptsDialog({
  projectId,
  onClose,
}: {
  projectId: string
  onClose: () => void
}) {
  const { tree } = useProjectsData()
  const dates = useDates()
  const { transcripts, moveTranscripts } = useTranscriptsData()
  const { deleting } = useDeletes()
  const { captureFocus, restoreFocus } = useDialogFocusRestore(addButton)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Row labels are built once per data change, not on every keystroke or checkbox toggle.
  const rows = useMemo(() => {
    const locations = new Map<string, string>()
    return transcripts
      .filter((transcript) =>
        transcript.project_id !== projectId &&
        !deleting.has(transcript.id) &&
        !(transcript.project_id && tree.byId.get(transcript.project_id)?.deleting_at)
      )
      .map((transcript) => {
        let location = ''
        if (transcript.project_id) {
          location = locations.get(transcript.project_id) ?? pathLabel(tree, transcript.project_id)
          locations.set(transcript.project_id, location)
        }
        const date = dates.day(transcript.created_at, (day) => dateFormat.format(day))
        return {
          id: transcript.id,
          title: transcript.title || 'Untitled',
          detail: location ? `${date} · ${location}` : date,
        }
      })
  }, [projectId, transcripts, deleting, tree, dates])

  const normalizedQuery = query.trim().toLowerCase()
  const candidates = normalizedQuery
    ? rows.filter((row) => row.title.toLowerCase().includes(normalizedQuery))
    : rows

  const toggle = useCallback((id: string, checked: boolean) => {
    setSelected((current) => {
      const next = new Set(current)
      if (checked) next.add(id)
      else next.delete(id)
      return next
    })
  }, [])

  const handleAdd = async () => {
    setPending(true)
    setError(null)
    try {
      await moveTranscripts([...selected], projectId)
      onClose()
    } catch (caught) {
      if (isRealtimeScopeAbortError(caught)) {
        onClose()
        return
      }
      setError(mapMoveError(caught))
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent
        className="overflow-hidden p-0"
        onOpenAutoFocus={captureFocus}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          restoreFocus({ preventScroll: true })
        }}
      >
        <div className="space-y-4 px-6 pb-5 pt-6">
          <div>
            <DialogTitle>Add Transcripts</DialogTitle>
            <DialogDescription className="mt-1">Select transcripts to move into this project.</DialogDescription>
          </div>
          <Input aria-label="Search transcripts" placeholder="Search transcripts…" value={query} onChange={(event) => setQuery(event.target.value)} />
          <div className="max-h-72 divide-y divide-border overflow-y-auto rounded-sm border border-border bg-field/30">
            {candidates.map((row) => (
              <CandidateRow
                key={row.id}
                {...row}
                checked={selected.has(row.id)}
                disabled={pending}
                onToggle={toggle}
              />
            ))}
            {candidates.length === 0 && <p className="px-3 py-6 text-center text-sm text-muted">No transcripts available.</p>}
          </div>
          {error && <p role="alert" className="text-sm text-ember-red">{error}</p>}
        </div>
        <div className="flex justify-end gap-3 border-t border-border bg-subtle px-6 py-4">
          <Button type="button" variant="ghost" disabled={pending} onClick={onClose}>Cancel</Button>
          <Button type="button" variant="primary" disabled={pending || selected.size === 0} onClick={() => void handleAdd()}>
            {pending ? 'Adding…' : 'Add'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
