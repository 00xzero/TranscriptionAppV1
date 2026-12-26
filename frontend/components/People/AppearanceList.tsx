'use client'

import type { ReactNode } from 'react'
import { CompactTranscriptRow, ListRowSkeleton, ProjectList } from '@/components/Projects/ProjectList'
import type { TranscriptProjectLabel } from '@/components/Projects/format'
import type { PersonAppearance } from '@/contracts/db'
import { TryAgainLink } from '@/components/ui/try-again'
import { meetingDay } from '@/core/transcripts/meeting-date'
import { formatTalk } from './format'
import { useDates } from '@/lib/settings/DateFormats'

/**
 * The transcripts a person appears in, latest meeting first, each opening the editor:
 * its project, date and how much of the talking was theirs. Holds its place
 * with skeleton rows while they load. `action` adds a control to each row.
 */
export function AppearanceList({ rows, error, onRetry, empty, projectLabel, action }: {
  rows: readonly PersonAppearance[] | null
  error: unknown
  onRetry: () => Promise<unknown>
  /** Said when the person is in none of them. */
  empty: ReactNode
  /** The row's project line, or null to show none. */
  projectLabel: (projectId: string | null) => TranscriptProjectLabel | null
  action?: (appearance: PersonAppearance, title: string) => ReactNode
}) {
  const dates = useDates()
  if (rows === null) {
    return error ? (
      <ProjectList>
        <p className="px-4 py-5 text-sm text-muted">
          Couldn&apos;t load the transcripts.{' '}
          <TryAgainLink onRetry={onRetry} />
        </p>
      </ProjectList>
    ) : (
      <ProjectList><ListRowSkeleton /><ListRowSkeleton /></ProjectList>
    )
  }
  if (rows.length === 0) {
    return (
      <ProjectList>
        <p className="px-4 py-5 text-sm text-muted">{empty}</p>
      </ProjectList>
    )
  }
  return (
    <ProjectList>
      {rows.map((appearance) => {
        const title = appearance.title || 'Untitled'
        const project = projectLabel(appearance.project_id)
        return (
          <CompactTranscriptRow
            key={appearance.transcript_id}
            testId={`appearance-${appearance.transcript_id}`}
            id={appearance.transcript_id}
            title={title}
            detail={(
              <>
                {project && <span title={project.full}>{project.label} · </span>}
                {dates.calendarDay(meetingDay(appearance))} · {formatTalk(appearance.talk_ms, appearance.transcript_talk_ms)}
              </>
            )}
            action={action?.(appearance, title)}
          />
        )
      })}
    </ProjectList>
  )
}
