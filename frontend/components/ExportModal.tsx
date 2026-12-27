"use client"

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { countLabel } from '@/components/Projects/format'
import { listTickBox } from '@/components/TranscriptTable/SelectionBar'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { useDialogFocusRestore } from '@/components/ui/use-dialog-focus-restore'
import type { Transcript } from '@/contracts/db'
import { downloadFile } from '@/lib/downloadFile'
import { fetchExports, packExports, SignedOutError, type ExportFormat, type SkipReason } from '@/lib/exports/files'
import type { TranscriptActionTarget } from '@/lib/transcripts/actions'
import type { ExportRequest } from '@/lib/transcripts/useTranscriptActions'
import { cn } from '@/lib/utils'

const FORMATS: { value: ExportFormat; label: string; description: string }[] = [
  { value: 'docx', label: 'Word (.docx)', description: 'Microsoft Word document' },
  { value: 'vtt', label: 'VTT', description: 'WebVTT captions file' },
  { value: 'txt', label: 'TXT', description: 'Plain text file' },
  { value: 'md', label: 'Markdown (.md)', description: 'Markdown formatted text' },
]
const NOT_READY: Record<Exclude<Transcript['status'], 'completed'>, string> = {
  created: 'Not started', queued: 'Queued', processing: 'Transcribing', error: 'Failed',
}
const SKIPPED: Record<SkipReason, string> = { unfinished: 'Not finished', gone: 'No longer exists' }
/** Long enough to read that it worked. */
const CLOSE_AFTER_MS = 1500

/**
 * Exports one transcript or many in one format: a file, or a ZIP of them. What
 * it exports is settled as it opens. Closing it stops an export under way.
 */
export default function ExportModal({ request, onClose }: {
  /** Null while it is closed. */
  request: ExportRequest | null
  onClose: () => void
}) {
  // The last one stays while the dialog fades out, and each has a form of its own.
  const [opened, setOpened] = useState({ request, count: 0 })
  if (request && request !== opened.request) setOpened({ request, count: opened.count + 1 })
  const { captureFocus, restoreFocus } = useDialogFocusRestore(listTickBox)
  /** Stops the export under way. Here, not in the form, which stays a moment longer than the dialog is open. */
  const runningRef = useRef<AbortController | null>(null)
  useEffect(() => () => runningRef.current?.abort(), [])
  const close = useCallback(() => {
    runningRef.current?.abort()
    onClose()
  }, [onClose])

  return (
    <Dialog open={request !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent
        className="top-[8dvh] flex max-h-[84dvh] w-[480px] flex-col overflow-hidden p-0 md:top-[14dvh] md:max-h-[78dvh]"
        onOpenAutoFocus={captureFocus}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          restoreFocus({ preventScroll: true })
        }}
      >
        {opened.request && <ExportForm key={opened.count} request={opened.request} open={request !== null} runningRef={runningRef} onClose={close} />}
      </DialogContent>
    </Dialog>
  )
}

type Phase = 'choosing' | 'running' | 'finished'

