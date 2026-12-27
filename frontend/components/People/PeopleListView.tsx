'use client'

import { useCallback, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { Building2, Plus } from 'lucide-react'
import { EmptyState } from '@/components/EmptyState'
import { ErrorFallback } from '@/components/ErrorFallback'
import { FilterButton, FilterLabels, type FilterKind } from '@/components/FilterMenu'
import { NameDialog } from '@/components/NameDialog'
import { countLabel } from '@/components/Projects/format'
import { Button } from '@/components/ui/button'
import { LoadingStatus } from '@/components/ui/loading-status'
import { SearchField } from '@/components/ui/search-field'
import { TableSkeleton } from '@/components/ui/table'
import type { DirectoryPerson } from '@/contracts/db'
import { TEXT_LIMITS } from '@/contracts/limits'
import { filterDirectory, namesakesOf, NO_ORGANISATION, updateDirectoryPerson } from '@/core/people/directory'
import { mapPeopleWriteError } from '@/lib/people/errors'
import { usePeopleDirectoryContext } from '@/lib/people/PeopleDirectoryContext'
import { fromTranscriptId, personHref, personIdFromPathname } from '@/lib/people/routes'
import { createPerson } from '@/lib/supabase/queries'
import { randomUuid } from '@/lib/ids'
import { BackToTranscript } from './BackToTranscript'
import { ManageOrganisations } from './ManageOrganisations'
import { NEW_PERSON_ID, PeopleTable } from './PeopleTable'

const newPersonButton = () => document.getElementById(NEW_PERSON_ID)
const NOBODY: readonly DirectoryPerson[] = []

/**
 * The People directory (spec §4): a search, a filter by organisation, which
 * also shows hidden people and leads to Manage organisations, and the table. A
 * person opens as a dialog over this list, which stays as it was underneath.
 */
export function PeopleListView() {
  const router = useRouter()
  const from = fromTranscriptId(useSearchParams().get('from'))
  const openPersonId = personIdFromPathname(usePathname())
  const { directory, openedFromListRef } = usePeopleDirectoryContext()
  const [query, setQuery] = useState('')
  // Chosen organisation ids and NO_ORGANISATION; none chosen is everyone.
  const [chosen, setChosen] = useState<readonly string[]>([])
  const [showHidden, setShowHidden] = useState(false)
  const [dialog, setDialog] = useState<'create' | 'organisations' | null>(null)
  const filterButton = useRef<HTMLButtonElement>(null)
  // The id each name was sent with while the New person dialog is open, so
  // trying a name again after a lost answer can't add the person twice.
  const newPersonIdsRef = useRef(new Map<string, string>())
  const rowOpened = useCallback(() => { openedFromListRef.current = true }, [openedFromListRef])

  const people = directory.data?.people ?? NOBODY
  const organisations = directory.data?.organisations
  const hiddenCount = useMemo(() => people.filter((person) => person.hidden).length, [people])
  // A choice goes with its control: with the last hidden person, and with the last organisation.
  if (directory.data && showHidden && hiddenCount === 0) setShowHidden(false)
  if (organisations?.length === 0 && chosen.length > 0) setChosen([])
  // An organisation deleted since drops out of the choice.
  const selected = useMemo(() => chosen.filter((value) =>
    value === NO_ORGANISATION || organisations?.some((organisation) => organisation.id === value)), [chosen, organisations])
  const matching = useMemo(
    () => filterDirectory(people, { query, organisations: selected, showHidden: true }), [people, query, selected])
  const shown = useMemo(
    () => (showHidden ? matching : matching.filter((person) => !person.hidden)), [matching, showHidden])

  if (directory.loading) return <PeopleListSkeleton from={from} />

  if (!organisations) {
    return (
      <ErrorFallback
        title="We couldn't load your people"
        description="The People directory is temporarily unavailable. Try loading it again."
        primary={{ kind: 'button', label: 'Try again', onClick: directory.reload }}
        secondary={{ kind: 'link', label: 'Go home', href: '/' }}
      />
    )
  }

  const listed = showHidden ? people.length : people.length - hiddenCount
  const total = countLabel(listed, 'person', 'people')
  const hiddenMatches = matching.length - shown.length
  const kinds: FilterKind<'organisation'>[] = organisations.length === 0 ? [] : [{
    kind: 'organisation',
    label: 'Organisation',
    icon: Building2,
    choices: [
      ...organisations.map(({ id, name }) => ({ value: id, label: name })),
      { value: NO_ORGANISATION, label: 'No organisation' },
    ],
    counts: () => {
      const counts = new Map<string, number>()
      for (const { hidden, organisation_id } of people) {
        const key = organisation_id ?? NO_ORGANISATION
        if (showHidden || !hidden) counts.set(key, (counts.get(key) ?? 0) + 1)
      }
      return counts
    },
    manage: { label: 'Manage organisations…', onSelect: () => setDialog('organisations') },
  }]
  const filter = {
    kinds,
    selected: { organisation: selected },
    onChange: (_kind: 'organisation', values: readonly string[]) => setChosen(values),
    toggle: hiddenCount === 0 ? undefined : {
      label: 'Show hidden people', onLabel: 'Hidden people shown', count: hiddenCount, on: showHidden, onChange: setShowHidden,
    },
  }
  const clearFilters = () => {
    setChosen([])
    setShowHidden(false)
  }

  return (
    <div className="space-y-4">
      {/* The header above shows the same name. */}
      <h1 className="sr-only">People</h1>
      <BackToTranscript from={from} />
      {people.length === 0 ? (
        <EmptyState
          figure="rolodex"
          eyebrow="People"
          title="Room for familiar voices"
          description="Name a speaker in any transcript, or add someone here and match their voice later."
          action={{ label: 'New person', id: NEW_PERSON_ID, onClick: () => setDialog('create'), creates: true }}
        />
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 md:gap-3">
            <SearchField label="Search people or organisations" value={query} onChange={setQuery} className="min-w-0 max-w-[340px] flex-1" />
            {(kinds.length > 0 || filter.toggle) && <FilterButton {...filter} button={filterButton} />}
            {/* On a phone it has a line of its own, under the buttons. */}
            <p role="status" className="text-xs tabular-nums text-muted max-md:order-last max-md:w-full md:ml-auto">
              {shown.length === listed ? total : `${shown.length} of ${total}`}
            </p>
            <Button
              id={NEW_PERSON_ID}
              aria-label="New person"
              className="h-[34px] shrink-0 gap-1.5 px-2.5 py-0 text-[13px] max-md:ml-auto md:px-3"
              onClick={() => setDialog('create')}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span className="max-md:hidden">New person</span>
            </Button>
          </div>
          <FilterLabels {...filter} button={filterButton} onClear={clearFilters} />
          <PeopleTable
            people={shown}
            from={from}
            openPersonId={openPersonId}
            onOpen={rowOpened}
            empty={(
              <>
                <p>
                  No people match.
                  {hiddenMatches > 0 && ` ${countLabel(hiddenMatches, 'hidden person matches', 'hidden people match')}: turn on Show hidden people in the filter to see them.`}
                </p>
                <Button size="sm" className="mt-4" onClick={() => {
                  setQuery('')
                  clearFilters()
                  ;(filterButton.current ?? newPersonButton())?.focus()
                }}>
                  Clear search and filters
                </Button>
              </>
            )}
          />
        </div>
      )}

      <NameDialog
        open={dialog === 'create'}
        onOpenChange={(open) => {
          if (open) return
          newPersonIdsRef.current.clear()
          setDialog(null)
        }}
        title="New person"
        description="Add someone to your directory. Their organisation is set on their page."
        label="Name"
        maxLength={TEXT_LIMITS.speakerName}
        errorText={mapPeopleWriteError}
        returnFocus={newPersonButton}
        submitLabel={(name) => namesakesOf(people, name).length > 0 ? `Create another “${name.trim()}”` : 'Create'}
        pendingLabel="Creating…"
        onSubmit={async (name) => {
          const ids = newPersonIdsRef.current
          const id = ids.get(name) ?? randomUuid()
          ids.set(name, id)
          const person = await createPerson(name, id)
          directory.update((data) => updateDirectoryPerson(data, person))
          await directory.reload()
          openedFromListRef.current = true
          router.push(personHref(person.id, from))
        }}
      >
        {(name) => <Namesakes people={namesakesOf(people, name)} />}
      </NameDialog>

      <ManageOrganisations
        open={dialog === 'organisations'}
        onClose={() => setDialog(null)}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          // The filter goes with the last organisation.
          ;(filterButton.current ?? newPersonButton())?.focus()
        }}
      />
    </div>
  )
}

/** While the directory loads: the search and the table's shape, so little moves when they come. */
export function PeopleListSkeleton({ from = null }: { from?: string | null }) {
  return (
    <div data-testid="people-list-skeleton" className="space-y-4">
      <h1 className="sr-only">People</h1>
      <BackToTranscript from={from} />
      <LoadingStatus message="Loading people…">
        <TableSkeleton search />
      </LoadingStatus>
    </div>
  )
}

/** Existing people with the typed name, so a namesake is created knowingly (spec §4, §5). */
function Namesakes({ people }: { people: readonly DirectoryPerson[] }) {
  if (people.length === 0) return null
  return (
    <div className="rounded-sm border border-border bg-subtle px-3 py-2 text-xs text-muted">
      <p className="font-medium text-foreground">Already in your directory:</p>
      <ul className="mt-1 space-y-0.5">
        {people.map((person) => (
          <li key={person.id}>
            {[person.name, person.organisation_name, countLabel(person.transcript_count, 'transcript', 'transcripts')]
              .filter(Boolean).join(' · ')}
            {person.hidden && ' · hidden'}
          </li>
        ))}
      </ul>
    </div>
  )
}
