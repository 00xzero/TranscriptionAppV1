/** The filters on a search, in the order they were added, so Backspace can take off the last one. */
import type { SearchFilters } from '@/contracts/search'
import { searchedDays, type DateChoice } from './date-range'

export type SearchFilter =
  | { kind: 'project' | 'tag' | 'person' | 'organisation'; id: string }
  | { kind: 'date'; choice: DateChoice }
  // Lines of voices nobody has named, beside those of whoever is chosen.
  | { kind: 'unnamed' }

const choosesSpeaker = ({ kind }: SearchFilter) => kind === 'person' || kind === 'organisation'

export const filterKey = (filter: SearchFilter): string => ('id' in filter ? `${filter.kind}:${filter.id}` : filter.kind)

/** What a filter takes the place of: there is one project and one date, and any number of the rest. */
const slot = (filter: SearchFilter): string => (filter.kind === 'project' ? 'project' : filterKey(filter))

export function withFilter(filters: readonly SearchFilter[], added: SearchFilter): SearchFilter[] {
  return [...filters.filter((filter) => slot(filter) !== slot(added)), added]
}

/** Unnamed voices go with the last person or organisation: without one nobody is left out. */
export function keepFilters(filters: readonly SearchFilter[], keep: (filter: SearchFilter) => boolean): SearchFilter[] {
  const kept = filters.filter(keep)
  return kept.some(choosesSpeaker) ? kept : kept.filter(({ kind }) => kind !== 'unnamed')
}

export function withoutFilter(filters: readonly SearchFilter[], key: string): SearchFilter[] {
  return keepFilters(filters, (filter) => filterKey(filter) !== key)
}

const idsOf = (filters: readonly SearchFilter[], kind: SearchFilter['kind']): string[] =>
  filters.flatMap((filter) => (filter.kind === kind && 'id' in filter ? [filter.id] : []))

/** As the database takes them. A kind with nothing chosen is left out: an empty list would match nothing. */
export function requestFilters(filters: readonly SearchFilter[], today: string): SearchFilters {
  const date = filters.find((filter) => filter.kind === 'date')
  const [project] = idsOf(filters, 'project')
  const lists = {
    tag_ids: idsOf(filters, 'tag'),
    person_ids: idsOf(filters, 'person'),
    organisation_ids: idsOf(filters, 'organisation'),
  }
  return {
    ...(project ? { project_id: project } : {}),
    ...Object.fromEntries(Object.entries(lists).filter(([, ids]) => ids.length > 0)),
    ...(date ? searchedDays(date.choice, today) : {}),
    ...(filters.some(({ kind }) => kind === 'unnamed') ? { include_unnamed: true } : {}),
  }
}
