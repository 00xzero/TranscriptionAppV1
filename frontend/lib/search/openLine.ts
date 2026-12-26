/**
 * What search hands to the editor beside the address: the words found, which
 * stay out of addresses, and a jump when that transcript is already open.
 * Module-level, as the editor's leave guard: the dialog sits outside its tree.
 */
import type { SearchLine } from '@/contracts/search'
import type { LineAddress } from '@/core/search/line-address'
import type { Span } from '@/core/search/marks'

export type FoundWords = {
  lineId: string
  /** The line as it was searched. The place in it means nothing once this has changed. */
  text: string
  place: Span
}

let found: FoundWords | null = null

/** The words of a line, or null when no one stretch of it can be selected. */
export const foundWords = (line: SearchLine, place: Span | null): FoundWords | null =>
  place && { lineId: line.id, text: line.text, place }

/** Keeps the words for the editor about to open. */
export function handOverWords(words: FoundWords | null): void {
  found = words
}

/** The words handed over with this line, once. Those of another line are left for its own editor. */
export function takeWords(lineId: string): FoundWords | null {
  if (found?.lineId !== lineId) return null
  const words = found
  found = null
  return words
}

type OpenTranscript = { transcriptId: string; goTo: (line: LineAddress, words: FoundWords | null) => void }
let current: OpenTranscript | null = null

/** Says which transcript the open editor shows; the returned function takes that back. */
export function setOpenTranscript(open: OpenTranscript): () => void {
  current = open
  return () => { if (current === open) current = null }
}

/** Goes to a line of the transcript already open, or stays there without one. False when it isn't the one open. */
export function openHere(transcriptId: string, line: LineAddress | null, words: FoundWords | null = null): boolean {
  if (current?.transcriptId !== transcriptId) return false
  if (line) current.goTo(line, words)
  return true
}
