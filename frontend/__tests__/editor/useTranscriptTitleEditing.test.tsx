import { beforeEach, describe, expect, type MockedFunction, test, vi } from 'vitest'
import React, { useState } from 'react'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useTranscriptTitleEditing } from '@/app/(app)/editor/[id]/hooks/useTranscriptTitleEditing'
import { useEditorHistory, type EditorHistory } from '@/app/(app)/editor/[id]/hooks/useEditorHistory'
import { useEditorWriteQueue } from '@/app/(app)/editor/[id]/hooks/useEditorWriteQueue'
import { useSegmentHolds } from '@/app/(app)/editor/[id]/hooks/useSegmentHolds'
import { updateTranscriptTitleGuarded } from '@/lib/supabase/queries'
import type { Send } from '@/lib/editor/untilAnswered'

const updateTitleMock = updateTranscriptTitleGuarded as MockedFunction<typeof updateTranscriptTitleGuarded>
type Saved = Awaited<ReturnType<typeof updateTranscriptTitleGuarded>>
const sendOnce: Send = (call) => call()

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function TitleHarness({ onTitleSaved, exposeHistory, exposeUnsaved }: { onTitleSaved: (title: string | null) => void; exposeHistory?: (history: EditorHistory) => void; exposeUnsaved?: (unsavedTitle: () => string | null) => void }) {
  const [title, setTitle] = useState<string | null>('Original title')
  const enqueue = useEditorWriteQueue()
  const holds = useSegmentHolds()
  const history = useEditorHistory({
    enqueue, holds, reveal: () => {}, refresh: async () => true, isReconnecting: () => false, reconnecting: false,
  })
  exposeHistory?.(history)
  const {
    editingTitle,
    titleInput,
    setTitleInput,
    titleSaveError,
    startEditingTitle,
    onTitleKeyDown,
    onTitleBlur,
    unsavedTitle,
  } = useTranscriptTitleEditing({
    transcriptId: 'transcript-1',
    transcriptTitle: title,
    setTranscriptTitle: setTitle,
    onTitleSaved,
    send: sendOnce,
    history,
    holds,
  })

  exposeUnsaved?.(unsavedTitle)

  return (
    <div>
      <span data-testid="saved-title">{title}</span>
      {editingTitle ? (
        <input
          aria-label="Transcript title"
          value={titleInput}
          onChange={(event) => setTitleInput(event.target.value)}
          onKeyDown={onTitleKeyDown}
          onBlur={onTitleBlur}
        />
      ) : (
        <button type="button" onClick={startEditingTitle}>Edit title</button>
      )}
      {titleSaveError && <span>{titleSaveError}</span>}
    </div>
  )
}

