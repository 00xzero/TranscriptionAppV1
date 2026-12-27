'use client'

import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Building2, CalendarDays, Check, Folder, Folders, Plus, X } from 'lucide-react'
import { countLabel } from '@/components/Projects/format'
import { ProjectTreePicker } from '@/components/Projects/ProjectTreePicker'
import { TagChip } from '@/components/Tags/TagChip'
import { Avatar } from '@/components/ui/avatar'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { TryAgainLink } from '@/components/ui/try-again'
import { MAX_FILTER_CHOICES } from '@/contracts/search'
import { matchByName } from '@/core/names'
import { dateLabel, searchedDays } from '@/core/search/date-range'
import { filterKey, isFull, type SearchFilter } from '@/core/search/filters'
import { useListboxKeys } from '@/lib/hooks/useListboxKeys'
import { useProjectsData, useTranscriptsData } from '@/lib/projects/ProjectsProvider'
import type { Search } from '@/lib/search/useSearch'
import { useDates } from '@/lib/settings/DateFormats'
import { speakerInitials } from '@/lib/speakers/palette'
import { useTags } from '@/lib/tags/TagsProvider'
import { cn } from '@/lib/utils'
import { DateFilter } from './DateFilter'

/** A filter chip, on or off (`data-state`). */
const FILTER_CHIP = cn(
  'h-8 max-w-64 gap-1.5 rounded-full border border-border bg-control px-3 text-xs font-normal text-foreground/80',
  'hover:bg-control-hover hover:text-foreground',
  'data-[state=on]:border-trust-blue/50 data-[state=on]:bg-warm-highlight data-[state=on]:text-trust-blue',
  'dark:data-[state=on]:bg-night-border dark:data-[state=on]:text-paper'
)

const RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-trust-blue/60'
/** Above the dialog, and no taller than the room left. */
const POPOVER = 'z-[110] max-h-(--radix-popover-content-available-height) overflow-y-auto'

type Kind = 'project' | 'tag' | 'date' | 'speaker'
const ADD: readonly { kind: Kind; label: string; name: string }[] = [
  { kind: 'project', label: 'Project', name: 'Choose a project' },
  { kind: 'tag', label: 'Tag', name: 'Choose tags' },
  { kind: 'date', label: 'Date', name: 'Choose when' },
  { kind: 'speaker', label: 'Person or organisation', name: 'Choose who said it' },
]

/** The filters on the search, as chips that come off, and what adds more. */
export function SearchFilters({ search, inputRef }: { search: Search; inputRef: RefObject<HTMLInputElement | null> }) {
  const [open, setOpen] = useState<Kind | null>(null)
  const { filters } = search
  const of = (...kinds: SearchFilter['kind'][]) => filters.filter(({ kind }) => kinds.includes(kind))
  const remove = (key: string) => {
    search.removeFilter(key)
    inputRef.current?.focus()
  }
  // Any of several tags, or of several people, is enough.
  const either = (chips: SearchFilter[]) => chips.map((filter, index) => (
    <span key={filterKey(filter)} className="inline-flex min-w-0 items-center gap-1.5">
      {index > 0 && <span className="font-serif text-[13px] italic text-muted">or</span>}
      <Chip filter={filter} search={search} onRemove={remove} />
    </span>
  ))

  const body: Record<Kind, () => ReactNode> = {
    project: () => <ProjectFilter search={search} onDone={() => setOpen(null)} />,
    tag: () => <TagFilter search={search} />,
    date: () => <DateFilter search={search} onDone={() => setOpen(null)} />,
    speaker: () => <SpeakerFilter search={search} />,
  }

  return (
    <div role="group" aria-label="Filters" className="flex flex-none flex-wrap items-center gap-2 border-b border-(--border)/60 px-5 py-3">
      {either(of('project'))}
      {either(of('tag'))}
      {of('date').map((filter) => <Chip key="date" filter={filter} search={search} onRemove={remove} onChange={() => setOpen('date')} />)}
      {either(of('person', 'organisation'))}
      {of('unnamed').map((filter) => <Chip key="unnamed" filter={filter} search={search} onRemove={remove} />)}
      {ADD.map(({ kind, label, name }) => (
        // Modal, so its scroll lock sits above the dialog's: a long list scrolls with the wheel.
        <Popover key={kind} modal open={open === kind} onOpenChange={(next) => setOpen(next ? kind : null)}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className={cn(FILTER_CHIP, 'inline-flex items-center transition-colors data-[state=open]:bg-control-hover data-[state=open]:text-foreground', RING)}
            >
              <Plus className="h-3 w-3" aria-hidden="true" />{label}
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            aria-label={name}
            className={cn(POPOVER, kind === 'date' ? 'w-[430px] max-w-[92vw] p-0' : kind === 'project' ? 'w-80 p-3' : 'w-80 p-0')}
            onOpenAutoFocus={kind === 'date' ? (event) => event.preventDefault() : undefined}
            onCloseAutoFocus={(event) => {
              event.preventDefault()
              inputRef.current?.focus()
            }}
          >
            {body[kind]()}
          </PopoverContent>
        </Popover>
      ))}
    </div>
  )
}

