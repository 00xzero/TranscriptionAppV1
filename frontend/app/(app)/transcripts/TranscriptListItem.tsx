import { memo } from 'react'
import { GuardedLink as Link } from '@/lib/recording/guardedNavigation'
import type { Tag, TranscriptSummary } from '@/contracts/db'
import { TagChipList } from '@/components/Tags/TagChip'
import { TranscriptActionsMenu } from '@/components/TranscriptActionsMenu'
import { Button } from '@/components/ui/button'
import { transcriptActionTarget, type TranscriptActionTarget } from '@/lib/transcripts/actions'
import { useDates } from '@/lib/settings/DateFormats'
import { cn } from '@/lib/utils'
import type { TranscriptErrorAnswer } from '@/lib/transcripts/useTranscriptErrors'

/**
 * A transcript on /transcripts: its status, tags, start button and, once
 * failed, why. Redraws only when one of its props is a new value.
 */
export const TranscriptListItem = memo(function TranscriptListItem({
  transcript,
  tags,
  error,
  starting,
  onStart,
  onRetryErrorDetails,
  onMove,
  onDelete,
}: {
  transcript: TranscriptSummary
  tags: readonly Tag[]
  error: TranscriptErrorAnswer | undefined
  starting: boolean
  onStart: (transcript: TranscriptSummary) => void
  onRetryErrorDetails: (transcript: TranscriptSummary) => void
  onMove: (target: TranscriptActionTarget) => void
  onDelete: (target: TranscriptActionTarget) => void
}) {
  const dates = useDates()
  const errorLoadFailed = error === 'failed'
  const errorInfo = error === 'failed' ? null : error
  const isKeytermError = errorInfo?.error_type === 'keyterm_error'
  const actionTarget = transcriptActionTarget(transcript)

  return (
    <li
      className={cn(
        'lg:skip-offscreen px-4 py-3',
        tags.length > 0 && '[--row-content:4.125rem]',
        // One tag stays on one line; several may wrap, and an error can be any length.
        (tags.length > 1 || error) && '[--row-visibility:visible]'
      )}
    >
      {/* Where there is no room beside the name, the actions go under it. */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-56">
          <div className="font-medium wrap-anywhere">{transcript.title || transcript.id}</div>
          <div className="text-xs text-muted">{transcript.status} • {dates.moment(transcript.created_at)}</div>
          <TagChipList tags={tags} className="mt-1.5" />
        </div>
        <div className="flex items-center gap-3">
          {(() => {
            const isCompleted = transcript.status === 'completed'
            const isTranscribing = starting || ['queued', 'processing'].includes(transcript.status)
            const canTranscribe = !isCompleted && !isTranscribing && ['created', 'error'].includes(transcript.status)
            const label = isCompleted ? 'Transcribed' : isTranscribing ? 'Transcribing...' : 'Transcribe'
            return (
              <Button
                variant={isCompleted ? 'secondary' : 'transcribe'}
                size="sm"
                className="text-sm"
                onClick={() => onStart(transcript)}
                disabled={!canTranscribe}
                title={label}
              >
                {label}
              </Button>
            )
          })()}
          {transcript.status === 'completed' && (
            <Link href={`/editor/${transcript.id}`} title={`Open ${transcript.title || transcript.id}`} className="text-accent hover:underline">Open</Link>
          )}
          <TranscriptActionsMenu
            title={actionTarget.title}
            transcriptId={actionTarget.id}
            onMove={() => onMove(actionTarget)}
            onDelete={() => onDelete(actionTarget)}
          />
        </div>
      </div>

      {/* Error display */}
      {(errorInfo || errorLoadFailed) && (
        <div className="mt-3 p-3 rounded-sm bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800">
          <div className="flex items-start gap-2">
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="h-5 w-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5">
              <path fillRule="evenodd" d="M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Zm-8-5a.75.75 0 0 1 .75.75v4.5a.75.75 0 0 1-1.5 0v-4.5A.75.75 0 0 1 10 5Zm0 10a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z" clipRule="evenodd" />
            </svg>
            <div className="flex-1">
              {errorInfo ? (
                <p className="text-sm text-red-700 dark:text-red-300">{errorInfo.error}</p>
              ) : (
                <p className="text-sm text-red-700 dark:text-red-300">Failed to load error details. Please retry.</p>
              )}
              {!errorInfo && (
                <button
                  onClick={() => onRetryErrorDetails(transcript)}
                  className="mt-2 text-sm font-medium text-accent hover:underline"
                  title="Retry loading error details"
                >
                  Retry loading error details
                </button>
              )}
              {isKeytermError && (
                <p className="mt-1 text-xs text-red-600 dark:text-red-400">
                  Try adjusting key terms and re-uploading.
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </li>
  )
})
