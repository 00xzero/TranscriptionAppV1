'use client'

import { useCallback, useEffect, useRef, type ReactNode, type Ref } from 'react'
import { ChevronLeft, ChevronRight, CornerDownLeft } from 'lucide-react'
import type { SearchLine, SearchMeaning } from '@/contracts/search'
import { appearanceTotals } from '@/core/people/directory'
import { branchIds, pathLabel } from '@/core/projects/tree'
import { AppearanceList } from '@/components/People/AppearanceList'
import { PersonHeading } from '@/components/People/PersonHeading'
import { PersonRow } from '@/components/People/PersonRow'
import { formatPeopleDate, formatShare } from '@/components/People/format'
import { countLabel, formatDuration, transcriptProjectLabel } from '@/components/Projects/format'
import { CompactTranscriptRow, ProjectList } from '@/components/Projects/ProjectList'
import { TagChipList } from '@/components/Tags/TagChip'
import { Button } from '@/components/ui/button'
import { resultClassName } from '@/components/ui/found'
import { IconButton } from '@/components/ui/icon-button'
import { TryAgainLink } from '@/components/ui/try-again'
import { personHref } from '@/lib/people/routes'
import { usePersonAppearances } from '@/lib/people/usePeopleData'
import { useProjectsData, useTranscriptsData } from '@/lib/projects/ProjectsProvider'
import { fetchLinesAround, fetchTranscriptOpening } from '@/lib/supabase/queries'
import { useTags } from '@/lib/tags/TagsProvider'
import { knownLines, type RowTranscript, type SearchRow } from '@/lib/search/rows'
import { useSettledRead } from '@/lib/search/useSettledRead'
import type { Search } from '@/lib/search/useSearch'
import { useDates } from '@/lib/settings/DateFormats'
import type { SpeakerDisplay } from '@/lib/speakers/display'
import { cn, formatClockTime } from '@/lib/utils'
import { MarkedText, SpeakerFace } from './parts'
import type { SearchDetails } from './useSearchDetails'

const NO_MEANINGS: readonly SearchMeaning[] = []

type PreviewProps = {
  search: Search
  details: SearchDetails
}

/** The chosen row, closer up. Pointless to a screen reader moving through the list, so it isn't announced. */
export function SearchPreview({ row, ...props }: PreviewProps & { row: SearchRow | undefined }) {
  switch (row?.kind) {
    case undefined: return null
    // The same one for each line of a transcript, so the button stepping through them keeps the focus.
    case 'line': return <LinePreview key={row.transcript.id} row={row} {...props} />
    case 'group':
    case 'more-lines': return <MatchesPreview key={row.transcript.id} transcript={row.transcript} {...props} />
    case 'transcript': {
      // Found by its title, and by what was said in it too.
      const said = props.search.answer.results?.answer.transcripts.find(({ id, line_count }) => id === row.transcript.id && line_count > 0)
      return said
        ? <MatchesPreview key={said.id} transcript={said} {...props} />
        : <TranscriptPreview key={row.transcript.id} transcript={row.transcript} {...props} />
    }
    case 'project': return <ProjectPreview project={row.project} {...props} />
    case 'person': return <PersonPreview key={row.person.id} person={row.person} />
    case 'organisation': return <OrganisationPreview organisation={row.organisation} {...props} />
    case 'recent': return <Preview title={row.typed} about="Recent search" />
    case 'more-transcripts': return <Preview title="There are more transcripts" />
    case 'unnamed':
      return (
        <Preview title="Lines from voices nobody has named yet" about="Unnamed voices">
          <Hint>
            They may be the person you picked, but the transcript still calls them “Speaker 2” or similar. Name the
            voice in the transcript, and searches will find it from then on.
          </Hint>
        </Preview>
      )
  }
}

/** What can be done with the chosen row, for the dialog's footer. The main one, which Enter does too, is last. */
export function PreviewActions({ row, search, openAction }: {
  row: SearchRow
  search: Search
  /** What opens the row: a link, or a button where it opens nothing of its own. */
  openAction: (label: string) => ReactNode
}) {
  switch (row.kind) {
    case 'line': return openAction(`Open at ${formatClockTime(row.line.start_ms / 1000)}`)
    case 'group':
    case 'transcript': return openAction('Open transcript')
    case 'more-lines': return openAction('Show more')
    case 'project':
      return (
        <>
          <Button className="rounded-lg" disabled={search.stale} onClick={() => search.narrowTo({ kind: 'project', id: row.project.id })}>Search in this project</Button>
          {openAction('Open project')}
        </>
      )
    case 'person':
      return (
        <>
          <Button className="rounded-lg" disabled={search.stale} onClick={() => search.narrowTo({ kind: 'person', id: row.person.id })}>What they said</Button>
          {openAction('Open person')}
        </>
      )
    case 'organisation': return openAction('What they said')
    case 'recent': return openAction('Search again')
    case 'more-transcripts': return openAction('Show more')
    case 'unnamed': return openAction('Show them')
  }
}

