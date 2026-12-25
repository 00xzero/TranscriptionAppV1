import { describe, expect, test, vi } from 'vitest'
import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import EditorHeader from '@/app/(app)/editor/[id]/components/EditorHeader'
import { TooltipProvider } from '@/components/ui/tooltip'

function renderHeader(props: Partial<React.ComponentProps<typeof EditorHeader>> = {}) {
  return render(
    <TooltipProvider>
      <EditorHeader
        displayTitle="engine-check"
        transcriptCreatedAt="2026-10-19T17:19:00Z"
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
}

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
  const openForm = async (props: Partial<React.ComponentProps<typeof EditorHeader>> = {}) => {
    const onMeetingDateChange = vi.fn()
    renderHeader({ onMeetingDateChange, ...props })
    await userEvent.click(screen.getByRole('button', { name: /^Meeting date/ }))
    return { onMeetingDateChange, field: screen.getByLabelText('When was this meeting?') }
  }

  test('is the day set', () => {
    renderHeader({ meetingDate: '2026-05-06' })
    expect(screen.getByRole('button', { name: 'Meeting date, May 6, 2026. Change' })).toBeInTheDocument()
  })

  test('is the day it was added when none is set', () => {
    renderHeader()
    expect(screen.getByRole('button', { name: 'Meeting date, Oct 19, 2026. Change' })).toBeInTheDocument()
  })

  test('is changed to the day picked', async () => {
    const { onMeetingDateChange, field } = await openForm()
    fireEvent.change(field, { target: { value: '2026-05-06' } })
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(onMeetingDateChange.mock.calls).toEqual([['2026-05-06']])
    expect(screen.queryByLabelText('When was this meeting?')).not.toBeInTheDocument()
  })

  test('can go back to the day it was added once one is set', async () => {
    const { onMeetingDateChange } = await openForm({ meetingDate: '2026-05-06' })
    expect(screen.getByText('Added on Oct 19, 2026.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Use the day it was added' }))
    expect(onMeetingDateChange.mock.calls).toEqual([[null]])
  })

  test('saving the day already shown changes nothing', async () => {
    const { onMeetingDateChange } = await openForm()
    expect(screen.queryByRole('button', { name: 'Use the day it was added' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(onMeetingDateChange).not.toHaveBeenCalled()
  })

  test.each([
    ['2999-01-01', 'Choose today or an earlier day.'],
    ['', 'Choose a day.'],
    ['1026-05-06', 'Choose a day.'],
  ])('refuses %j and stays open', async (value, message) => {
    const { onMeetingDateChange, field } = await openForm()
    fireEvent.change(field, { target: { value } })
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByRole('alert')).toHaveTextContent(message)
    expect(onMeetingDateChange).not.toHaveBeenCalled()
  })
})
