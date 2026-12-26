'use client'

import type { ReactNode } from 'react'
import { TagFilteredTranscripts } from '@/components/Tags/TagFilteredTranscripts'
import type { TranscriptSummary } from '@/contracts/db'
import { useTags } from '@/lib/tags/TagsProvider'
import type { TranscriptActions } from '@/lib/transcripts/useTranscriptActions'
import { countLabel } from './format'
import { ListSectionHeading, ProjectList } from './ProjectList'
import { TranscriptRow } from './TranscriptRow'

/** The transcripts of one place, a project or Unfiled: how many, their tag filter and their rows. */
export function TranscriptSection({ id, title, titleAs, transcripts, actions, empty }: {
  /** The section's own id, for links to it; its heading's is `<id>-heading`. */
  id: string
  title: string
  /** `h1` where the section is the whole page. */
  titleAs?: 'h1' | 'h2'
  transcripts: readonly TranscriptSummary[]
  actions: TranscriptActions
  /** Shown instead while there are none. */
  empty?: ReactNode
}) {
  const headingId = `${id}-heading`
  const tags = useTags()
  return (
    <section id={id} aria-labelledby={headingId}>
      <ListSectionHeading
        id={headingId}
        title={title}
        as={titleAs}
        meta={countLabel(transcripts.length, 'transcript', 'transcripts')}
      />
      {transcripts.length === 0 ? empty : (
        <TagFilteredTranscripts transcripts={transcripts} filterClassName="mb-3">
          {(shown) => (
            <ProjectList>
              {shown.map((transcript) => (
                <TranscriptRow
                  key={transcript.id}
                  transcript={transcript}
                  tags={tags.tagsOf(transcript.id)}
                  onMove={actions.openMove}
                  onDelete={actions.openDelete}
                />
              ))}
            </ProjectList>
          )}
        </TagFilteredTranscripts>
      )}
    </section>
  )
}
