import { useCallback, useEffect, useRef } from 'react'
import { toast } from '@/components/ui/toaster'
import { lineAt, type LineAddress } from '@/core/search/line-address'
import { setOpenTranscript, takeWords } from '@/lib/search/openLine'
import type { Seg } from '../types'

/**
 * Opens the transcript at the line search or a link asked for, once its text
 * is on the page, and goes to another when search asks while it is open. The
 * words found are selected in Find if the line still reads as it did;
 * otherwise the line lights up.
 */
export function useOpenAtLine({ transcriptId, openAt, ready, getSegments, jumpToSegment, selectInFind, flash }: {
  transcriptId: string
  openAt: LineAddress | null
  /** Whether the text is loaded and its list can scroll. */
  ready: boolean
  getSegments: () => readonly Seg[]
  jumpToSegment: (segmentId: string, behavior: ScrollBehavior) => void
  /** False when Find can't select exactly that place. */
  selectInFind: (segmentId: string, start: number, end: number) => boolean
  flash: (ids: readonly string[]) => void
}) {
  const waiting = useRef(openAt)

  const goToWaiting = useCallback(() => {
    const address = waiting.current
    if (!ready || !address) return
    waiting.current = null
    const words = takeWords(address.lineId)
    const line = lineAt(getSegments(), address)
    if (!line) {
      toast({ title: 'That line has moved', description: 'The transcript has changed since the search.' })
      return
    }
    // At once: a smooth scroll gives way to the page still settling around it.
    jumpToSegment(line.id, 'instant')
    const asFound = words && line.id === words.lineId && line.text === words.text
    if (!asFound || !selectInFind(line.id, words.place.start, words.place.end)) flash([line.id])
  }, [ready, getSegments, jumpToSegment, selectInFind, flash])

  useEffect(goToWaiting, [goToWaiting])

  useEffect(() => setOpenTranscript({
    transcriptId,
    goTo: (address) => {
      waiting.current = address
      goToWaiting()
    },
  }), [transcriptId, goToWaiting])
}
