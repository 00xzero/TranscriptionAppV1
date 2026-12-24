import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import React from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import FindReplaceModal from '../components/FindReplaceModal'

const baseProps = {
  open: true,
  onClose: vi.fn(),
  findInput: 'hello',
  setFindInput: vi.fn(),
  findTerm: 'hello',
  replaceTerm: 'earth',
  setReplaceTerm: vi.fn(),
  caseSensitive: false,
  setCaseSensitive: vi.fn(),
  wholeWord: false,
  setWholeWord: vi.fn(),
  onNext: vi.fn(),
  onPrev: vi.fn(),
  onReplace: vi.fn(),
  onReplaceAll: vi.fn(),
  onFindKeyDown: vi.fn(),
  onClear: vi.fn(),
  matchSummary: '1 of 1 matches',
  canNavigate: true,
  canReplace: true,
  matches: [{ segId: 's1', index: 0, length: 5 }],
  segments: [{ id: 's1', text: 'hello world' }],
  matchIndex: 0,
  onMatchClick: vi.fn(),
}

describe('FindReplaceModal', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  test('delays Escape close long enough for the flash state to render', () => {
    const onClose = vi.fn()
    render(<FindReplaceModal {...baseProps} onClose={onClose} />)

    const escButton = screen.getByRole('button', { name: /close find\/replace/i })
    const dialog = screen.getByRole('dialog', { name: /find and replace/i })

    fireEvent.keyDown(dialog, { key: 'Escape' })

    expect(escButton.className).toContain('bg-ink/10')
    expect(onClose).not.toHaveBeenCalled()

    act(() => {
      vi.advanceTimersByTime(79)
    })
    expect(onClose).not.toHaveBeenCalled()

    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  test('restores focus to the opener after closing', () => {
    function Harness() {
      const [open, setOpen] = React.useState(false)

      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open search
          </button>
          <FindReplaceModal
            {...baseProps}
            open={open}
            onClose={() => setOpen(false)}
          />
        </>
      )
    }

    render(<Harness />)

    const openButton = screen.getByRole('button', { name: /open search/i })
    openButton.focus()
    expect(openButton).toHaveFocus()
    fireEvent.click(openButton)

    const dialog = screen.getByRole('dialog', { name: /find and replace/i })
    fireEvent.keyDown(dialog, { key: 'Escape' })

    act(() => {
      vi.advanceTimersByTime(80)
      vi.runOnlyPendingTimers()
    })

    expect(openButton).toHaveFocus()
  })

  test('restores focus when the parent closes the modal from Enter', () => {
    function Harness() {
      const [open, setOpen] = React.useState(false)

      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open search
          </button>
          <FindReplaceModal
            {...baseProps}
            open={open}
            onClose={() => setOpen(false)}
            onFindKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                setOpen(false)
              }
            }}
          />
        </>
      )
    }

    render(<Harness />)

    const openButton = screen.getByRole('button', { name: /open search/i })
    openButton.focus()
    fireEvent.click(openButton)

    const findInput = screen.getByRole('textbox', { name: /find text/i })
    fireEvent.keyDown(findInput, { key: 'Enter' })

    act(() => {
      vi.runOnlyPendingTimers()
    })

    expect(openButton).toHaveFocus()
  })

  test('restores focus without scrolling after jumping to a result', () => {
    const opener = <button type="button">Open search</button>
    const onClose = vi.fn()
    const modal = (open: boolean) => <>{opener}<FindReplaceModal {...baseProps} open={open} onClose={onClose} /></>
    const view = render(modal(false))
    const openButton = screen.getByRole('button', { name: 'Open search' })
    openButton.focus()
    const focus = vi.spyOn(openButton, 'focus')
    view.rerender(modal(true))

    fireEvent.click(screen.getByTitle('Current match'))
    expect(baseProps.onMatchClick).toHaveBeenCalledWith(0)
    expect(onClose).toHaveBeenCalledTimes(1)
    view.rerender(modal(false))
    expect(focus).not.toHaveBeenCalled()

    act(() => { vi.runOnlyPendingTimers() })
    expect(focus).toHaveBeenCalledTimes(1)
    expect(focus).toHaveBeenCalledWith({ preventScroll: true })
    expect(openButton).toHaveFocus()
  })
  test('keeps snippet edges outside letters made of two code units', () => {
    // The 30-character context would cut 𐐀 in half on both sides of the match.
    const text = 'a\u{10400}' + 'b'.repeat(29) + 'hello' + 'c'.repeat(29) + '\u{10400}z'
    render(<FindReplaceModal
      {...baseProps}
      matches={[{ segId: 's1', index: text.indexOf('hello'), length: 5 }]}
      segments={[{ id: 's1', text }]}
    />)
    const snippet = screen.getByTitle('Current match').textContent ?? ''
    expect(snippet).toBe('...\u{10400}' + 'b'.repeat(29) + 'hello' + 'c'.repeat(29) + '\u{10400}...')
    expect(snippet).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/)
  })
})
