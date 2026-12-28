'use client'

import type { ReactNode } from 'react'
import { CompactTranscriptRow, ListRowSkeleton, ProjectList } from '@/components/Projects/ProjectList'
import type { TranscriptProjectLabel } from '@/components/Projects/format'
import type { PersonAppearance } from '@/contracts/db'
import { TryAgainLink } from '@/components/ui/try-again'
import { meetingDay } from '@/core/transcripts/meeting-date'
import { formatTalk } from './format'
import { useDates } from '@/lib/settings/DateFormats'

export type AppearancesProps = {
  rows: readonly PersonAppearance[] | null
  error: unknown
  onRetry: () => Promise<unknown>
  /** Said when the person is in none of them. */
  empty: ReactNode
}

/** In place of the rows while there are none: placeholders as they load, that they failed to, or `empty`. */
export function NoAppearances({ rows, error, onRetry, empty }: AppearancesProps) {
  if (rows === null && !error) return <ProjectList><ListRowSkeleton /><ListRowSkeleton /></ProjectList>
  return (
    <ProjectList>
      <p className="px-4 py-5 text-sm text-muted">
        {rows ? empty : <>Couldn&apos;t load the transcripts. <TryAgainLink onRetry={onRetry} /></>}
      </p>
    </ProjectList>
  )
}

/**
 * The transcripts a person appears in, latest meeting first, each opening the
 * editor: its project, date and how much of the talking was theirs. For
 * Search's narrow preview; the dialogs have the AppearanceTable.
 */
export function AppearanceList({ projectLabel, ...props }: AppearancesProps & {
  /** The row's project line, or null to show none. */
  projectLabel: (projectId: string | null) => TranscriptProjectLabel | null
}) {
  const dates = useDates()
  if (!props.rows?.length) return <NoAppearances {...props} />
  return (
    <ProjectList>
      {props.rows.map((appearance) => {
        const project = projectLabel(appearance.project_id)
        return (
          <CompactTranscriptRow
            key={appearance.transcript_id}
            id={appearance.transcript_id}
            title={appearance.title || 'Untitled'}
            detail={(
              <>
                {project && <span title={project.full}>{project.label} · </span>}
                {dates.calendarDay(meetingDay(appearance))} · {formatTalk(appearance.talk_ms, appearance.transcript_talk_ms)}
              </>
            )}
          />
        )
      })}
    </ProjectList>
  )
}
