import { expect, test, vi } from 'vitest'
import React from 'react'
import { fireEvent, render } from '@testing-library/react'
import { useEditorKeyboardShortcuts } from '@/app/(app)/editor/[id]/hooks/useEditorKeyboardShortcuts'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'

test('the editor’s shortcuts wait while a dialog covers the transcript', () => {
  const calls = { togglePlay: vi.fn(), openFindReplaceModal: vi.fn(), openExportModal: vi.fn(), onHistory: vi.fn() }
  function Editor({ covered }: { covered: boolean }) {
    useEditorKeyboardShortcuts({ ...calls, seekRelative: vi.fn(), skipSeconds: 5, handleReturnToTop: vi.fn() })
    return <Dialog open={covered}><DialogContent aria-describedby={undefined}><DialogTitle>Search</DialogTitle></DialogContent></Dialog>
  }
  const press = () => {
    fireEvent.keyDown(document.body, { key: 'f', metaKey: true })
    fireEvent.keyDown(document.body, { key: 'e', metaKey: true })
    fireEvent.keyDown(document.body, { key: 'z', metaKey: true })
    fireEvent.keyDown(document.body, { key: 'z', metaKey: true, shiftKey: true })
    fireEvent.keyDown(document.body, { key: ' ' })
  }
  const { rerender } = render(<Editor covered />)
  press()
  for (const call of Object.values(calls)) expect(call).not.toHaveBeenCalled()
  rerender(<Editor covered={false} />)
  press()
  expect(calls.onHistory.mock.calls).toEqual([['undo'], ['redo']])
  for (const call of [calls.togglePlay, calls.openFindReplaceModal, calls.openExportModal]) expect(call).toHaveBeenCalledTimes(1)
})
