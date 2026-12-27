import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { TooltipProvider } from '@/components/ui/tooltip'
import { PersonRow } from '@/components/People/PersonRow'
import { fitColumns } from '@/components/TranscriptTable/fit'
import { TranscriptTableRow } from '@/components/TranscriptTable/TranscriptTableRow'
import { makeTranscript } from '@/__tests__/projects/fixtures'
import { writeDate, writeTime } from '@/core/dates/write'
import { DateFormatsProvider, dateWriter } from '@/lib/settings/DateFormats'
import { updatePreferences } from '@/lib/settings/preferences'
import { setTestAuth, testUser } from '@/__tests__/helpers/auth'

vi.mock('@/lib/auth/AuthProvider', async () => (await import('@/__tests__/helpers/auth')).authProviderMock)
vi.mock('@/lib/recording/guardedNavigation', () => ({ GuardedLink: 'a' }))

// Built from parts, so it is this moment wherever the test runs.
const moment = new Date(2026, 2, 5, 14, 7, 9)
const iso = moment.toISOString()

describe('dates and times', () => {
  beforeEach(() => localStorage.clear())

  it('are written as chosen, with the day and month never swapped', () => {
    expect(writeDate(moment, 'day-first')).toBe('05/03/2026')
    expect(writeDate(moment, 'month-first')).toBe('03/05/2026')
    expect(writeDate(moment, 'iso')).toBe('2026-03-05')
    expect(writeTime(moment, '24-hour')).toBe('14:07')
    expect(writeTime(moment, '12-hour')).toMatch(/^2:07\s?pm$/i)
    const midnight = new Date(2026, 2, 5, 0, 5)
    expect(writeTime(midnight, '24-hour')).toBe('00:05')
    expect(writeTime(midnight, '12-hour')).toMatch(/^12:05\s?am$/i)
  })

  it('stay as each place wrote them until something is chosen', () => {
    const automatic = dateWriter('automatic', 'automatic')
    expect(automatic.moment(iso)).toBe(moment.toLocaleString())
    expect(automatic.day(iso, () => 'its own words')).toBe('its own words')
    expect(automatic.calendarDay('2026-03-05')).toBe('Mar 5, 2026')
  })

  it('are written for a meeting’s day too, and for a run of days', () => {
    const chosen = dateWriter('day-first', 'automatic')
    expect(chosen.calendarDay('2026-03-05')).toBe('05/03/2026')
    expect(chosen.calendarDays({ from: '2026-03-05', to: '2026-04-20' })).toBe('05/03/2026 – 20/04/2026')
    expect(chosen.calendarDays({ from: '2026-04-01', to: '2026-04-30' })).toBe('April 2026')
    expect(dateWriter('month-first', 'automatic').calendarDay('2026-03-05')).toBe('03/05/2026')
    expect(dateWriter('iso', 'automatic').calendarDay('2026-03-05')).toBe('2026-03-05')
  })

  it('can have only one of the two chosen', () => {
    expect(dateWriter('iso', 'automatic').moment(iso)).toBe(`2026-03-05, ${moment.toLocaleTimeString()}`)
    expect(dateWriter('automatic', '24-hour').moment(iso)).toBe(`${moment.toLocaleDateString()}, 14:07`)
  })

  it('change on the page as soon as they are chosen', () => {
    setTestAuth({ userId: 'date-person', user: testUser({}), ready: true })
    render(
      <TooltipProvider><DateFormatsProvider>
        <TranscriptTableRow
          transcript={makeTranscript({ created_at: iso })} tags={[]} projectName={undefined} projectPath={undefined}
          fit={fitColumns(1200, ['date'])} starting={false} deleting={false} onStart={vi.fn()} onMove={vi.fn()} onExport={vi.fn()} onDelete={vi.fn()}
        />
        <PersonRow person={{ id: 'p1', name: 'Priya', preferred_color: null, organisation_name: null, hidden: false, transcript_count: 1, last_meeting_date: null, last_undated_at: iso } as never} href="/people/p1" onOpen={vi.fn()} />
      </DateFormatsProvider></TooltipProvider>
    )
    act(() => { updatePreferences('date-person', { dateFormat: 'month-first', timeFormat: '24-hour' }) })
    expect(screen.getByText('03/05/2026')).toBeVisible()
    expect(screen.getByText('Last seen 03/05/2026')).toBeVisible()
  })
})
