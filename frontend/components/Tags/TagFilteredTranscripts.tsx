'use client'

import { useMemo, type ReactNode } from 'react'
import { ProjectList } from '@/components/Projects/ProjectList'
import { Button } from '@/components/ui/button'
import type { TranscriptSummary } from '@/contracts/db'
import { cn } from '@/lib/utils'
import { TagFilter, useTagFilter } from './TagFilter'

/** A list of transcripts under its tag filter, or word that none match. */
export function TagFilteredTranscripts({ transcripts, filterClassName, children }: {
  /** The same array until the list changes, so the filter counts it once. */
  transcripts: readonly TranscriptSummary[]
  /** Space under the filter, which is hidden while none of these has a tag. */
  filterClassName?: string
  /** Draws the transcripts left, always at least one. */
  children: (shown: readonly TranscriptSummary[]) => ReactNode
}) {
  const filter = useTagFilter()
  const transcriptIds = useMemo(() => transcripts.map((transcript) => transcript.id), [transcripts])
  const shown = filter.active ? transcripts.filter((transcript) => filter.matches(transcript.id)) : transcripts

  return (
    <>
      <div className={cn('empty:hidden', filterClassName)}>
        <TagFilter
          transcriptIds={transcriptIds}
          selected={filter.selected}
          onChange={filter.setSelected}
        />
      </div>
      {shown.length > 0 ? children(shown) : (
        <ProjectList>
          <div className="px-6 py-8 text-center text-sm text-muted">
            <p>No transcripts match.</p>
            <Button size="sm" variant="secondary" className="mt-4" onClick={filter.clear}>Clear filter</Button>
          </div>
        </ProjectList>
      )}
    </>
  )
}
