import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { useRef, useState } from 'react'
import { EditorSpeakerPopover } from '@/app/(app)/editor/[id]/components/EditorSpeakerPopover'

vi.mock('@/components/SpeakerPopoverContent', () => ({
  default: function Picker({ onSelectTarget }: { onSelectTarget: () => void }) {
    return <><input aria-label="Search" autoFocus /><button onClick={onSelectTarget}>Choose</button></>
  },
}))

type PickerProps = React.ComponentProps<typeof EditorSpeakerPopover>

/** A speaker name that opens the picker, and the picker. */
function Page() {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const reason = useRef<string | null>(null)
  const close = (why = 'dismiss') => { reason.current = why; setOpen(false) }
  const speakerHook = {
    speakerPopover: open ? { segmentId: 'seg1', speakerId: 's1' } : null,
    closeSpeakerPopover: close,
    takeCloseReason: () => { const was = reason.current; reason.current = null; return was },
    anchorRef: { current: { getBoundingClientRect: () => new DOMRect() } },
    lastTriggerElementRef: trigger,
    selectTarget: () => close('selection'),
  } as unknown as PickerProps['speakerHook']
  return (
    <>
      <button ref={trigger} data-speaker-trigger onClick={() => { reason.current = null; setOpen(true) }}>Name</button>
      <EditorSpeakerPopover transcriptId="t1" peopleContext={{ people: [] }} speakerHook={speakerHook} showInSpeakers={vi.fn()} />
    </>
  )
}

const settle = () => act(() => { vi.runAllTimers() })

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

test('choosing a speaker hands focus back to the name', () => {
  render(<Page />)
  fireEvent.click(screen.getByText('Name'))
  settle()
  fireEvent.click(screen.getByText('Choose'))
  settle()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(screen.getByText('Name')).toHaveFocus()
})

test('a picker opened again straight after a choice stays open, with the cursor in it', () => {
  render(<Page />)
  fireEvent.click(screen.getByText('Name'))
  settle()
  fireEvent.click(screen.getByText('Choose'))
  fireEvent.click(screen.getByText('Name'))
  settle()
  expect(screen.getByRole('dialog', { name: 'Speaker assignment' })).toBeInTheDocument()
  expect(screen.getByLabelText('Search')).toHaveFocus()
})
