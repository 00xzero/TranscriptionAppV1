import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import React from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import EditorHeader from '@/app/(app)/editor/[id]/components/EditorHeader'
import { TooltipProvider } from '@/components/ui/tooltip'
import { DateFormatsProvider } from '@/lib/settings/DateFormats'
import { updatePreferences } from '@/lib/settings/preferences'
import { setTestAuth } from '../helpers/auth'

vi.mock('@/lib/auth/AuthProvider', async () => (await import('@/__tests__/helpers/auth')).authProviderMock)

const header = (props: Partial<React.ComponentProps<typeof EditorHeader>> = {}) => (
  <TooltipProvider>
    <EditorHeader
      displayTitle="engine-check"
      transcriptCreatedAt={new Date('2026-10-19T17:19:00').toISOString()}
      meetingDate={null}
      onMeetingDateChange={() => {}}
      meetingDateBlocked={false}
      transcriptDurationSecs={21}
      editingTitle={false}
      titleInput=""
      setTitleInput={() => {}}
      titleInputRef={React.createRef()}
      titleSaveError={null}
      startEditingTitle={() => {}}
      onTitleKeyDown={() => {}}
      onTitleBlur={() => {}}
      onDeleteClick={() => {}}
      onMoveClick={() => {}}
      titleBusy={false}
      {...props}
    />
  </TooltipProvider>
)
const renderHeader = (props: Parameters<typeof header>[0] = {}) => render(header(props))

describe('EditorHeader', () => {
  test('names the engine after the date and duration', () => {
    renderHeader({ engineLabel: 'Soniox v5' })

    const engine = screen.getByText('Soniox v5')
    const row = engine.parentElement!
    expect(row).toHaveTextContent(/Oct 19, 2026\s*•\s*00:00:21\s*•\s*Soniox v5/)
  })

  test('without a known engine the row is as before', () => {
    renderHeader({ engineLabel: null })

    expect(screen.queryByText('Soniox v5')).not.toBeInTheDocument()
    expect(screen.getByText('Oct 19, 2026').parentElement!.textContent).toMatch(/00:00:21$/)
  })
})

describe('the meeting date', () => {
  // The day it was added is Oct 19, 2026.
  beforeEach(() => { vi.useFakeTimers({ now: new Date('2026-12-25T12:00:00'), toFake: ['Date'] }) })
  afterEach(() => { vi.useRealTimers() })

  const openCalendar = async (props: Partial<React.ComponentProps<typeof EditorHeader>> = {}) => {
    const onMeetingDateChange = vi.fn()
    renderHeader({ onMeetingDateChange, ...props })
    await userEvent.click(screen.getByRole('button', { name: /^Meeting date/ }))
    return onMeetingDateChange
  }
  const click = (name: string | RegExp) => userEvent.click(screen.getByRole('button', { name }))

  test('is the day set', () => {
    renderHeader({ meetingDate: '2026-05-06' })
    expect(screen.getByRole('button', { name: 'Meeting date, May 6, 2026. Change' })).toBeInTheDocument()
  })

  test('is written as chosen in Settings', () => {
    localStorage.clear()
    setTestAuth({ userId: 'u1', ready: true })
    updatePreferences('u1', { dateFormat: 'day-first' })
    render(<DateFormatsProvider>{header({ meetingDate: '2026-05-06' })}</DateFormatsProvider>)
    expect(screen.getByRole('button', { name: 'Meeting date, 06/05/2026. Change' })).toBeInTheDocument()
  })

  test('is the day it was added when none is set', () => {
    renderHeader()
    expect(screen.getByRole('button', { name: 'Meeting date, Oct 19, 2026. Change' })).toBeInTheDocument()
  })

  test('opens straight on a calendar at the day shown, and picking a day sets it', async () => {
    const changed = await openCalendar()
    expect(screen.getByRole('button', { name: 'Monday, October 19, 2026' })).toHaveFocus()
    await click('Previous month')
    await click('Tuesday, September 8, 2026')
    expect(changed.mock.calls).toEqual([['2026-09-08']])
    expect(screen.queryByRole('grid')).not.toBeInTheDocument()
  })

  test('reaches a day years back through the months', async () => {
    const changed = await openCalendar()
    await click('months')
    await click('Previous year')
    await click('Previous year')
    await click('February 2024')
    await click('Thursday, February 29, 2024')
    expect(changed.mock.calls).toEqual([['2024-02-29']])
  })

  test('is set from the keyboard alone', async () => {
    const changed = await openCalendar()
    // Oct 19, the 18th, two weeks on to Nov 1, then that week's Monday.
    await userEvent.keyboard('{ArrowLeft}{ArrowDown}{ArrowDown}{Home}')
    expect(screen.getByRole('button', { name: 'Monday, October 26, 2026' })).toHaveFocus()
    await userEvent.keyboard('{PageDown}{Enter}')
    expect(changed.mock.calls).toEqual([['2026-11-26']])
  })

  test('can go back to the day it was added once one is set', async () => {
    const changed = await openCalendar({ meetingDate: '2026-05-06' })
    await click('Use the day added, Oct 19, 2026')
    expect(changed.mock.calls).toEqual([[null]])
  })

  test('picking the day already shown changes nothing', async () => {
    const changed = await openCalendar()
    expect(screen.queryByRole('button', { name: /Use the day/ })).not.toBeInTheDocument()
    await click('Monday, October 19, 2026')
    expect(changed).not.toHaveBeenCalled()
  })

  test('a day still to come can be neither picked nor reached', async () => {
    const changed = await openCalendar({ meetingDate: '2026-12-25' })
    await click('Saturday, December 26, 2026')
    await click('Next month')
    await userEvent.click(screen.getByRole('button', { name: 'Friday, December 25, 2026' }))
    expect(changed).not.toHaveBeenCalled()
  })

  test('a key that can go no further does not move the keyboard later', async () => {
    await openCalendar({ meetingDate: '2026-12-25' })
    await userEvent.keyboard('{ArrowRight}')
    await click('Previous month')
    expect(screen.getByRole('button', { name: 'Previous month' })).toHaveFocus()
  })

  test('a date from another tab leaves the keyboard on a button outside the days', async () => {
    const { rerender } = renderHeader({ meetingDate: '2026-05-06' })
    await click(/^Meeting date/)
    await click('Previous month')
    rerender(header({ meetingDate: '2026-06-07' }))
    expect(screen.getByRole('gridcell', { selected: true })).toHaveTextContent('7')
    expect(screen.getByRole('button', { name: 'Previous month' })).toHaveFocus()
  })

  test('nothing can be picked while a change is blocked', async () => {
    const changed = await openCalendar({ meetingDate: '2026-05-06', meetingDateBlocked: true })
    await click('Thursday, May 7, 2026')
    expect(changed).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: /Use the day/ })).toBeDisabled()
  })
})
