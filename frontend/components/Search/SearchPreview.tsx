'use client'

import { useEffect, useRef, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, CornerDownLeft } from 'lucide-react'
import type { SearchLine, SearchMeaning } from '@/contracts/search'
import { branchIds, pathLabel } from '@/core/projects/tree'
import { countLabel, formatDuration } from '@/components/Projects/format'
import { formatPeopleDate } from '@/components/People/format'
import { TagChipList } from '@/components/Tags/TagChip'
import { Button } from '@/components/ui/button'
import { TryAgainLink } from '@/components/ui/try-again'
import { useProjectsData, useTranscriptsData } from '@/lib/projects/ProjectsProvider'
import { useTags } from '@/lib/tags/TagsProvider'
import { knownLines, type RowTranscript, type SearchRow } from '@/lib/search/rows'
import { useLinesAround } from '@/lib/search/useLinesAround'
import type { Search } from '@/lib/search/useSearch'
import { cn, formatClockTime } from '@/lib/utils'
import { MarkedText, SpeakerFace } from './parts'
import type { SearchDetails } from './useSearchDetails'

const NO_MEANINGS: readonly SearchMeaning[] = []

type PreviewProps = {
  search: Search
  details: SearchDetails
  /** What opens the row: a link, or a button where it opens nothing of its own. */
  openAction: (label: string) => ReactNode
}

/** The chosen row, closer up. Pointless to a screen reader moving through the list, so it isn't announced. */
export function SearchPreview({ row, ...props }: PreviewProps & { row: SearchRow | undefined }) {
  if (!row) return <p className="m-auto max-w-[30ch] py-10 text-center font-serif text-base italic text-muted">Nothing to preview.</p>
  switch (row.kind) {
    case 'line': return <LinePreview key={row.key} row={row} {...props} />
    case 'group':
    case 'more-lines': return <MatchesPreview key={row.transcript.id} transcript={row.transcript} {...props} />
    case 'transcript': return <VoicesPreview transcript={row.transcript} {...props} />
    case 'project': return <ProjectPreview project={row.project} {...props} />
    case 'person': return <PersonPreview person={row.person} {...props} />
    case 'organisation': return <OrganisationPreview organisation={row.organisation} {...props} />
    case 'recent':
      return <Preview eyebrow="Recent search" title={row.typed} actions={props.openAction('Search again')} />
    case 'more-transcripts':
      return <Preview eyebrow="Results" title="There are more transcripts" actions={props.openAction('Show more')} />
    case 'unnamed':
      return (
        <Preview eyebrow="Unnamed voices" title="Lines from voices nobody has named yet" actions={props.openAction('Show them')}>
          <Hint>
            They may be the person you picked, but the transcript still calls them “Speaker 2” or similar. Name the
            voice in the transcript, and searches will find it from then on.
          </Hint>
        </Preview>
      )
  }
}

function Preview({ eyebrow, title, about, extra, actions, children }: {
  eyebrow: string
  title: string
  about?: string
  extra?: ReactNode
  actions: ReactNode
  children?: ReactNode
}) {
  return (
    <>
      <div className="flex-1 px-6 pb-4 pt-[22px]">
        <p className="font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-muted">{eyebrow}</p>
        <h3 className="mb-1 mt-1.5 text-balance font-serif text-[22px] leading-tight [overflow-wrap:anywhere]">{title}</h3>
        {about && <p className="font-mono text-[11px] text-muted">{about}</p>}
        {extra}
        {children}
      </div>
      {/* Always in reach, however long the preview. */}
      <div className="sticky bottom-0 flex flex-wrap gap-2 border-t border-border bg-surface px-6 pb-3.5 pt-3">{actions}</div>
    </>
  )
}

const Hint = ({ children }: { children: ReactNode }) => <p className="mt-3 max-w-[46ch] text-[13px] leading-normal text-muted">{children}</p>
const Label = ({ children }: { children: ReactNode }) => <p className="font-mono text-[11px] text-muted">{children}</p>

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

