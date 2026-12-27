'use client'

import { useCallback, useDeferredValue, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Download, FolderInput, Trash2 } from 'lucide-react'
import { FilterButton, FilterLabels } from '@/components/FilterMenu'
import { countLabel } from '@/components/Projects/format'
import { ListCount, ListSectionHeading } from '@/components/Projects/ProjectList'
import { Button } from '@/components/ui/button'
import { SearchField } from '@/components/ui/search-field'
import { TableSkeleton } from '@/components/ui/table'
import type { TranscriptSummary } from '@/contracts/db'
import { transcriptFilter } from '@/core/transcripts/filter'
import { titleMatches } from '@/core/transcripts/sort'
import { useTranscriptsData } from '@/lib/projects/ProjectsProvider'
import { transcriptActionTarget } from '@/lib/transcripts/actions'
import type { TranscriptActions } from '@/lib/transcripts/useTranscriptActions'
import type { TranscriptSelection } from '@/lib/transcripts/useTranscriptSelection'
import { cn } from '@/lib/utils'
import { ColumnsMenu } from './ColumnsMenu'
import type { TranscriptColumn } from './fit'
import { BarAction, focusSelectionBar, SelectionBar } from './SelectionBar'
import { TranscriptTable } from './TranscriptTable'
import { useTranscriptColumns } from './useTranscriptColumns'
import { useTranscriptFilters } from './useTranscriptFilters'

/** The transcripts of one place: a search by title, filters, how many, which columns, and the table. */
export function TranscriptList({ transcripts, columns: available, actions, selection, name, heading }: {
  /** The same array until the list changes. Empty only while some are still ticked that have left this place. */
  transcripts: readonly TranscriptSummary[]
  /** The columns that belong here after the title. A constant: the person chooses which show, and their order. */
  columns: readonly TranscriptColumn[]
  /**
   * Their dialogs belong to the page: this list goes with its last transcript,
   * at once, while the delete or move that took it may still fail.
   */
  actions: TranscriptActions
  /** Which are ticked: the page's too, for the same reason. */
  selection: TranscriptSelection
  /** What the place is called, for the way back to it. */
  name: string
  /** For a list that is one section of a page. How many there are then stands beside it. */
  heading?: { id: string; title: string }
}) {
  const box = useRef<HTMLDivElement>(null)
  const filterButton = useRef<HTMLButtonElement>(null)
  // A ticked one can have left this place since.
  const { transcripts: everything } = useTranscriptsData()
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

  const { ticked, tick, keep, clear: clearTicks, only, showOnly, showAll } = selection
  const matching = useMemo(() => {
    if (!searched.trim() && !filters) return transcripts
    const passes = filters ? transcriptFilter(filters, context) : () => true
    return transcripts.filter((transcript) => titleMatches(transcript, searched) && passes(transcript))
  }, [transcripts, searched, filters, context])

  const shown = only ?? matching
  const hidden = useMemo(() => {
    if (ticked.size === 0) return ticked
    const inView = new Set(shown.map(({ id }) => id))
    return new Set([...ticked].filter((id) => !inView.has(id)))
  }, [ticked, shown])

  // What had the focus goes with the bar and with the way back. This box is there before and after.
  const focusTable = () => box.current?.querySelector<HTMLElement>('[data-tick-all]')?.focus({ preventScroll: true })
  const clearSelection = useCallback(() => {
    clearTicks()
    focusTable()
  }, [clearTicks])
  /** What a dialog for them all opens with. */
  const everyTicked = () => {
    const rows = everything.filter(({ id }) => ticked.has(id))
    return {
      // Those out of view first, where they are seen.
      transcripts: [...rows.filter(({ id }) => hidden.has(id)), ...rows.filter(({ id }) => !hidden.has(id))]
        .map((transcript) => transcriptActionTarget(transcript)),
      notShown: hidden,
    }
  }

  const total = countLabel(transcripts.length, 'transcript', 'transcripts')
  const filterProps = { kinds, selected, onChange: change, button: filterButton }

  const list = (
    <div
      ref={box}
      data-transcript-list=""
      // Room for the last rows to scroll clear of the bar.
      className={cn('space-y-3', ticked.size > 0 && 'pb-16')}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement) || event.target.type !== 'checkbox') return
        // Or the same press would go on to the button it lands on.
        event.preventDefault()
        focusSelectionBar()
      }}
    >
      <p aria-live="polite" className="sr-only">{ticked.size > 0 && `${ticked.size} selected`}</p>
      {only ? (
        <div className="flex min-h-[34px] flex-wrap items-center gap-x-3 gap-y-2 rounded-sm border border-border bg-accent-soft py-1.5 pl-3.5 pr-2 text-[13px]">
          <p>Showing only the {countLabel(only.length, 'transcript', 'transcripts')} you selected</p>
          <Button autoFocus size="sm" className="ml-auto gap-1.5" onClick={() => { showAll(); focusTable() }}>
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to {name}
          </Button>
        </div>
      ) : (
      <>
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
      </>
      )}
      <TranscriptTable
        transcripts={shown}
        columns={columns}
        actions={actions}
        selection={selection}
        empty={transcripts.length === 0 ? <p>The transcripts you selected are no longer here.</p> : (
          <>
            <p>No transcripts match.</p>
            <Button size="sm" className="mt-4" onClick={() => { setQuery(''); clear(); filterButton.current?.focus() }}>
              Clear search and filters
            </Button>
          </>
        )}
      />
      {ticked.size > 0 && (
        <SelectionBar count={ticked.size} notShown={hidden.size} onShowSelected={showOnly} onClear={clearSelection}>
          <BarAction icon={<FolderInput className="h-4 w-4" aria-hidden="true" />} label="Move" onClick={() => actions.openMoveAll({ ...everyTicked(), onMoved: clearTicks })} />
          <BarAction
            compact
            icon={<Download className="h-4 w-4" aria-hidden="true" />}
            label="Export"
            onClick={() => actions.openExportWith({ transcripts: everyTicked().transcripts, onExported: keep })}
          />
          <BarAction
            compact
            icon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
            label="Delete"
            className="text-ember-red dark:text-red-300"
            onClick={() => actions.openDeleteAll({ ...everyTicked(), onConfirmed: clearTicks })}
          />
        </SelectionBar>
      )}
    </div>
  )
  if (!heading) return list
  return (
    <section aria-labelledby={heading.id}>
      <ListSectionHeading
        id={heading.id}
        title={heading.title}
        // Those ticked may not all be from here, and the line above them says how many there are.
        meta={!only && <span role="status"><ListCount shown={shown.length} total={transcripts.length} noun="transcript" /></span>}
      />
      {list}
    </section>
  )
}

export const TranscriptListSkeleton = () => <TableSkeleton search />
