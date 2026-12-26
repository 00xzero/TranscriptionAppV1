import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, renderHook } from '@testing-library/react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useEditorKeyboardShortcuts } from '@/app/(app)/editor/[id]/hooks/useEditorKeyboardShortcuts'

const actions = {
  togglePlay: vi.fn(), seekRelative: vi.fn(), openFindReplaceModal: vi.fn(), openExportModal: vi.fn(),
  handleReturnToTop: vi.fn(), onHistory: vi.fn(),
}
const KEYS = [{ key: ' ' }, { key: 'j' }, { key: 'l' }, { key: ',' }, { key: '.' },
  { key: 'f', metaKey: true }, { key: 'e', metaKey: true }, { key: 'z', metaKey: true }]

describe('useEditorKeyboardShortcuts', () => {
  beforeEach(() => { vi.clearAllMocks() })

  it('moves by the number of seconds chosen in Settings, and by a quarter as before', () => {
    const { rerender } = renderHook((skipSeconds: number) => useEditorKeyboardShortcuts({ ...actions, skipSeconds }), { initialProps: 2 })
    fireEvent.keyDown(document.body, { key: 'j' })
    rerender(15)
    for (const key of ['j', 'l', ',', '.']) fireEvent.keyDown(document.body, { key })
    expect(actions.seekRelative.mock.calls).toEqual([[-2], [-15], [15], [-0.25], [0.25]])
  })

  it('leaves the transcript behind a dialog alone, wherever the focus is', () => {
    renderHook(() => useEditorKeyboardShortcuts({ ...actions, skipSeconds: 2 }))
    const { unmount } = render(
      <TooltipProvider>
        <Dialog open>
          <DialogContent aria-describedby={undefined} focusSelfOnOpen><DialogTitle>Settings</DialogTitle></DialogContent>
        </Dialog>
      </TooltipProvider>
    )
    for (const target of [document.activeElement!, document.body]) for (const key of KEYS) fireEvent.keyDown(target, key)
    for (const action of Object.values(actions)) expect(action).not.toHaveBeenCalled()

    unmount()
    for (const key of KEYS) fireEvent.keyDown(document.body, key)
    expect(actions.togglePlay).toHaveBeenCalledTimes(1)
    expect(actions.openFindReplaceModal).toHaveBeenCalledTimes(1)
    expect(actions.openExportModal).toHaveBeenCalledTimes(1)
    expect(actions.onHistory).toHaveBeenCalledWith('undo')
  })
})