function Chip({ filter, search, onRemove, onChange }: {
  filter: SearchFilter
  search: Search
  onRemove: (key: string) => void
  /** Opens what set it. */
  onChange?: () => void
}) {
  const { tree } = useProjectsData()
  const tags = useTags()
  const dates = useDates()
  const names = search.directory.data
  let icon: ReactNode = null
  let text: string
  let aside: string | null = null
  switch (filter.kind) {
    case 'project':
      icon = <Folder />
      text = `In ${tree.byId.get(filter.id)?.name ?? 'a project'}`
      if (filter.id === search.pageProject) aside = 'this page'
      break
    case 'tag': {
      const tag = tags.tag(filter.id)
      icon = <span className="h-2 w-2 rounded-full" style={{ backgroundColor: tag?.color }} />
      text = tag?.name ?? 'A tag'
      break
    }
    case 'person': {
      const person = names?.people.find(({ id }) => id === filter.id)
      icon = <Avatar size="sm" color={person?.preferred_color} className="h-[18px] min-w-[18px] text-[8px]">{person && speakerInitials(person.name)}</Avatar>
      text = `Said by ${person?.name ?? 'someone'}`
      break
    }
    case 'organisation':
      icon = <Building2 />
      text = `Said by ${names?.organisations.find(({ id }) => id === filter.id)?.name ?? 'an organisation'}`
      break
    case 'date':
      icon = <CalendarDays />
      text = dateLabel(filter.choice, dates.calendarDays)
      // The days it really searches, which "around" doesn't say.
      if ('around' in filter.choice && filter.choice.around) aside = dates.calendarDays(searchedDays(filter.choice, search.today))
      break
    case 'unnamed':
      text = 'Including unnamed voices'
  }
  const words = (
    <>
      <span aria-hidden="true" className="flex shrink-0 [&_svg]:h-3 [&_svg]:w-3">{icon}</span>
      <span className="truncate">{text}</span>
      {aside && <span className="shrink-0 font-mono text-[11px] text-muted">{aside}</span>}
    </>
  )
  return (
    <span data-state="on" className={cn(FILTER_CHIP, 'inline-flex min-w-0 max-w-full items-center gap-1 pr-1.5')}>
      {onChange
        ? <button type="button" aria-label={`${text}. Change`} onClick={onChange} className={cn('flex min-w-0 items-center gap-1.5 rounded-full', RING)}>{words}</button>
        : <span className="flex min-w-0 items-center gap-1.5">{words}</span>}
      <button
        type="button"
        aria-label={`Remove filter: ${text}`}
        onClick={() => onRemove(filterKey(filter))}
        className={cn('grid h-5 w-5 shrink-0 place-items-center rounded-full opacity-70 transition-opacity hover:opacity-100', RING)}
      >
        <X className="h-3 w-3" aria-hidden="true" />
      </button>
    </span>
  )
}

function ProjectFilter({ search, onDone }: { search: Search; onDone: () => void }) {
  const { tree } = useProjectsData()
  const chosen = search.filters.find(({ kind }) => kind === 'project')
  return (
    <ProjectTreePicker
      tree={tree}
      value={chosen && 'id' in chosen ? chosen.id : null}
      none={{ label: 'All projects', icon: Folders }}
      onChange={(id) => {
        search.chooseProject(id)
        onDone()
      }}
    />
  )
}

type Option = { filter: SearchFilter; name: string; section?: string; icon: ReactNode; aside?: string }

function TagFilter({ search }: { search: Search }) {
  const tags = useTags()
  const { transcripts } = useTranscriptsData()
  const listed = new Set(transcripts.filter(({ status }) => status === 'completed').map(({ id }) => id))
  return (
    <OptionPicker
      search={search}
      label="Find a tag"
      options={tags.tags.map((tag) => ({
        filter: { kind: 'tag', id: tag.id },
        name: tag.name,
        icon: <TagChip tag={tag} size="sm" />,
        aside: String(tags.countFor(tag.id, listed)),
      }))}
      showName={false}
      nothing={tags.error ? <>Tags couldn’t be loaded. <TryAgainLink onRetry={tags.reload} /></>
        : !tags.ready ? 'Loading…' : tags.tags.length ? 'No tag by that name.' : 'No tags yet. Add them on a transcript’s page.'}
      hint="Pick several to see meetings with any of them."
    />
  )
}

