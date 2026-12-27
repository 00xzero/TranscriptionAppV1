'use client'

import { useCallback, useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { Search as SearchIcon } from 'lucide-react'
import { countLabel } from '@/components/Projects/format'
import { EmptyState } from '@/components/EmptyState'
import { Button, buttonClassName } from '@/components/ui/button'
import { ClearButton } from '@/components/ui/clear-button'
import { Dialog, DialogCloseButton, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { StepArrows, usePressedKey } from '@/components/ui/step-arrows'
import { useDialogFocusRestore } from '@/components/ui/use-dialog-focus-restore'
import { TryAgainLink } from '@/components/ui/try-again'
import { MAX_SEARCH_LENGTH, MAX_SEARCH_TERMS } from '@/contracts/search'
import { filterKey } from '@/core/search/filters'
import { lineHref } from '@/core/search/line-address'
import { markLine } from '@/core/search/marks'
import { leavesTermsOut } from '@/core/search/query'
import { personHref } from '@/lib/people/routes'
import { GuardedLink, useGuardedNavigate } from '@/lib/recording/guardedNavigation'
import { foundWords, handOverWords, openHere, type FoundWords } from '@/lib/search/openLine'
import { markSearchLeft } from '@/lib/search/returnToSearch'
import { useTranscriptsData } from '@/lib/projects/ProjectsProvider'
import { foundNothing, type SearchRow } from '@/lib/search/rows'
import type { Search } from '@/lib/search/useSearch'
import { refuseOpening } from '@/lib/transcripts/refuseOpening'
import { cn } from '@/lib/utils'
import { Kbd } from './parts'
import { SearchFilters } from './SearchFilters'
import { EnterLabel, PreviewActions, SearchPreview } from './SearchPreview'
import { rowId, SearchResultList } from './SearchResultList'
import { useSearchDetails } from './useSearchDetails'

/** The page a row opens. The other rows do something here instead. */
function hrefOf(row: SearchRow): string | null {
  switch (row.kind) {
    case 'line': return lineHref(row.transcript.id, row.line)
    case 'group':
    case 'transcript': return `/editor/${row.transcript.id}`
    case 'project': return `/projects/${row.project.id}`
    case 'person': return personHref(row.person.id, null)
    default: return null
  }
}

/** Rows that are a button more than a result: one click does what they say. */
const ACTS_AT_ONCE: ReadonlySet<SearchRow['kind']> = new Set(['recent', 'more-lines', 'more-transcripts', 'unnamed'])

const plural = (count: number, one: string, many: string) => `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`

export function SearchDialog({ search, open, onClose }: { search: Search; open: boolean; onClose: () => void }) {
  const listId = useId()
  const input = useRef<HTMLInputElement>(null)
  const [pressed, press] = usePressedKey()
  const list = useRef<HTMLDivElement>(null)
  const scrolledTo = useRef(0)
  const { push } = useGuardedNavigate()
  const { transcriptsLoading, transcriptError } = useTranscriptsData()
  const { answer, current, sections, stale } = search
  const { results, phase } = answer
  const details = useSearchDetails(results?.answer, search.directory.data?.people ?? NOBODY, search.filters)

  // Back where the reader left the list, as soon as it is there: a dialog's content comes after its own effects.
  const showList = useCallback((shown: HTMLDivElement | null) => {
    list.current = shown
    if (shown) shown.scrollTop = scrolledTo.current
  }, [])
  // A new search starts at its top.
  const asked = results?.asked
  const shownFor = useRef(asked)
  useLayoutEffect(() => {
    if (shownFor.current === asked) return
    shownFor.current = asked
    scrolledTo.current = 0
    if (list.current) list.current.scrollTop = 0
  }, [asked])

  const { captureFocus, restoreFocus } = useDialogFocusRestore()
  /** Closed to go to a page: that page has the focus next. */
  const leaving = useRef(false)

  const leave = () => {
    leaving.current = true
    search.remember()
    onClose()
  }

  /** Goes to another page, once nothing unsaved holds it. Back finds search open here again. */
  const follow = (href: string, words: FoundWords | null = null) => push(href, () => {
    handOverWords(words)
    markSearchLeft()
  })

  /** Leaves for a row's page, or for its place in the transcript already open. */
  const goTo = (row: SearchRow, href: string) => {
    if (refuseOpening(href)) return
    leave()
    if (row.kind === 'line') {
      const words = foundWords(row.line, markLine(row.line.text, results?.answer.terms ?? []).together)
      if (!openHere(row.transcript.id, { lineId: row.line.id, startMs: row.line.start_ms }, words)) follow(href, words)
    } else if ((row.kind !== 'group' && row.kind !== 'transcript') || !openHere(row.transcript.id, null)) {
      follow(href)
    }
  }

  const act = (row: SearchRow) => {
    // Rows of an earlier search are only there to look at.
    if (stale) return
    const href = hrefOf(row)
    if (href) {
      goTo(row, href)
      return
    }
    switch (row.kind) {
      case 'recent': search.type(row.typed); break
      case 'organisation': search.narrowTo({ kind: 'organisation', id: row.organisation.id }); break
      case 'more-lines': void search.showLines(row.transcript.id); break
      case 'more-transcripts': void search.showMore(); break
      case 'unnamed': search.addFilter({ kind: 'unnamed' }); break
    }
    input.current?.focus()
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      press(event.key)
      search.move(event.key === 'ArrowDown' ? 1 : -1)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      if (phase === 'failed') void answer.retry()
      else if (stale) answer.hurry()
      else if (current) act(current)
    } else if (event.key === 'Backspace' && !search.typed && !event.repeat) {
      // Not while the key is held: that is clearing the box.
      const last = search.filters.at(-1)
      if (last) search.removeFilter(filterKey(last))
    }
  }

  const openAction = (label: string) => {
    const href = current && hrefOf(current)
    const look = 'rounded-lg px-5'
    // A link, so it can open in a new tab too.
    return href && !stale ? (
      <GuardedLink
        href={href}
        prefetch={false}
        onNavigate={(event) => {
          event.preventDefault()
          goTo(current, href)
        }}
        className={buttonClassName('primary', 'default', look)}
      >
        <EnterLabel>{label}</EnterLabel>
      </GuardedLink>
    ) : (
      <Button variant="primary" disabled={stale} className={look} onClick={() => { if (current) act(current) }}>
        <EnterLabel>{label}</EnterLabel>
      </Button>
    )
  }

  const nothing = phase === 'ready' && foundNothing(sections)
  const summary = summaryOf(search, nothing)
  // In place of both sides: there is nothing to list, so nothing to preview.
  const empty = nothing ? <NothingFound search={search} onCleared={() => input.current?.focus()} />
    : phase === 'idle' && !sections.length && !transcriptsLoading && !transcriptError ? (
      <EmptyPane><EmptyState size="compact" titleAs="h3" figure="typewriter" eyebrow="Search" title="Nothing to search yet" description="Once a transcript is finished, everything said in it can be found here." /></EmptyPane>
    ) : null

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <DialogContent
        aria-describedby={undefined}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          leaving.current = false
          captureFocus()
          input.current?.focus()
          input.current?.select()
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          if (!leaving.current) restoreFocus({ preventScroll: true })
        }}
        onEscapeKeyDown={(event) => { if (event.isComposing) event.preventDefault() }}
        className="top-[8vh] flex h-[min(680px,84vh)] w-[1040px] max-w-[calc(100vw-32px)] flex-col overflow-hidden p-0"
      >
        <DialogTitle className="sr-only">Search</DialogTitle>
        <div className="flex h-16 flex-none items-center gap-3 border-b border-(--border)/60 pl-5 pr-3">
          <SearchIcon className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
          <input
            ref={input}
            role="combobox"
            aria-label="Search everything said"
            aria-expanded={search.rows.length > 0}
            aria-controls={listId}
            aria-activedescendant={current ? rowId(listId, current.key) : undefined}
            autoComplete="off"
            spellCheck={false}
            maxLength={MAX_SEARCH_LENGTH}
            placeholder="Recall a decision…"
            value={search.typed}
            onChange={(event) => search.type(event.target.value)}
            onCompositionStart={() => search.setComposing(true)}
            onCompositionEnd={() => search.setComposing(false)}
            onKeyDown={onKeyDown}
            className="h-full min-w-0 flex-1 border-0 bg-transparent font-serif text-base italic text-foreground outline-none placeholder:text-muted focus:ring-0"
          />
          {(search.typed || search.filters.length > 0) && (
            <ClearButton onClick={() => {
              search.clear()
              input.current?.focus()
            }} />
          )}
          <DialogCloseButton />
        </div>
        <SearchFilters search={search} inputRef={input} />
        {/* Only what was found is announced, never the preview or each step of the search. */}
        <p role="status" className="sr-only">{phase === 'ready' ? summary.said : ''}</p>
        <div className={cn('grid min-h-0 flex-1', !empty && 'md:grid-cols-2')}>
          <div className={cn('flex min-h-0 min-w-0 flex-col', !empty && 'md:border-r md:border-border')}>
            {summary.shown && (
              <p className="flex-none px-5 pb-1 pt-3 text-xs text-muted">{summary.shown}</p>
            )}
            {empty}
            <SearchResultList
              ref={showList}
              id={listId}
              sections={sections}
              currentKey={current?.key}
              meanings={results?.answer.terms}
              details={details}
              reads={answer.reads}
              stale={stale}
              onChoose={(row) => {
                const beside = window.matchMedia('(min-width: 768px)').matches
                // A second click opens it, however long after the first, and so does one on a match picked in the preview.
                const again = row.key === current?.key
                search.choose(row.key)
                if (again || ACTS_AT_ONCE.has(row.kind) || !beside) act(row)
              }}
              onScroll={(top) => { scrolledTo.current = top }}
            />
          </div>
          {!empty && (
            <div
              className={cn('hidden min-h-0 min-w-0 overflow-y-auto transition-opacity duration-150 md:block', stale && 'opacity-45 delay-100')}
              // Following a link in the preview leaves search for that page, or for the transcript already open.
              onClickCapture={(event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
                const href = event.target instanceof Element && event.target.closest('a[href]')?.getAttribute('href')
                if (!href) return
                event.preventDefault()
                if (refuseOpening(href)) return
                leave()
                if (!openHere(href.replace(/^\/editor\//, ''), null)) follow(href)
              }}
            >
              {/* What an earlier search found is only there to look at: no link of it opens, in a new tab either. */}
              <div inert={stale}><SearchPreview row={current} search={search} details={details} /></div>
            </div>
          )}
        </div>
        <div className="hidden min-h-[61px] flex-none items-center justify-between gap-4 border-t border-border bg-subtle px-5 py-3 md:flex">
          <div className="flex items-center gap-4">
            {current && (
              <StepArrows
                previous="Previous result"
                next="Next result"
                pressed={pressed}
                onPrevious={() => search.move(-1)}
                onNext={() => search.move(1)}
                canPrevious={current !== search.rows[0]}
                canNext={current !== search.rows.at(-1)}
                keepFocus
              />
            )}
            {search.filters.length > 0 && (
              <span aria-hidden="true" className="inline-flex items-center gap-1.5 font-mono text-[11px] text-muted"><Kbd>⌫</Kbd> remove last filter</span>
            )}
          </div>
          {current && !nothing && (
            <div className="flex items-center gap-3"><PreviewActions row={current} search={search} openAction={openAction} /></div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

const NOBODY: NonNullable<Search['directory']['data']>['people'] = []

const LEFT_OUT = `Only the first ${MAX_SEARCH_TERMS} search terms were used.`

/** The line above the results, and what a screen reader hears of it. */
function summaryOf({ typed, answer: { phase, results, retry } }: Search, nothing: boolean): { shown: ReactNode; said: string } {
  if (phase === 'idle') return { shown: null, said: '' }
  if (phase === 'searching') return { shown: 'Searching…', said: '' }
  if (phase === 'spelling') return { shown: 'Checking spellings…', said: '' }
  if (phase === 'failed' || !results) return { shown: <span role="alert">That search didn’t work. <TryAgainLink onRetry={retry} /></span>, said: '' }
  const { answer, request } = results
  // What is typed now: a word past the twelfth asks nothing new, so the results were for less.
  const leftOut = leavesTermsOut(typed)
  const said = (text: string) => leftOut ? `${text}. ${LEFT_OUT}` : text
  const shown = (text: ReactNode) => leftOut ? <>{text}<span className="mt-0.5 block">{LEFT_OUT}</span></> : text
  if (nothing) return { shown: null, said: said('Nothing found') }
  if (!request.terms.length) {
    const meetings = plural(answer.transcript_count, 'meeting', 'meetings')
    return { shown: <><b className="font-semibold text-foreground">{meetings}</b>, newest first. Type to search what was said.</>, said: meetings }
  }
  if (!answer.line_count) return { shown: shown('No matches in what was said'), said: said('No matches in what was said') }
  const matches = plural(answer.line_count, 'match', 'matches')
  const where = plural(answer.transcript_count, 'transcript', 'transcripts')
  return { shown: shown(<><b className="font-semibold text-foreground">{matches}</b> in {where}</>), said: said(`${matches} in ${where}`) }
}

function NothingFound({ search, onCleared }: { search: Search; onCleared: () => void }) {
  const results = search.answer.results
  if (!results) return null
  const filtered = search.filters.length > 0
  const without = results.answer.unfiltered
  const words = results.request.terms.length > 0
  let next = 'Check the spelling, or try fewer words.'
  if (filtered) {
    next = !without?.transcript_count
      ? words && (without?.title_match || search.matchesName()) ? 'Without them, it matches a title or a name.' : 'Nothing matches without them either.'
      : words ? `Without them there ${without.line_count === 1 ? 'is' : 'are'} ${plural(without.line_count, 'match', 'matches')} in ${plural(without.transcript_count, 'transcript', 'transcripts')}.`
        : `Without them there ${without.transcript_count === 1 ? 'is' : 'are'} ${countLabel(without.transcript_count, 'meeting', 'meetings')}.`
  }
  if (leavesTermsOut(search.typed)) next = `${LEFT_OUT} ${next}`
  return (
    <EmptyPane>
      <EmptyState
        size="compact"
        titleAs="h3"
        figure="drawer"
        eyebrow="No results"
        title={words ? `Nothing matches “${search.typed.trim()}”${filtered ? ' with these filters' : ''}` : 'No meetings match these filters'}
        description={next}
        action={filtered ? { label: 'Clear filters', onClick: () => { search.clearFilters(); onCleared() } } : undefined}
      />
    </EmptyPane>
  )
}

const EmptyPane = ({ children }: { children: ReactNode }) => (
  <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto px-8 py-6 [overflow-wrap:anywhere]">{children}</div>
)
