'use client'

import { memo } from 'react'
import type { Tag, TranscriptSummary } from '@/contracts/db'
import { TagChipList } from '@/components/Tags/TagChip'
import { TranscriptActionsMenu } from '@/components/TranscriptActionsMenu'
import { transcriptActionTarget, type TranscriptActionTarget } from '@/lib/transcripts/actions'
import { cn } from '@/lib/utils'
import { ListRow } from './ProjectList'
import { formatDuration, type TranscriptProjectLabel } from './format'

interface TranscriptRowProps {
  transcript: TranscriptSummary
  tags: readonly Tag[]
  onMove: (target: TranscriptActionTarget) => void
  onDelete: (target: TranscriptActionTarget) => void
  /**
   * Only surfaces that mix projects pass this. On a single project's page, or the
   * Unfiled list, every row would carry the same label and it would be noise.
   */
  projectPath?: TranscriptProjectLabel | null
}

function statusBadge(status: TranscriptSummary['status']) {
  switch (status) {
    case 'queued':
    case 'processing':
      return {
        label: 'Processing',
        className:
          'text-amber-600 bg-amber-50 dark:bg-amber-900/20 border-amber-200 dark:border-amber-700',
      }
    case 'error':
      return {
        label: 'Error',
        className:
          'text-ember-red bg-red-50 dark:bg-red-900/20 border-red-200 dark:border-red-700',
      }
    default:
      return null
  }
}

/** A transcript in a list, with its ⋯ menu. Redraws only when one of its props is a new value. */
export const TranscriptRow = memo(function TranscriptRow({
  transcript,
  tags,
  onMove,
  onDelete,
  projectPath,
}: TranscriptRowProps) {
  const title = transcript.title || 'Untitled'
  const isCompleted = transcript.status === 'completed'
  const badge = statusBadge(transcript.status)
  const target = transcriptActionTarget(transcript)

  return (
    <ListRow
      testId={`transcript-row-${transcript.id}`}
      href={isCompleted ? `/editor/${transcript.id}` : '/transcripts'}
      title={isCompleted ? `Open ${title}` : `Open transcript list for ${title}`}
      updatedAt={transcript.updated_at}
      // One tag stays on one line; several may wrap.
      className={cn(tags.length > 0 && '[--row-content:3.90625rem]', tags.length > 1 && '[--row-visibility:visible]')}
      actions={(
        <TranscriptActionsMenu
          title={target.title}
          transcriptId={target.id}
          onMove={() => onMove(target)}
          onDelete={() => onDelete(target)}
        />
      )}
    >
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-sm bg-surface text-foreground/40 dark:bg-subtle">
        <span className="font-mono text-lg">¶</span>
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className="truncate font-sans text-sm font-medium text-ink transition-colors group-hover:text-trust-blue dark:text-paper">
            {title}
          </p>
          {badge && (
            <span
              className={`rounded-sm border px-1.5 py-px font-mono text-[11px] leading-4 ${badge.className}`}
            >
              {badge.label}
            </span>
          )}
        </div>
        <p className="truncate font-mono text-[11px] text-muted dark:text-paper/50">
          {formatDuration(transcript.duration_seconds) || 'Duration unknown'}
          {projectPath && (
            <>
              {' • '}
              <span title={projectPath.full}>{projectPath.label}</span>
            </>
          )}
        </p>
        <TagChipList tags={tags} className="mt-1.5" />
      </div>
    </ListRow>
  )
})
