'use client'

import { useDeferredValue, useMemo, useState } from 'react'
import { countLabel } from '@/components/Projects/format'
import { TagFilter, useTagFilter } from '@/components/Tags/TagFilter'
import { Button } from '@/components/ui/button'
import { SearchField } from '@/components/ui/search-field'
import type { TranscriptSummary } from '@/contracts/db'
import { titleMatches } from '@/core/transcripts/sort'
import { useTags } from '@/lib/tags/TagsProvider'
import type { TranscriptActions } from '@/lib/transcripts/useTranscriptActions'
import type { TranscriptColumn } from './fit'
import { TranscriptTable } from './TranscriptTable'

/** The transcripts of a whole page: a search by title, the tag filter, how many, and the table. */
export function TranscriptList({ transcripts, columns, actions }: {
  /** At least one, and the same array until the list changes. */
  transcripts: readonly TranscriptSummary[]
  /** After the title, in order. A constant. */
  columns: readonly TranscriptColumn[]
  /**
   * Their dialogs belong to the page: this list goes with its last transcript,
   * at once, while the delete or move that took it may still fail.
   */
  actions: TranscriptActions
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

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <SearchField label="Search transcripts" value={query} onChange={setQuery} className="min-w-0 max-w-[340px] flex-1" />
        <p role="status" className="ml-auto shrink-0 text-xs tabular-nums text-muted">
          {shown.length === transcripts.length ? total : `${shown.length} of ${total}`}
        </p>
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
}

/** While the list is read: as tall as its rows, so little moves when they come. */
export function TranscriptListSkeleton() {
  return (
    <div aria-hidden="true" className="animate-pulse space-y-3">
      <div className="h-[34px] max-w-[340px] rounded-sm bg-subtle" />
      <div className="divide-y divide-border rounded-sm border border-border bg-panel">
        <div className="h-10 rounded-t-sm bg-surface" />
        {[0, 1, 2, 3, 4].map((row) => (
          <div key={row} className="flex h-[62px] items-center gap-6 px-[18px]">
            <div className="h-3 w-48 max-w-1/2 rounded-sm bg-subtle" />
            <div className="ml-auto h-2.5 w-20 rounded-sm bg-subtle" />
          </div>
        ))}
      </div>
    </div>
  )
}