/** Laid out as the app's other dialogs are: a serif title over a line of figures. */
function Preview({ title, about, extra, children }: {
  title: string
  about?: string
  extra?: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="px-5 pb-5 pt-4">
      <h3 className="text-balance font-serif text-2xl italic leading-tight text-foreground [overflow-wrap:anywhere]">{title}</h3>
      {about && <p className="mt-1 font-mono text-xs text-muted">{about}</p>}
      {extra}
      {children}
    </div>
  )
}

const Hint = ({ children }: { children: ReactNode }) => <p className="mt-3 max-w-[46ch] text-sm text-muted">{children}</p>
const Label = ({ children }: { children: ReactNode }) => <p className="font-mono text-[11px] uppercase tracking-wider text-muted">{children}</p>

/** The words on a button that Enter presses too. */
export function EnterLabel({ children }: { children: ReactNode }) {
  return <>{children}<CornerDownLeft className="ml-2 h-3.5 w-3.5 opacity-70" aria-hidden="true" /></>
}

function useTranscriptHead(transcript: RowTranscript, details: SearchDetails) {
  const tags = useTags().tagsOf(transcript.id)
  return {
    title: transcript.title || 'Untitled',
    about: details.about(transcript),
    extra: tags.length > 0 && <TagChipList tags={tags} max={6} className="mt-2.5" />,
  }
}

/** Reads a transcript's matching lines, in order, until `lineId` is among them; its first hundred without one. */
function useMatchesOf(search: Search, transcript: Extract<SearchRow, { kind: 'line' }>['transcript'], lineId?: string) {
  const { results, reads, readLines } = search.answer
  const known = results ? knownLines(results, transcript) : []
  const at = lineId === undefined ? -1 : known.findIndex(({ id }) => id === lineId)
  const enough = lineId === undefined ? known.length > 0 : at >= 0
  const wanted = !search.stale && !enough && known.length < transcript.line_count && !reads[transcript.id]
  const transcriptId = transcript.id
  useEffect(() => {
    if (!wanted) return
    // The arrow keys can pass over many rows on the way to one.
    const timer = setTimeout(() => { void readLines(transcriptId) }, 120)
    return () => clearTimeout(timer)
  }, [known.length, readLines, transcriptId, wanted])
  return { known, at, failed: reads[transcript.id] === 'failed' }
}

function LinePreview({ row, search, details }: PreviewProps & { row: Extract<SearchRow, { kind: 'line' }> }) {
  const { transcript, line } = row
  const meanings = search.answer.results?.answer.terms ?? NO_MEANINGS
  const { known, at, failed } = useMatchesOf(search, transcript, line.id)
  const { id, start_ms } = line
  const around = useSettledRead(useCallback((signal) => fetchLinesAround(transcript.id, { id, start_ms }, signal), [id, start_ms, transcript.id]))
  // Null: it is no longer there.
  const gone = around.state === 'ready' && !around.value
  const speakerOf = details.speakersIn(transcript.id)
  const count = transcript.line_count
  const focal = useRef<HTMLDivElement>(null)
  useEffect(() => { focal.current?.scrollIntoView({ block: 'nearest' }) }, [around.state])

  const step = (by: -1 | 1) => {
    const label = by < 0 ? 'Previous match' : 'Next match'
    const Icon = by < 0 ? ChevronLeft : ChevronRight
    const off = search.stale || at < 0 || (by < 0 ? at === 0 : at >= count - 1)
    return (
      <IconButton
        label={label}
        // Not `disabled`, which would drop the keyboard's place on reaching the end.
        aria-disabled={off || undefined}
        onClick={() => { if (!off) void search.stepLine(row, by) }}
        icon={<Icon className="h-4 w-4" aria-hidden="true" />}
      />
    )
  }

  // The line is in the results already, so it is there while its neighbours load.
  const lines: readonly SearchLine[] = around.state === 'ready' && around.value ? around.value : [line]
  return (
    <Preview {...useTranscriptHead(transcript, details)}>
      <div className="mb-2 mt-4 flex min-h-[30px] items-center justify-between gap-2">
        <Label>
          {at >= 0 || known.length >= count
            ? `Match ${Math.max(at, 0) + 1} of ${count} in this meeting`
            : `${countLabel(count, 'match', 'matches')} in this meeting`}
        </Label>
        {count > 1 && <span className="flex gap-1">{step(-1)}{step(1)}</span>}
      </div>
      {failed && (
        <p className="mb-2 text-[13px] text-muted">
          The other matches couldn’t be loaded. <TryAgainLink onRetry={() => search.answer.readLines(transcript.id)} />
        </p>
      )}
      <div className="grid gap-1 border-t border-border pt-3">
        {around.state === 'loading' && <LineSkeleton />}
        {gone ? (
          <p className="py-2 text-[13px] text-muted">This line has changed since the search. Search again to find it.</p>
        ) : lines.map((each) => (
          <SaidLine
            key={each.id}
            ref={each.id === line.id ? focal : undefined}
            line={each}
            speaker={speakerOf(each.speaker_id)}
            meanings={meanings}
            focal={each.id === line.id}
          />
        ))}
        {around.state === 'loading' && <LineSkeleton />}
        {around.state === 'failed' && (
          <p className="px-2.5 py-2 text-[13px] text-muted">
            The lines around it couldn’t be loaded. <TryAgainLink onRetry={around.retry} />
          </p>
        )}
      </div>
    </Preview>
  )
}

