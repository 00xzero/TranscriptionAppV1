'use client'

import { useDeferredValue, useMemo, useState } from 'react'
import { countLabel } from '@/components/Projects/format'
import { ListCount, ListSectionHeading } from '@/components/Projects/ProjectList'
import { TagFilter, useTagFilter } from '@/components/Tags/TagFilter'
import { Button } from '@/components/ui/button'
import { SearchField } from '@/components/ui/search-field'
import { TableSkeleton } from '@/components/ui/table'
import type { TranscriptSummary } from '@/contracts/db'
import { titleMatches } from '@/core/transcripts/sort'
import { useTags } from '@/lib/tags/TagsProvider'
import type { TranscriptActions } from '@/lib/transcripts/useTranscriptActions'
import type { TranscriptColumn } from './fit'
import { TranscriptTable } from './TranscriptTable'

/** The transcripts of one place: a search by title, the tag filter, how many, and the table. */
export function TranscriptList({ transcripts, columns, actions, heading }: {
  /** At least one, and the same array until the list changes. */
  transcripts: readonly TranscriptSummary[]
  /** After the title, in order. A constant. */
  columns: readonly TranscriptColumn[]
  /**
   * Their dialogs belong to the page: this list goes with its last transcript,
   * at once, while the delete or move that took it may still fail.
   */
  actions: TranscriptActions
  /** For a list that is one section of a page. How many there are then stands beside it. */
  heading?: { id: string; title: string }
}) {
  const { tagsOf } = useTags()
  const [query, setQuery] = useState('')
  // Typing never waits for a long list to be drawn again.
  const searched = useDeferredValue(query)
  const filter = useTagFilter()
  const selected = filter.selected.join()

  const ids = useMemo(() => transcripts.map((transcript) => transcript.id), [transcripts])
  const shown = useMemo(() => {
    const tagIds = selected ? selected.split(',') : []
    if (!searched.trim() && tagIds.length === 0) return transcripts
    return transcripts.filter((transcript) => titleMatches(transcript, searched) &&
      (tagIds.length === 0 || tagsOf(transcript.id).some((tag) => tagIds.includes(tag.id))))
  }, [transcripts, searched, selected, tagsOf])

  const total = countLabel(transcripts.length, 'transcript', 'transcripts')

  const list = (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <SearchField label="Search transcripts" value={query} onChange={setQuery} className="min-w-0 max-w-[340px] flex-1" />
        {!heading && (
          <p role="status" className="ml-auto shrink-0 text-xs tabular-nums text-muted">
            {shown.length === transcripts.length ? total : `${shown.length} of ${total}`}
          </p>
        )}
      </div>
      <div className="empty:hidden">
        <TagFilter transcriptIds={ids} selected={filter.selected} onChange={filter.setSelected} />
      </div>
      <TranscriptTable
        transcripts={shown}
        columns={columns}
        actions={actions}
        empty={(
          <>
            <p>No transcripts match.</p>
            <Button size="sm" className="mt-4" onClick={() => { setQuery(''); filter.clear() }}>
              Clear search and filters
            </Button>
          </>
        )}
      />
    </div>
  )
  if (!heading) return list
  return (
    <section aria-labelledby={heading.id}>
      <ListSectionHeading
        id={heading.id}
        title={heading.title}
        meta={<span role="status"><ListCount shown={shown.length} total={transcripts.length} noun="transcript" /></span>}
      />
      {list}
    </section>
  )
}

export const TranscriptListSkeleton = () => <TableSkeleton search />
