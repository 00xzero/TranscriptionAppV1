import { describe, expect, test } from 'vitest'
import { MAX_FILTER_CHOICES } from '@/contracts/search'
import { requestFilters, withFilter, withoutFilter, type SearchFilter } from '@/core/search/filters'
import { byNameStart, nameMatches } from '@/core/search/names'
import { searchTerms } from '@/core/search/query'

const TODAY = '2026-12-26'
const project = (id: string): SearchFilter => ({ kind: 'project', id })
const person = (id: string): SearchFilter => ({ kind: 'person', id })

describe('filters', () => {
  test('nothing chosen asks for no filter, never for an empty list', () => {
    expect(requestFilters([], TODAY)).toEqual({})
    expect(requestFilters([person('a')], TODAY)).toEqual({ person_ids: ['a'] })
  })

  test('there is one project and one date, and any number of the rest', () => {
    let filters = withFilter(withFilter([], project('a')), project('b'))
    filters = withFilter(withFilter(filters, person('x')), person('y'))
    filters = withFilter(withFilter(filters, { kind: 'date', choice: { preset: 'week' } }), { kind: 'date', choice: { preset: 'last-year' } })
    expect(requestFilters(filters, TODAY)).toEqual({ project_id: 'b', person_ids: ['x', 'y'], from: '2025-01-01', to: '2025-12-31' })
  })

  test('no more are chosen than the database takes, and one can still be taken off', () => {
    const all = Array.from({ length: MAX_FILTER_CHOICES }, (_, i) => person(`p${i}`))
    expect(withFilter(all, person('one more'))).toEqual(all)
    expect(withFilter(all, project('a'))).toHaveLength(MAX_FILTER_CHOICES + 1)
    expect(withFilter(withoutFilter(all, 'person:p0'), person('one more'))).toHaveLength(MAX_FILTER_CHOICES)
  })

  test('unnamed voices go with the last person', () => {
    const filters = [person('x'), person('y'), { kind: 'unnamed' } as const]
    expect(requestFilters(withoutFilter(filters, 'person:x'), TODAY)).toEqual({ person_ids: ['y'], include_unnamed: true })
    expect(withoutFilter(withoutFilter(filters, 'person:x'), 'person:y')).toEqual([])
  })
})

describe('names', () => {
  const match = (name: string, typed: string, spelled?: string) => {
    const terms = searchTerms(typed)
    return nameMatches(name, terms, terms.map((term) => spelled && 'word' in term
      ? { word: term.word, found: true as const, words: [spelled], spelled: true }
      : { word: typed, found: false }))
  }

  test('every word typed must start one of the name', () => {
    expect(match('Kestrel Advisory', 'kest')).toBe(true)
    expect(match('Kestrel Advisory', 'adv kestrel')).toBe(true)
    expect(match('Kestrel Advisory', 'kestrel board')).toBe(false)
    expect(match('Kestrel Advisory', 'estrel')).toBe(false)
  })

  test('a digit is a whole number in a name', () => {
    expect(match('Phase 2', 'phase 2')).toBe(true)
    expect(match('Phase 20', 'phase 2')).toBe(false)
    expect(match('Phase 20', 'phase 20')).toBe(true)
    expect(match('Phase 20', '"phase 2"')).toBe(false)
    expect(match('The Phase-2 site', '"phase 2"')).toBe(true)
  })

  test('a decimal is one number, as in the lines', () => {
    expect(match('Phase 2.5', 'phase 2')).toBe(false)
    expect(match('Phase 2', 'phase 2')).toBe(true)
    expect(match('Phase 2.5', '2.5')).toBe(true)
    expect(match('Phase 2.5', '"phase 2.5"')).toBe(true)
  })

  test('0 to 9 match as a digit or a word, whatever has been said', () => {
    expect(match('Phase Two', 'phase 2')).toBe(true)
    expect(match('Phase 2', 'phase two')).toBe(true)
    expect(match('Zero Trust', '0 trust')).toBe(true)
    expect(match('Phase Twenty', 'phase 2')).toBe(false)
    expect(match('Phase 2.5', 'phase two')).toBe(false)
  })

  test('a spelling the search settled on finds the name too', () => {
    expect(match('Kestrel Advisory', 'kestrle')).toBe(false)
    expect(match('Kestrel Advisory', 'kestrle', 'kestrel')).toBe(true)
  })

  // Capitals lower-cased one letter at a time never give the sigma that ends a word.
  test('a Greek name is found however its sigma was written', () => {
    expect(match('ΠΑΠΑΣ', 'παπας')).toBe(true)
    expect(match('Παπας', 'ΠΑΠΑΣ')).toBe(true)
    expect(match('ΠΑΠΑΣ Group', '"παπας group"')).toBe(true)
    expect(match('ΠΑΠΑΣ', 'pappas', 'παπας')).toBe(true)
  })

  test('nothing typed matches no name', () => expect(match('Kestrel', '')).toBe(false))

  test('names that start with it come first', () => {
    expect(byNameStart([{ name: 'New board' }, { name: 'Board calls' }], 'board').map(({ name }) => name)).toEqual(['Board calls', 'New board'])
  })
})