/** A line as it reads in the transcript: who, when and what. */
function SaidLine({ line, speaker, meanings = NO_MEANINGS, focal = false, ref }: {
  line: SearchLine
  speaker: SpeakerDisplay
  meanings?: readonly SearchMeaning[]
  focal?: boolean
  ref?: Ref<HTMLDivElement>
}) {
  return (
    <div ref={ref} className={cn('flex gap-2.5 px-2.5 py-2', focal ? resultClassName(true) : 'border border-transparent text-muted')}>
      <SpeakerFace speaker={speaker} />
      <div className="min-w-0 flex-1">
        <p className="mb-1 flex items-baseline gap-2 text-xs font-medium">
          <span className="truncate">{speaker.label}</span>
          <span className="shrink-0 font-mono text-[11px] font-normal text-muted">{formatClockTime(line.start_ms / 1000)}</span>
        </p>
        <p className="text-sm leading-normal [overflow-wrap:anywhere]"><MarkedText text={line.text} meanings={meanings} /></p>
      </div>
    </div>
  )
}

function LineSkeleton() {
  return (
    <div aria-hidden="true" className="flex animate-pulse gap-2.5 px-2.5 py-2 motion-reduce:animate-none">
      <span className="h-5 w-5 shrink-0 rounded-full bg-subtle" />
      <span className="grid flex-1 content-start gap-2 pt-1">
        <span className="h-2.5 w-24 rounded-sm bg-subtle" />
        <span className="h-3 w-4/5 rounded-sm bg-subtle" />
      </span>
    </div>
  )
}

/** A transcript's matching lines, to pick one from. */
function MatchesPreview({ transcript, search, details }: PreviewProps & { transcript: Extract<SearchRow, { kind: 'group' }>['transcript'] }) {
  const meanings = search.answer.results?.answer.terms ?? NO_MEANINGS
  const { known, failed } = useMatchesOf(search, transcript)
  const speakerOf = details.speakersIn(transcript.id)
  const left = transcript.line_count - known.length
  return (
    <Preview {...useTranscriptHead(transcript, details)}>
      <div className="mb-3 mt-5 border-b border-border pb-2"><Label>{countLabel(transcript.line_count, 'match', 'matches')}, in order</Label></div>
      {known.map((line) => (
        <button
          key={line.id}
          type="button"
          disabled={search.stale}
          onClick={() => search.chooseLine(transcript.id, line.id)}
          className={cn(resultClassName(false), 'flex w-full items-start gap-2.5 px-2.5 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-trust-blue/60')}
        >
          <SpeakerFace speaker={speakerOf(line.speaker_id)} />
          <span className="w-12 shrink-0 font-mono text-[11px] leading-5 tabular-nums text-muted">{formatClockTime(line.start_ms / 1000)}</span>
          <span className="line-clamp-2 min-w-0 flex-1 text-[13px] leading-5 [overflow-wrap:anywhere]"><MarkedText text={line.text} meanings={meanings} clip /></span>
        </button>
      ))}
      {failed ? (
        <Hint>These couldn’t be loaded. <TryAgainLink onRetry={() => search.answer.readLines(transcript.id)} /></Hint>
      ) : known.length === 0 ? <><LineSkeleton /><LineSkeleton /></>
        : left > 0 && <Hint>And {left.toLocaleString('en-US')} more, which the list on the left can show.</Hint>}
    </Preview>
  )
}

