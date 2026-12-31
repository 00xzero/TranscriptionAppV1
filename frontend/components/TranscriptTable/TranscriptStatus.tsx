'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { CircleAlert, LoaderCircle, RotateCcw } from 'lucide-react'
import { BusyLabel } from '@/components/ui/busy-label'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import type { TranscriptSummary } from '@/contracts/db'
import { ERROR_TYPE_KEYTERM, TRANSCRIPTION_FAILED_MESSAGE } from '@/core/transcription/errors'
import { useBusyAction } from '@/lib/hooks/useBusyAction'
import { fetchJobErrors, type JobError } from '@/lib/supabase/queries'
import type { StartOptions } from '@/lib/transcripts/useStartTranscript'
import { cn } from '@/lib/utils'

type StatusProps = {
  transcript: TranscriptSummary
  title: string
  starting: boolean
  onStart: (transcript: TranscriptSummary, options?: StartOptions) => void
}

/** Easier to hit than it looks: a finger gets the whole height of the row. */
const TOUCH = 'relative after:absolute after:-inset-x-1 after:-inset-y-2'

/** Whether a row has a status to show: a finished one needs none. */
export const hasStatus = (transcript: TranscriptSummary) => transcript.status !== 'completed'

/** Where a transcript that isn't finished stands, and what can be done about it. */
export function TranscriptStatus({ transcript, title, starting, onStart }: StatusProps) {
  if (starting) return <Working>Starting…</Working>
  switch (transcript.status) {
    case 'queued': return <span className="shrink-0 text-xs">Queued</span>
    case 'processing': return <Working>Transcribing</Working>
    case 'error': return <Failed key={transcript.updated_at} transcript={transcript} title={title} onStart={onStart} />
    // Not called failed: it may still be going up in another tab.
    case 'created': return transcript.source_object_key === null ? (
      <span className="shrink-0 text-xs">Upload not finished</span>
    ) : (
      <Button
        variant="primary"
        className={cn('h-6 shrink-0 px-2.5 py-0 text-xs', TOUCH)}
        aria-label={`Start transcribing ${title}`}
        onClick={(event) => {
          rowMenuOf(event.currentTarget)?.focus({ preventScroll: true })
          onStart(transcript)
        }}
      >
        Start
      </Button>
    )
    case 'completed': return null
  }
}

function Working({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-xs">
      <LoaderCircle className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
      {children}
    </span>
  )
}

/** Starting takes its own button away, so the keyboard goes on from the row's ⋯ button. */
const rowMenuOf = (within: Element | null) =>
  within?.closest('[role="row"]')?.querySelector<HTMLElement>('[aria-haspopup="menu"]')

function Failed({ transcript, title, onStart }: Omit<StatusProps, 'starting'>) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  // Set by Retry: where the box gives focus to as it goes, with its own button.
  const focusNext = useRef<HTMLElement | null>(null)
  // Modal: a tap outside only closes it. On a phone that tap lands on a row, and would open it.
  return (
    <Popover open={open} onOpenChange={setOpen} modal>
      <PopoverTrigger asChild>
        <button
          ref={trigger}
          type="button"
          aria-label={`Failed: ${title}. Why?`}
          className={cn(
            'inline-flex shrink-0 items-center gap-1 rounded-sm border border-red-200 bg-red-50 px-1.5 py-px text-xs text-ember-red transition-colors',
            'hover:border-ember-red/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember-red/50',
            'dark:border-red-800 dark:bg-red-900/20 dark:text-red-300',
            TOUCH
          )}
        >
          <CircleAlert className="h-3.5 w-3.5" aria-hidden="true" />
          Failed
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label="Why it failed"
        className="text-sm"
        onCloseAutoFocus={(event) => {
          if (!focusNext.current) return
          event.preventDefault()
          focusNext.current.focus({ preventScroll: true })
          focusNext.current = null
        }}
      >
        <WhyItFailed
          transcriptId={transcript.id}
          onRetry={(options) => {
            focusNext.current = rowMenuOf(trigger.current) ?? null
            setOpen(false)
            onStart(transcript, options)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

/** Null when no reason was stored. */
type Reason = 'reading' | 'unread' | JobError | null

/**
 * The reason, read when the box opens, in our own words, and the Retry that
 * suits it: one refused over its key terms is tried again without them.
 */
function WhyItFailed({ transcriptId, onRetry }: { transcriptId: string; onRetry: (options?: StartOptions) => void }) {
  const [reason, setReason] = useState<Reason>('reading')
  const read = useCallback(() => fetchJobErrors([transcriptId]).then(
    (errors) => setReason(errors.get(transcriptId) ?? null),
    (error: unknown) => {
      console.error('Failed to read why a transcript failed:', error)
      setReason('unread')
    }
  ), [transcriptId])
  useEffect(() => { void read() }, [read])
  const again = useBusyAction(read)
  const keyTerms = typeof reason === 'object' && reason?.error_type === ERROR_TYPE_KEYTERM

  return (
    <>
      <div role="status" className="min-h-5">
        {reason === 'reading' ? <p className="text-muted">Finding out why…</p>
          : reason === 'unread' ? (
            <p>
              We couldn’t load the reason.{' '}
              <button
                type="button"
                aria-disabled={again.busy || undefined}
                className="text-accent underline underline-offset-2 aria-disabled:cursor-default"
                onClick={again.run}
              >
                <BusyLabel busy={again.busy}>Load it again</BusyLabel>
              </button>
            </p>
          ) : (
            <>
              <p>{reason?.error ?? TRANSCRIPTION_FAILED_MESSAGE}</p>
              {keyTerms && (
                <p className="mt-1 text-muted">To keep using key terms, change them and upload the file again.</p>
              )}
            </>
          )}
      </div>
      {/* There from the start, to take the keyboard; it waits to know which Retry it is. */}
      <Button
        variant="primary"
        size="sm"
        className="mt-3 gap-1.5"
        aria-disabled={reason === 'reading' || undefined}
        onClick={() => {
          if (reason !== 'reading') onRetry(keyTerms ? { withoutKeyTerms: true } : undefined)
        }}
      >
        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
        {keyTerms ? 'Retry without key terms' : 'Retry'}
      </Button>
    </>
  )
}