function LinePreview({ row, search, details, openAction }: PreviewProps & { row: Extract<SearchRow, { kind: 'line' }> }) {
  const { transcript, line } = row
  const meanings = search.answer.results?.answer.terms ?? NO_MEANINGS
  const { known, at, failed } = useMatchesOf(search, transcript, line.id)
  const around = useLinesAround(transcript.id, line)
  const speakerOf = details.speakersIn(transcript.id)
  const count = transcript.line_count
  const focal = useRef<HTMLDivElement>(null)
  useEffect(() => { focal.current?.scrollIntoView({ block: 'nearest' }) }, [around.state])

  const step = (by: -1 | 1) => {
    const label = by < 0 ? 'Previous match' : 'Next match'
    const Icon = by < 0 ? ChevronLeft : ChevronRight
    const off = search.stale || at < 0 || (by < 0 ? at === 0 : at >= count - 1)
    return (
      <button
        type="button"
        aria-label={label}
        // Not `disabled`, which would drop the keyboard's place on reaching the end.
        aria-disabled={off || undefined}
        onClick={() => { if (!off) void search.stepLine(row, by) }}
        className={cn(
          'grid h-6 w-[26px] place-items-center rounded-md border border-border',
          off ? 'cursor-default opacity-35' : 'hover:bg-subtle hover:text-foreground',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60'
        )}
      >
        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    )
  }

  // The line is in the results already, so it is there while its neighbours load.
  const lines: readonly SearchLine[] = around.state === 'ready' ? around.lines : [line]
  return (
    <Preview eyebrow="What was said" {...useTranscriptHead(transcript, details)} actions={openAction(`Open at ${formatClockTime(line.start_ms / 1000)}`)}>
      <div className="mb-2 mt-4 flex items-center justify-between gap-2 text-muted">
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
      <div className="grid gap-0.5 border-t border-border pt-2.5">
        {around.state === 'loading' && <LineSkeleton />}
        {around.state === 'gone' ? (
          <p className="py-2 text-[13px] text-muted">This line has changed since the search. Search again to find it.</p>
        ) : lines.map((each) => {
          const speaker = speakerOf(each.speaker_id)
          const isFocal = each.id === line.id
          return (
            <div
              key={each.id}
              ref={isFocal ? focal : undefined}
              className={cn('flex gap-2.5 rounded-lg px-2.5 py-2', isFocal ? 'bg-accent/15 dark:bg-accent/30' : 'text-muted')}
            >
              <SpeakerFace speaker={speaker} />
              <div className="min-w-0 flex-1">
                <p className="mb-1 flex items-baseline gap-2 text-xs font-medium">
                  <span className="truncate">{speaker.label}</span>
                  <span className="shrink-0 font-mono text-[11px] font-normal text-muted">{formatClockTime(each.start_ms / 1000)}</span>
                </p>
                <p className="text-sm leading-normal [overflow-wrap:anywhere]"><MarkedText text={each.text} meanings={meanings} /></p>
              </div>
            </div>
          )
        })}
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
function MatchesPreview({ transcript, search, details, openAction }: PreviewProps & { transcript: Extract<SearchRow, { kind: 'group' }>['transcript'] }) {
  const meanings = search.answer.results?.answer.terms ?? NO_MEANINGS
  const { known, failed } = useMatchesOf(search, transcript)
  const speakerOf = details.speakersIn(transcript.id)
  const left = transcript.line_count - known.length
  return (
    <Preview eyebrow="Transcript" {...useTranscriptHead(transcript, details)} actions={openAction('Open transcript')}>
      <div className="mb-1 mt-4 border-b border-border pb-2"><Label>{countLabel(transcript.line_count, 'match', 'matches')}, in order</Label></div>
      {known.map((line) => (
        <button
          key={line.id}
          type="button"
          disabled={search.stale}
          onClick={() => search.chooseLine(transcript.id, line.id)}
          className="flex w-full items-start gap-2.5 rounded-lg px-2 py-2 text-left hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60"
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

/** A transcript without matching lines to show: who spoke in it, where the answer says. */
function VoicesPreview({ transcript, details, openAction }: PreviewProps & { transcript: RowTranscript }) {
  const voices = details.voicesOf(transcript.id)
  const speakerOf = details.speakersIn(transcript.id)
  const most = Math.max(1, ...voices.map(({ talk_ms }) => talk_ms))
  return (
    <Preview eyebrow="Transcript" {...useTranscriptHead(transcript, details)} actions={openAction('Open transcript')}>
      {voices.length > 0 && (
        <>
          <div className="mb-3 mt-5"><Label>Who spoke</Label></div>
          <ul className="grid gap-2">
            {voices.map((voice) => {
              const speaker = speakerOf(voice.id)
              return (
                <li key={voice.id} className={cn('grid grid-cols-[20px_minmax(0,120px)_1fr_auto] items-center gap-2.5 text-[13px]', !details.isAskedFor(voice) && 'opacity-60')}>
                  <SpeakerFace speaker={speaker} />
                  <span className="truncate">{speaker.label}</span>
                  <span aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-subtle">
                    <span className="block h-full rounded-full bg-accent" style={{ width: `${(voice.talk_ms / most) * 100}%` }} />
                  </span>
                  <span className="min-w-14 text-right font-mono text-[11px] text-muted">{formatDuration(voice.talk_ms / 1000)}</span>
                </li>
              )
            })}
          </ul>
        </>
      )}
    </Preview>
  )
}

const FIRST_FEW = 5

function ProjectPreview({ project, search, details, openAction }: PreviewProps & { project: Extract<SearchRow, { kind: 'project' }>['project'] }) {
  const { tree } = useProjectsData()
  const { transcripts } = useTranscriptsData()
  const inside = new Set(branchIds(tree, project.id))
  const held = transcripts.filter(({ project_id }) => project_id !== null && inside.has(project_id))
  return (
    <Preview
      eyebrow="Project"
      title={project.name}
      about={[project.parent_id && pathLabel(tree, project.id), countLabel(held.length, 'transcript', 'transcripts')].filter(Boolean).join(' · ')}
      actions={(
        <>
          {openAction('Open project')}
          <Button className="rounded-lg" onClick={() => search.narrowTo({ kind: 'project', id: project.id })}>Search in this project</Button>
        </>
      )}
    >
      {held.length > 0 && (
        <ul className="mt-4 grid gap-3 border-t border-border pt-3.5">
          {held.slice(0, FIRST_FEW).map((transcript) => (
            <li key={transcript.id} className="min-w-0">
              <p className="truncate text-sm">{transcript.title || 'Untitled'}</p>
              <p className="truncate font-mono text-[11px] text-muted">{details.about(transcript)}</p>
            </li>
          ))}
        </ul>
      )}
    </Preview>
  )
}

function PersonPreview({ person, search, openAction }: PreviewProps & { person: Extract<SearchRow, { kind: 'person' }>['person'] }) {
  return (
    <Preview
      eyebrow="Person"
      title={person.name}
      about={[
        person.organisation_name,
        countLabel(person.transcript_count, 'transcript', 'transcripts'),
        person.last_seen_at && `last seen ${formatPeopleDate(person.last_seen_at)}`,
      ].filter(Boolean).join(' · ')}
      actions={(
        <>
          {openAction('Open person')}
          <Button className="rounded-lg" onClick={() => search.narrowTo({ kind: 'person', id: person.id })}>What they said</Button>
        </>
      )}
    />
  )
}

function OrganisationPreview({ organisation, search, openAction }: PreviewProps & { organisation: Extract<SearchRow, { kind: 'organisation' }>['organisation'] }) {
  const people = (search.directory.data?.people ?? []).filter(({ organisation_id }) => organisation_id === organisation.id)
  return (
    <Preview
      eyebrow="Organisation"
      title={organisation.name}
      about={countLabel(organisation.person_count, 'person', 'people')}
      actions={openAction('What they said')}
    >
      {people.length > 0 && <Hint>{people.map(({ name }) => name).join(', ')}</Hint>}
    </Preview>
  )
}
