import { describe, expect, test } from 'vitest'
import { addDays, addMonths, monthWeeks } from '@/core/calendar'

describe('calendar days', () => {
  test('cross months, years and clock changes', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-03-29', 1)).toBe('2026-03-30')
    expect(addDays('2024-03-01', -1)).toBe('2024-02-29')
  })

  test('a month away stays in that month when it is shorter', () => {
    expect(addMonths('2026-03-31', -1)).toBe('2026-02-28')
    expect(addMonths('2024-02-29', 12)).toBe('2025-02-28')
    expect(addMonths('2026-12-31', 1)).toBe('2027-01-31')
  })

  test('a month is whole weeks from Monday', () => {
    const weeks = monthWeeks('2026-05-06')
    expect(weeks[0]).toEqual([null, null, null, null, '2026-05-01', '2026-05-02', '2026-05-03'])
    expect(weeks.at(-1)).toEqual(['2026-05-25', '2026-05-26', '2026-05-27', '2026-05-28', '2026-05-29', '2026-05-30', '2026-05-31'])
    expect(monthWeeks('2021-02-10')).toHaveLength(4)
  })
})
