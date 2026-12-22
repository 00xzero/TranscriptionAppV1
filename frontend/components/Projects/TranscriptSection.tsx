'use client'

import type { ReactNode } from 'react'
import { TagFilteredTranscripts } from '@/components/Tags/TagFilteredTranscripts'
import { TranscriptActionsMenu } from '@/components/TranscriptActionsMenu'
import type { TranscriptSummary } from '@/contracts/db'
import { transcriptActionTarget } from '@/lib/transcripts/actions'
import type { TranscriptActions } from '@/lib/transcripts/useTranscriptActions'
import { countLabel } from './format'
import { ListSectionHeading, ProjectList } from './ProjectList'
import { TranscriptRow } from './TranscriptRow'

/** The transcripts of one place, a project or Unfiled: how many, their tag filter and their rows. */
export function TranscriptSection({ id, title, transcripts, actions, empty, className }: {
  /** The section's own id, for links to it; its heading's is `<id>-heading`. */
  id: string
  title: string
  transcripts: readonly TranscriptSummary[]
  actions: TranscriptActions
  /** Shown instead while there are none. */
  empty?: ReactNode
  className?: string
}) {
  const headingId = `${id}-heading`
  return (
    <section id={id} aria-labelledby={headingId} className={className}>
      <ListSectionHeading
        id={headingId}
        title={title}
        meta={countLabel(transcripts.length, 'transcript', 'transcripts')}
      />
      {transcripts.length === 0 ? empty : (
        <TagFilteredTranscripts transcripts={transcripts} filterClassName="mb-3">
          {(shown) => (
            <ProjectList>
              {shown.map((transcript) => {
                const target = transcriptActionTarget(transcript)
                return (
                  <TranscriptRow
                    key={transcript.id}
                    transcript={transcript}
                    actions={(
                      <TranscriptActionsMenu
                        title={target.title}
                        transcriptId={target.id}
                        onMove={() => actions.openMove(target)}
                        onDelete={() => actions.openDelete(target)}
                      />
                    )}
                  />
                )
              })}
            </ProjectList>
          )}
        </TagFilteredTranscripts>
      )}
    </section>
  )
}