/** A transcript without matching lines to show: who spoke in it, and how it starts. */
function TranscriptPreview({ transcript, details }: PreviewProps & { transcript: RowTranscript }) {
  const opening = useSettledRead(useCallback((signal) => fetchTranscriptOpening(transcript.id, signal), [transcript.id]))
  const { speakers = [], lines = [] } = opening.state === 'ready' ? opening.value : {}
  const speakerOf = details.nameVoices(speakers)
  const voices = [...speakers].sort((a, b) => b.talk_ms - a.talk_ms)
  const spoken = voices.reduce((sum, { talk_ms }) => sum + talk_ms, 0)
  return (
    <Preview {...useTranscriptHead(transcript, details)}>
      {opening.state === 'failed' && <Hint>The preview couldn’t be loaded. <TryAgainLink onRetry={opening.retry} /></Hint>}
      {opening.state === 'loading' && <div className="mt-5"><LineSkeleton /><LineSkeleton /><LineSkeleton /></div>}
      {voices.length > 0 && (
        <>
          <div className="mb-3 mt-5 border-b border-border pb-2"><Label>Speakers</Label></div>
          <ul className="grid gap-2.5 px-2.5">
            {voices.map((voice) => {
              const speaker = speakerOf(voice.id)
              const share = spoken > 0 ? voice.talk_ms / spoken : 0
              return (
                <li key={voice.id} className={cn('grid grid-cols-[20px_minmax(0,140px)_1fr_auto] items-center gap-2.5 text-sm', !details.isAskedFor(voice) && 'opacity-60')}>
                  <SpeakerFace speaker={speaker} />
                  <span className="truncate">{speaker.label}</span>
                  <span aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-subtle-hover">
                    <span className="block h-full rounded-full bg-accent" style={{ width: `${share > 0 ? Math.max(share, 0.01) * 100 : 0}%` }} />
                  </span>
                  <span className="min-w-10 text-right font-mono text-[11px] tabular-nums text-muted">{formatShare(share)}</span>
                </li>
              )
            })}
          </ul>
        </>
      )}
      {lines.length > 0 && (
        <>
          <div className="mb-2 mt-6 border-b border-border pb-2"><Label>Transcript intro</Label></div>
          {lines.map((line) => <SaidLine key={line.id} line={line} speaker={speakerOf(line.speaker_id)} />)}
        </>
      )}
    </Preview>
  )
}

const FIRST_FEW = 5

function ProjectPreview({ project, details }: PreviewProps & { project: Extract<SearchRow, { kind: 'project' }>['project'] }) {
  const { tree } = useProjectsData()
  const { transcripts } = useTranscriptsData()
  const inside = new Set(branchIds(tree, project.id))
  const held = transcripts.filter(({ project_id }) => project_id !== null && inside.has(project_id))
  return (
    <Preview
      title={project.name}
      about={[
        project.parent_id && pathLabel(tree, project.id),
        countLabel(held.length, 'transcript', 'transcripts'),
        countLabel(inside.size - 1, 'nested project', 'nested projects'),
      ].filter(Boolean).join(' · ')}
    >
      {held.length > 0 && (
        <div className="mt-4">
          <ProjectList>
            {held.slice(0, FIRST_FEW).map((transcript) => (
              <CompactTranscriptRow key={transcript.id} id={transcript.id} title={transcript.title || 'Untitled'} detail={details.about(transcript)} />
            ))}
          </ProjectList>
        </div>
      )}
    </Preview>
  )
}

/** As the person's own dialog shows them. */
function PersonPreview({ person }: { person: Extract<SearchRow, { kind: 'person' }>['person'] }) {
  const { tree } = useProjectsData()
  const dates = useDates()
  const appearances = usePersonAppearances(person.id)
  const totals = appearances.data && appearanceTotals(appearances.data)
  return (
    <div className="px-5 pb-5 pt-4">
      <PersonHeading person={person} titleId="search-person" />
      {/* Holds its line while they load, so nothing below moves. */}
      <p className="mb-4 mt-3 min-h-4 font-mono text-xs text-muted">
        {totals && [
          countLabel(totals.transcripts, 'transcript', 'transcripts'),
          `${formatDuration(totals.talkMs / 1000)} speaking`,
          totals.lastSeen && `last seen ${formatPeopleDate(totals.lastSeen, dates)}`,
        ].filter(Boolean).join(' · ')}
      </p>
      <AppearanceList
        rows={appearances.data?.slice(0, FIRST_FEW) ?? null}
        error={appearances.error}
        onRetry={appearances.reload}
        empty="Not in any transcript yet."
        projectLabel={(projectId) => transcriptProjectLabel(tree, projectId)}
      />
    </div>
  )
}

function OrganisationPreview({ organisation, search }: PreviewProps & { organisation: Extract<SearchRow, { kind: 'organisation' }>['organisation'] }) {
  const people = (search.directory.data?.people ?? []).filter(({ organisation_id }) => organisation_id === organisation.id)
  return (
    <Preview title={organisation.name} about={countLabel(organisation.person_count, 'person', 'people')}>
      {people.length > 0 && (
        <div className="mt-4">
          <ProjectList>
            {people.map((person) => <PersonRow key={person.id} person={person} href={personHref(person.id, null)} onOpen={stay} />)}
          </ProjectList>
        </div>
      )}
    </Preview>
  )
}

/** The row is a link: the dialog closes on its way there. */
const stay = () => {}
