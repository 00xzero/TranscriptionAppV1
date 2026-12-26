/** @vitest-environment node */
import { expect, test } from 'vitest'
import { calendarDay, formatDay, isMeetingDay, meetingDay, storableMeetingDate } from '@/core/transcripts/meeting-date'

const added = { meeting_date: null, created_at: '2026-10-19T23:30:00Z' }

test.each([
  ['Asia/Tokyo', '2026-10-20'],
  ['UTC', '2026-10-19'],
  ['America/Los_Angeles', '2026-10-19'],
])('without a date of its own it is the day it was added, in %s', (zone, day) => {
  expect(meetingDay(added, zone)).toBe(day)
})

test.each(['Pacific/Kiritimati', 'America/Los_Angeles'])('a day set is the same day in %s', (zone) => {
  expect(meetingDay({ ...added, meeting_date: '2026-05-06' }, zone)).toBe('2026-05-06')
  expect(formatDay('2026-05-06')).toBe('May 6, 2026')
})

test('either side of a clock change, a moment keeps its own day', () => {
  expect(calendarDay('2026-03-28T23:59:00Z', 'Europe/London')).toBe('2026-03-28')
  expect(calendarDay('2026-03-29T23:30:00Z', 'Europe/London')).toBe('2026-03-30')
})

test.each([
  ['2026-05-06', true], ['2026-05-07', false], ['1899-12-31', false], ['2026-02-30', false], ['', false], ['6 May', false],
])('%j can be a meeting day on 2026-05-06: %s', (day, allowed) => {
  expect(isMeetingDay(day, '2026-05-06')).toBe(allowed)
})

test('stores the day it already is furthest east, and none after it', () => {
  const now = Date.parse('2026-05-06T12:00:00Z')
  expect(storableMeetingDate('2026-05-07', now)).toBe('2026-05-07')
  expect(storableMeetingDate('2026-05-08', now)).toBeNull()
})
