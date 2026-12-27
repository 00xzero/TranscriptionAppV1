'use client'

import { useCallback, useDeferredValue, useMemo, useRef, useState } from 'react'
import { FilterButton, FilterLabels } from '@/components/FilterMenu'
import { countLabel } from '@/components/Projects/format'
import { ListCount, ListSectionHeading } from '@/components/Projects/ProjectList'
import { Button } from '@/components/ui/button'
import { SearchField } from '@/components/ui/search-field'
import { TableSkeleton } from '@/components/ui/table'
import type { TranscriptSummary } from '@/contracts/db'
import { transcriptFilter } from '@/core/transcripts/filter'
import { titleMatches } from '@/core/transcripts/sort'
import type { TranscriptActions } from '@/lib/transcripts/useTranscriptActions'
import { ColumnsMenu } from './ColumnsMenu'
import type { TranscriptColumn } from './fit'
import { TranscriptTable } from './TranscriptTable'
import { useTranscriptColumns } from './useTranscriptColumns'
import { useTranscriptFilters } from './useTranscriptFilters'

/** The transcripts of one place: a search by title, filters, how many, which columns, and the table. */
export function TranscriptList({ transcripts, columns: available, actions, heading }: {
  /** At least one, and the same array until the list changes. */
  transcripts: readonly TranscriptSummary[]
  /** The columns that belong here after the title. A constant: the person chooses which show, and their order. */
  columns: readonly TranscriptColumn[]
  /**
   * Their dialogs belong to the page: this list goes with its last transcript,
   * at once, while the delete or move that took it may still fail.
   */
  actions: TranscriptActions
  /** For a list that is one section of a page. How many there are then stands beside it. */
  heading?: { id: string; title: string }
}) {
  const box = useRef<HTMLDivElement>(null)
  const filterButton = useRef<HTMLButtonElement>(null)
  const [query, setQuery] = useState('')
  const { kinds, selected, context, change, clear, active } = useTranscriptFilters({
    transcripts,
    byProject: available.includes('project'),
    returnFocus: useCallback(() => filterButton.current, []),
  })
  // Typing and ticking never wait for a long list to be drawn again.
  const searched = useDeferredValue(query)
  const filters = useDeferredValue(active ? selected : null)
  const columns = useTranscriptColumns(available)

  const shown = useMemo(() => {
    if (!searched.trim() && !filters) return transcripts
    const passes = filters ? transcriptFilter(filters, context) : () => true
    return transcripts.filter((transcript) => titleMatches(transcript, searched) && passes(transcript))
  }, [transcripts, searched, filters, context])

  const total = countLabel(transcripts.length, 'transcript', 'transcripts')
  const filterProps = { kinds, selected, onChange: change, button: filterButton }

  const list = (
    <div ref={box} data-transcript-list="" className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 md:gap-3">
        <SearchField label="Search transcripts" value={query} onChange={setQuery} className="min-w-0 max-w-[340px] flex-1" />
        <FilterButton {...filterProps} />
        {!heading && (
          // On a phone it has a line of its own, under the buttons.
          <p role="status" className="text-xs tabular-nums text-muted max-md:order-last max-md:w-full md:ml-auto">
            {shown.length === transcripts.length ? total : `${shown.length} of ${total}`}
          </p>
        )}
        <ColumnsMenu available={available} tableWidth={() => box.current?.querySelector('[role="table"]')?.clientWidth ?? 0} />
      </div>
      <FilterLabels {...filterProps} onClear={clear} />
      <TranscriptTable
        transcripts={shown}
        columns={columns}
        actions={actions}
        empty={(
          <>
            <p>No transcripts match.</p>
            <Button size="sm" className="mt-4" onClick={() => { setQuery(''); clear(); filterButton.current?.focus() }}>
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
