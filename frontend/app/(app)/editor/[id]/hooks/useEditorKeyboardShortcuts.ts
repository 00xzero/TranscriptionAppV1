import { useEffect } from 'react'
import { dialogOpen } from '@/lib/dialogOpen'
import { undoShortcut } from '@/lib/editor/undoShortcut'

export function useEditorKeyboardShortcuts({
  togglePlay,
  seekRelative,
  skipSeconds,
  openFindReplaceModal,
  openExportModal,
  handleReturnToTop, onHistory,
}: {
  togglePlay: () => void
  seekRelative: (sec: number) => void
  /** How far J and L move, chosen in Settings. */
  skipSeconds: number
  openFindReplaceModal: (event?: WindowEventMap['open-find-replace']) => void
  openExportModal: (event?: WindowEventMap['open-export']) => void
  handleReturnToTop: (event?: WindowEventMap['editor-scroll-to-top']) => void
  onHistory: (dir: 'undo' | 'redo') => void
}) {
  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target instanceof HTMLElement ? e.target : null
      const isEditableTarget =
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        target?.isContentEditable
      const isInteractiveTarget = !!(e.target instanceof Element && e.target.closest(
        'button, a[href], select, [role="button"], [role="link"], [role="menuitem"], [tabindex]:not([tabindex="-1"])'
      ))
      const isAltGraph =
        e.getModifierState?.('AltGraph') ||
        (e.ctrlKey && e.altKey && !e.metaKey)

      // A dialog covers the transcript: search, or one of the editor's own.
      const covered = dialogOpen()
      const historyAction = undoShortcut(e)
      if (historyAction && !covered && !e.defaultPrevented && !isEditableTarget && !target?.closest('[role="dialog"]')) {
        e.preventDefault(); onHistory(historyAction); return
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        if (covered) return
        openFindReplaceModal()
        return
      }
      if (!isEditableTarget && !e.altKey && !isAltGraph && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'e') {
        e.preventDefault()
        if (covered) return
        openExportModal()
        return
      }
      if (isEditableTarget || isInteractiveTarget || covered) return
      if (e.key === ' ') { e.preventDefault(); togglePlay(); return }
      if (e.key.toLowerCase() === 'j') { seekRelative(-skipSeconds); return }
      if (e.key.toLowerCase() === 'l') { seekRelative(skipSeconds); return }
      if (e.key === ',') { seekRelative(-0.25); return }
      if (e.key === '.') { seekRelative(0.25); return }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [togglePlay, seekRelative, skipSeconds, openFindReplaceModal, openExportModal, onHistory])

  // Custom event listeners
  useEffect(() => {
    window.addEventListener('open-find-replace', openFindReplaceModal)
    window.addEventListener('open-export', openExportModal)
    window.addEventListener('editor-scroll-to-top', handleReturnToTop)
    return () => {
      window.removeEventListener('open-find-replace', openFindReplaceModal)
      window.removeEventListener('open-export', openExportModal)
      window.removeEventListener('editor-scroll-to-top', handleReturnToTop)
    }
  }, [handleReturnToTop, openFindReplaceModal, openExportModal])
}
