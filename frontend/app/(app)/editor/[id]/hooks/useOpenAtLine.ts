import { useCallback, useEffect, useRef } from 'react'
import { toast } from '@/components/ui/toaster'
import { lineAt, type LineAddress } from '@/core/search/line-address'
import { setOpenTranscript, takeWords, type FoundWords } from '@/lib/search/openLine'
import type { Seg } from '../types'

/**
 * Opens the transcript at the line search or a link asked for, once its text
 * is on the page, and goes to another when search asks while it is open. The
 * words found are selected in Find if the line still reads as it did and Find
 * wasn't put to use meanwhile; otherwise the line lights up.
 */
export function useOpenAtLine({ transcriptId, openAt, ready, getSegments, jumpToSegment, findInUse, selectInFind, flash }: {
  transcriptId: string
  openAt: LineAddress | null
  /** Whether the text is loaded and its list can scroll. */
  ready: boolean
  getSegments: () => readonly Seg[]
  jumpToSegment: (segmentId: string, behavior: ScrollBehavior) => void
  findInUse: boolean
  /** False when Find can't select exactly that place. */
  selectInFind: (segmentId: string, start: number, end: number) => boolean
  flash: (ids: readonly string[]) => void
}) {
  // `late` when it had to wait: what the reader did in Find since then is newer.
  const waiting = useRef<{ address: LineAddress; words: FoundWords | null; late: boolean; findUsed?: boolean } | null>(null)

  const goToWaiting = useCallback(() => {
    const wanted = waiting.current
    // In a tab not looked at yet, the line would light up for nobody.
    if (!wanted || !ready || document.hidden) return
    waiting.current = null
    const { address, words, late, findUsed } = wanted
    const line = lineAt(getSegments(), address)
    if (!line) {
      toast({ title: 'That line has moved', description: 'The transcript has changed since the search.' })
      return
    }
    // At once: a smooth scroll gives way to the page still settling around it.
    jumpToSegment(line.id, 'instant')
    const canSelect = words && line.id === words.lineId && line.text === words.text && !(late && (findInUse || findUsed))
    if (!canSelect || !selectInFind(line.id, words.place.start, words.place.end)) flash([line.id])
  }, [ready, getSegments, jumpToSegment, findInUse, selectInFind, flash])

  // The address as the editor opened, once: the words are claimed now, before another line can be opened.
  const opened = useRef(false)
  useEffect(() => {
    if (opened.current) return
    opened.current = true
    if (openAt) waiting.current = { address: openAt, words: takeWords(openAt.lineId), late: true }
  }, [openAt])

  // Typed in Find and cleared again while it waits: newer all the same.
  useEffect(() => { if (findInUse && waiting.current) waiting.current.findUsed = true }, [findInUse])

  useEffect(() => {
    goToWaiting()
    document.addEventListener('visibilitychange', goToWaiting)
    return () => document.removeEventListener('visibilitychange', goToWaiting)
  }, [goToWaiting])

  useEffect(() => setOpenTranscript({
    transcriptId,
    goTo: (address, words) => {
      waiting.current = { address, words, late: !ready }
      goToWaiting()
    },
  }), [transcriptId, ready, goToWaiting])
}