function SpeakerFilter({ search }: { search: Search }) {
  const { directory } = search
  const { people = [], organisations = [] } = directory.data ?? {}
  const options: Option[] = [
    ...organisations.map((organisation) => ({
      filter: { kind: 'organisation' as const, id: organisation.id },
      name: organisation.name,
      section: 'Organisations',
      icon: <Building2 className="h-4 w-4 text-muted" aria-hidden="true" />,
      aside: countLabel(organisation.person_count, 'person', 'people'),
    })),
    ...people.map((person) => ({
      filter: { kind: 'person' as const, id: person.id },
      name: person.name,
      section: 'People',
      icon: <Avatar size="sm" color={person.preferred_color} className="h-5 min-w-5">{speakerInitials(person.name)}</Avatar>,
      aside: person.organisation_name ?? undefined,
    })),
  ]
  return (
    <OptionPicker
      search={search}
      label="Find a person or organisation"
      options={options}
      nothing={directory.error ? <>People couldn’t be loaded. <TryAgainLink onRetry={directory.reload} /></>
        : directory.loading ? 'Loading…' : options.length ? 'No one by that name.' : 'Nobody is named yet. Name the voices on a transcript’s page.'}
      hint="Unnamed voices can’t be picked here. Name them in the transcript first."
    />
  )
}

/** Options to tick, any number of them. It stays open, and the list behind follows each one. */
function OptionPicker({ search, label, options, nothing, hint, showName = true }: {
  search: Search
  label: string
  options: readonly Option[]
  nothing: ReactNode
  hint: string
  showName?: boolean
}) {
  const id = useId()
  const [query, setQuery] = useState('')
  const matching = matchByName(options, query)
  const keys = useListboxKeys(matching, ({ filter }) => search.toggleFilter(filter))
  const on = new Set(search.filters.map(filterKey))
  const full = (['tag', 'person', 'organisation'] as const).some((kind) => options.some(({ filter }) => filter.kind === kind) && isFull(search.filters, kind))
  const optionId = (option: Option) => `${id}-${filterKey(option.filter)}`
  // The arrow keys can go past the end of what shows. The pointer is always on something that does.
  const highlightedId = keys.highlighted && optionId(keys.highlighted)
  const byKeyboard = useRef(false)
  useEffect(() => {
    if (byKeyboard.current && highlightedId) document.getElementById(highlightedId)?.scrollIntoView({ block: 'nearest' })
    byKeyboard.current = false
  }, [highlightedId])

  return (
    <>
      <div className="rounded-t-lg border-b border-border bg-subtle p-2.5">
        <input
          autoFocus
          role="combobox"
          aria-label={label}
          aria-expanded
          aria-controls={id}
          aria-activedescendant={highlightedId}
          placeholder={`${label}…`}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            keys.reset()
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            byKeyboard.current = event.key === 'ArrowDown' || event.key === 'ArrowUp'
            keys.onKeyDown(event)
          }}
          className="h-6 w-full bg-transparent px-0.5 font-sans text-[13px] pointer-coarse:text-base text-foreground outline-none placeholder:text-muted"
        />
      </div>
      <div id={id} role="listbox" aria-label={label} aria-multiselectable className="max-h-64 overflow-y-auto p-1.5">
        {matching.length === 0 && <p className="px-2.5 py-3 text-[13px] text-muted">{nothing}</p>}
        {matching.map((option, index) => {
          const chosen = on.has(filterKey(option.filter))
          return (
            <div key={filterKey(option.filter)} role="presentation">
              {option.section && option.section !== matching[index - 1]?.section && (
                <p role="presentation" className="px-2.5 pb-1 pt-2.5 font-mono text-[11px] uppercase tracking-wider text-muted">{option.section}</p>
              )}
              <div
                id={optionId(option)}
                role="option"
                aria-label={option.name}
                aria-selected={chosen}
                onMouseDown={(event) => event.preventDefault()}
                onMouseMove={() => { if (keys.highlighted !== option) keys.point(option) }}
                onClick={() => search.toggleFilter(option.filter)}
                className={cn('flex cursor-pointer items-center gap-2 rounded-md px-2 h-[34px] text-[13px]', option === keys.highlighted && 'bg-subtle')}
              >
                <Check aria-hidden="true" className={cn('h-3.5 w-3.5 shrink-0 text-accent dark:text-foreground', !chosen && 'invisible')} />
                {option.icon}
                <span className="min-w-0 flex-1 truncate">{showName && option.name}</span>
                {option.aside && <span className="max-w-[45%] shrink-0 truncate font-mono text-[11px] text-muted">{option.aside}</span>}
              </div>
            </div>
          )
        })}
      </div>
      <p className="border-t border-border px-4 py-2.5 text-xs text-muted">{full ? `That is as many as one search takes: ${MAX_FILTER_CHOICES} of a kind.` : hint}</p>
    </>
  )
}
