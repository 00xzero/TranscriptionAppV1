import { describe, expect, test } from 'vitest'
import { chosenDays, dateLabel, formatDays, isWholeMonths, monthRange, searchedDays } from '@/core/search/date-range'

const TODAY = '2026-12-26'
/** The dash is set between thin spaces, which are nobody's business here. */
const plain = (text: string) => text.replace(/\s/gu, ' ')

describe('ready-made ranges', () => {
  test.each([
    ['week', '2026-12-20', TODAY],
    ['month', '2026-11-27', TODAY],
    ['quarter', '2026-09-27', TODAY],
    ['this-year', '2026-01-01', TODAY],
    ['last-year', '2025-01-01', '2025-12-31'],
  ] as const)('%s', (preset, from, to) => {
    expect(searchedDays({ preset }, TODAY)).toEqual({ from, to })
  })

  test('hold as many days across a clock change', () => {
    // Clocks went forward on 29 March and back on 25 October 2026.
    expect(chosenDays({ preset: 'week' }, '2026-03-31')).toEqual({ from: '2026-03-25', to: '2026-03-31' })
    expect(chosenDays({ preset: 'week' }, '2026-10-27')).toEqual({ from: '2026-10-21', to: '2026-10-27' })
  })
})

describe('give or take two weeks', () => {
  test('adds fourteen days at each end', () => {
    expect(searchedDays({ from: '2026-04-01', to: '2026-04-30', around: true }, TODAY)).toEqual({ from: '2026-03-18', to: '2026-05-14' })
  })

  test('says no day that is still to come', () => {
    expect(searchedDays({ from: '2026-12-20', to: '2026-12-20', around: true }, TODAY)).toEqual({ from: '2026-12-06', to: TODAY })
    // This month still runs to its own end, as it does without the two weeks.
    expect(searchedDays({ ...monthRange(TODAY.slice(0, 7)), around: true }, TODAY).to).toBe(monthRange(TODAY.slice(0, 7)).to)
  })
})

test('a month runs to its own last day', () => {
  expect(monthRange('2024-02')).toEqual({ from: '2024-02-01', to: '2024-02-29' })
  expect(isWholeMonths({ from: '2026-03-01', to: '2026-05-31' })).toBe(true)
  expect(isWholeMonths({ from: '2026-03-01', to: '2026-05-30' })).toBe(false)
  expect(isWholeMonths({ from: '2026-03-02', to: '2026-05-31' })).toBe(false)
})

test('days are said briefly', () => {
  expect(plain(formatDays({ from: '2026-04-03', to: '2026-04-03' }))).toBe('Apr 3, 2026')
  expect(plain(formatDays({ from: '2026-04-03', to: '2026-04-20' }))).toBe('Apr 3 – 20, 2026')
  expect(plain(formatDays({ from: '2026-04-01', to: '2026-04-30' }))).toBe('April 2026')
  expect(plain(formatDays({ from: '2026-03-01', to: '2026-05-31' }))).toBe('Mar – May 2026')
  expect(dateLabel({ from: '2026-04-01', to: '2026-04-30', around: true })).toBe('Around April 2026')
  expect(dateLabel({ preset: 'month' })).toBe('Last 30 days')
})