describe('useTranscriptTitleEditing', () => {
  beforeEach(() => {
    updateTitleMock.mockReset()
  })

  test('an over-long title is not saved and stays open until it fits or Escape cancels', async () => {
    const user = userEvent.setup()
    render(<TitleHarness onTitleSaved={vi.fn()} />)

    await user.click(screen.getByRole('button', { name: 'Edit title' }))
    const input = screen.getByLabelText('Transcript title')
    await user.clear(input)
    await user.click(input)
    await user.paste('x'.repeat(130))
    await user.keyboard('{Enter}')
    act(() => input.blur())

    expect(updateTitleMock).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Transcript title')).toHaveValue('x'.repeat(130))
    expect(screen.getByText('Titles must be 120 characters or fewer.')).toBeInTheDocument()

    await user.type(screen.getByLabelText('Transcript title'), '{Backspace}'.repeat(10))
    expect(screen.queryByText('Titles must be 120 characters or fewer.')).not.toBeInTheDocument()

    await user.keyboard('{Escape}')
    expect(screen.getByTestId('saved-title')).toHaveTextContent('Original title')
  })

  test('publishes a saved title after persistence resolves and before editing closes', async () => {
    const user = userEvent.setup()
    const save = deferred<Saved>()
    updateTitleMock.mockReturnValueOnce(save.promise)
    const onTitleSaved = vi.fn(() => {
      expect(screen.getByRole('textbox', { name: 'Transcript title' })).toBeInTheDocument()
      expect(screen.getByTestId('saved-title')).toHaveTextContent('Original title')
    })
    render(<TitleHarness onTitleSaved={onTitleSaved} />)

    await user.click(screen.getByRole('button', { name: 'Edit title' }))
    const input = screen.getByRole('textbox', { name: 'Transcript title' })
    await user.clear(input)
    await user.type(input, 'Updated title{enter}')

    await waitFor(() => expect(updateTitleMock).toHaveBeenCalledWith('transcript-1', 'Original title', 'Updated title'))
    expect(onTitleSaved).not.toHaveBeenCalled()

    await act(async () => save.resolve({ title: 'Updated title' } as Saved))

    expect(onTitleSaved).toHaveBeenCalledWith('Updated title')
    await waitFor(() => {
      expect(screen.queryByRole('textbox', { name: 'Transcript title' })).not.toBeInTheDocument()
    })
    expect(screen.getByTestId('saved-title')).toHaveTextContent('Updated title')
  })

  test('leaves provider and local title state untouched when persistence fails', async () => {
    const user = userEvent.setup()
    updateTitleMock.mockRejectedValueOnce({ code: 'XX000', message: 'save failed' })
    const onTitleSaved = vi.fn()
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    render(<TitleHarness onTitleSaved={onTitleSaved} />)

    await user.click(screen.getByRole('button', { name: 'Edit title' }))
    const input = screen.getByRole('textbox', { name: 'Transcript title' })
    await user.clear(input)
    await user.type(input, 'Rejected title{enter}')

    expect(await screen.findByText('Failed to save title. Please try again.')).toBeInTheDocument()
    expect(onTitleSaved).not.toHaveBeenCalled()
    expect(screen.getByTestId('saved-title')).toHaveTextContent('Original title')
    expect(screen.getByRole('textbox', { name: 'Transcript title' })).toHaveValue('Rejected title')
    consoleSpy.mockRestore()
  })

  test('a refused title counts as unsaved, as typed since, until it is saved or cancelled', async () => {
    const user = userEvent.setup()
    updateTitleMock.mockRejectedValueOnce({ code: 'XX000', message: 'save failed' })
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    let unsaved!: () => string | null
    render(<TitleHarness onTitleSaved={vi.fn()} exposeUnsaved={(read) => { unsaved = read }} />)

    await user.click(screen.getByRole('button', { name: 'Edit title' }))
    await user.type(screen.getByRole('textbox', { name: 'Transcript title' }), ' two{enter}')
    await screen.findByText('Failed to save title. Please try again.')
    expect(unsaved()).toBe('Original title two')
    await user.type(screen.getByRole('textbox', { name: 'Transcript title' }), '!')
    expect(unsaved()).toBe('Original title two!')

    updateTitleMock.mockResolvedValueOnce({ title: 'Original title two!' } as Saved)
    await user.keyboard('{Enter}')
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Transcript title' })).toBeNull())
    expect(unsaved()).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Edit title' }))
    await user.type(screen.getByRole('textbox', { name: 'Transcript title' }), 'x'.repeat(130) + '{Enter}')
    expect(unsaved()).not.toBeNull()
    await user.keyboard('{Escape}')
    expect(unsaved()).toBeNull()
    consoleSpy.mockRestore()
  })

  test('a save takes its place in the history at once, so Undo reverses it first', async () => {
    const user = userEvent.setup()
    updateTitleMock.mockImplementation(async (id, _expected, title) => ({ id, title }) as Saved)
    let history!: EditorHistory
    render(<TitleHarness onTitleSaved={vi.fn()} exposeHistory={(h) => { history = h }} />)

    await user.click(screen.getByRole('button', { name: 'Edit title' }))
    const input = screen.getByRole('textbox', { name: 'Transcript title' })
    await user.clear(input)
    await user.type(input, 'Updated title')
    // Clicking Undo blurs the field first: the blur's save is recorded before the click lands.
    act(() => input.blur())
    expect(history.undoLabel).toBe('title')
    act(() => history.undo())

    await waitFor(() => expect(screen.getByTestId('saved-title')).toHaveTextContent('Original title'))
    expect(updateTitleMock.mock.calls.map(([, expected, title]) => [expected, title])).toEqual([
      ['Original title', 'Updated title'],
      ['Updated title', 'Original title'],
    ])
  })
})