function ExportForm({ request, open, runningRef, onClose }: {
  request: ExportRequest
  /** False while the dialog fades out, when a press must start nothing. */
  open: boolean
  runningRef: RefObject<AbortController | null>
  onClose: () => void
}) {
  const { transcripts, saveEdits, onExported } = request
  const [format, setFormat] = useState<ExportFormat>('docx')
  const [phase, setPhase] = useState<Phase>('choosing')
  /** Those still to export: all that are ready, then the ones that failed. */
  const [left, setLeft] = useState(() => transcripts.filter(({ status }) => status === 'completed'))
  const [skipped, setSkipped] = useState(() => transcripts.flatMap(({ id, title, status }) =>
    status === 'completed' ? [] : [{ id, title, why: NOT_READY[status] }]))
  /** How many files have been downloaded. */
  const [exported, setExported] = useState(0)
  /** Some have been downloaded and others not. What Try again adds is in the same format. */
  const [partial, setPartial] = useState(false)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState<string | null>(null)
  // Not every edit was confirmed saved: the next click exports what is.
  const [editsUnsaved, setEditsUnsaved] = useState(false)
  // Names already downloaded: what Try again brings may land in the same folder.
  const [taken] = useState(() => new Set<string>())

  const [ready] = useState(left)
  const many = transcripts.length > 1
  const busy = phase === 'running'
  const failed = phase === 'finished' ? left : []
  // Everything that could be exported was, and nothing new has to be said.
  const complete = phase === 'finished' && exported === ready.length
  /** Something was tried and not all of it arrived. */
  const tried = partial || (phase === 'finished' && !complete)
  /** What the next download holds, or the one that has just started. */
  const next = complete && !partial ? ready : left
  useEffect(() => {
    if (!complete) return
    const timer = window.setTimeout(onClose, CLOSE_AFTER_MS)
    return () => window.clearTimeout(timer)
  }, [complete, onClose])

  const run = async () => {
    if (!open || busy || left.length === 0) return
    const stop = new AbortController()
    runningRef.current = stop
    const { signal } = stop
    setPhase('running')
    setProgress(0)
    setError(null)
    try {
      if (saveEdits && !editsUnsaved && !(await saveEdits())) {
        signal.throwIfAborted()
        setEditsUnsaved(true)
        setError('Some of your edits may not be saved yet, so the export could miss them. Close this to check them, or export anyway.')
        setPhase('choosing')
        return
      }
      const results = await fetchExports({ transcripts: left, format, signal, onProgress: setProgress })
      signal.throwIfAborted()
      if (results.files.length > 0) {
        const file = await packExports(results.files, format, taken)
        // Closed while it was being put together.
        signal.throwIfAborted()
        downloadFile(file)
      }
      if (results.files.length > 0 && results.files.length < left.length) setPartial(true)
      setExported((count) => count + results.files.length)
      setSkipped((before) => [...before, ...results.skipped.map(({ transcript: { id, title }, reason }) => ({ id, title, why: SKIPPED[reason] }))])
      setLeft(results.failed)
      setPhase('finished')
      onExported?.(new Set(results.failed.map(({ id }) => id)))
    } catch (caught) {
      // Closed: nothing arrives, and nothing is unticked.
      if (signal.aborted) return
      console.error('Export failed:', caught)
      setError(caught instanceof SignedOutError
        ? 'Please sign in to export.'
        : 'Something went wrong while preparing your export. Please try again.')
      setPhase('choosing')
    }
  }

  return (
    <>
      <div className="min-h-0 space-y-4 overflow-y-auto px-6 pb-5 pt-6">
        <div>
          <DialogTitle>
            {!many ? 'Export Transcript'
              : tried ? `${exported} of ${transcripts.length} exported`
              : ready.length < transcripts.length ? `${ready.length} of ${transcripts.length} ready to export`
              : `Export ${transcripts.length} transcripts`}
          </DialogTitle>
          <DialogDescription className="mt-1 [overflow-wrap:anywhere]">
            {next.length > 1 ? `One ZIP with ${next.length} separate files.`
              : next.length === 1 ? `“${next[0].title}”`
              : tried ? 'Nothing is left to export.'
              : many ? 'None of these are ready to export yet.' : 'This isn’t ready to export yet.'}
          </DialogDescription>
        </div>

        {many && left.length > 0 && (failed.length > 0 || partial) && <TitleList label="Not exported" items={left} />}
        {skipped.length > 0 && <TitleList label="Skipped" items={skipped} />}

        {ready.length > 0 && !partial && (
          <RadioGroup
            aria-label="File format"
            value={format}
            onValueChange={(value) => setFormat(value as ExportFormat)}
            disabled={busy || complete}
          >
            {FORMATS.map(({ value, label, description }) => (
              <label
                key={value}
                className={cn(
                  'flex items-center gap-3 rounded-lg border p-3',
                  busy || complete ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
                  format === value ? 'border-trust-blue bg-trust-blue/10 dark:bg-trust-blue/20' : 'border-border hover:bg-subtle'
                )}
              >
                <RadioGroupItem value={value} aria-label={label} className="shrink-0" />
                <span className="text-sm font-medium">
                  {label}
                  <span className="block text-xs font-normal text-muted">{description}</span>
                </span>
              </label>
            ))}
          </RadioGroup>
        )}
      </div>

      {/* How it is going stands by the buttons, where it is seen however long the lists above are. */}
      <div className="shrink-0 border-t border-border bg-subtle px-6 py-4 text-sm">
        {(error || failed.length > 0) && (
          <p role="alert" className="mb-3 text-ember-red">
            {error ?? (
              <>
                {exported > 0 && `${countLabel(exported, 'transcript', 'transcripts')} exported. `}
                {many ? `${failed.length} couldn’t be exported.` : 'This transcript couldn’t be exported.'}
              </>
            )}
          </p>
        )}
        {/* Always here, so that what changes inside it is read out. The count isn't: it changes with every file. */}
        <div role="status" className="mb-3 empty:mb-0">
          {busy && (
            <div className="flex items-center gap-2.5">
              <span aria-hidden="true" className="h-4 w-4 shrink-0 animate-spin rounded-full border-b-2 border-trust-blue motion-reduce:animate-none" />
              <p>
                Preparing your export…
                {left.length > 1 && <span aria-hidden="true" className="tabular-nums"> {progress} of {left.length}</span>}
                <span className="block text-xs text-muted">Closing this cancels it.</span>
              </p>
            </div>
          )}
          {complete && <p className="text-emerald-700 dark:text-emerald-300">Download started.</p>}
          {phase === 'finished' && !complete && failed.length === 0 && (
            <p>{exported > 0 ? `${countLabel(exported, 'transcript', 'transcripts')} exported. The rest were skipped.` : 'Nothing was exported.'}</p>
          )}
        </div>
        <div className="flex justify-end gap-3">
          <Button type="button" variant="ghost" onClick={onClose}>
            {phase === 'finished' || ready.length === 0 ? 'Close' : 'Cancel'}
          </Button>
          {(left.length > 0 || complete) && (
            <Button
              type="button"
              variant="primary"
              // Not `disabled`, which would take the keyboard away from it.
              aria-disabled={busy || complete || undefined}
              className="aria-disabled:cursor-default aria-disabled:opacity-50"
              onClick={() => void run()}
            >
              {busy ? 'Exporting…' : failed.length > 0 || (partial && !complete) ? 'Try again' : editsUnsaved ? 'Export anyway' : 'Export'}
            </Button>
          )}
        </div>
      </div>
    </>
  )
}

function TitleList({ label, items }: { label: string; items: readonly (Pick<TranscriptActionTarget, 'id' | 'title'> & { why?: string })[] }) {
  return (
    <div>
      <p aria-hidden="true" className="mb-1.5 text-xs text-muted">{label}</p>
      <ul
        tabIndex={0}
        aria-label={label}
        className="max-h-44 divide-y divide-border overflow-y-auto rounded-sm border border-border text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-trust-blue/60"
      >
        {items.map(({ id, title, why }) => (
          <li key={id} className="flex items-center justify-between gap-3 px-3 py-2">
            <span className="min-w-0 [overflow-wrap:anywhere]">{title}</span>
            {why && <span className="shrink-0 text-xs text-muted">{why}</span>}
          </li>
        ))}
      </ul>
    </div>
  )
}
