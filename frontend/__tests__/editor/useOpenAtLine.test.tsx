import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useOpenAtLine } from '@/app/(app)/editor/[id]/hooks/useOpenAtLine'
import { useTranscriptSearch } from '@/app/(app)/editor/[id]/hooks/useTranscriptSearch'
import type { Seg } from '@/app/(app)/editor/[id]/types'
import { foundWords, handOverWords, openHere, takeWords } from '@/lib/search/openLine'
import type { LineAddress } from '@/core/search/line-address'

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }))
vi.mock('@/components/ui/toaster', () => ({ toast }))

const seg = (id: string, start_ms: number, text: string): Seg =>
  ({ id, start_ms, end_ms: start_ms + 1000, text, speaker_id: null } as Seg)
const LINES = [
  seg('l1', 0, 'The budget, first.'),
  seg('l2', 5000, 'A budget is a Budget.'),
  seg('l3', 10_000, 'The budget holds.'),
]
const words = (id: string, text: string, start: number, end: number) =>
  foundWords({ id, start_ms: 0, speaker_id: null, text }, { start, end })
const found = (...of: Parameters<typeof words>) => handOverWords(words(...of))

const jumpToSegment = vi.fn()
const flash = vi.fn()
const editor = {
  scheduleSave: vi.fn(), scheduleSaves: vi.fn(), setEditingId: vi.fn(),
  scrollToSegmentIndex: vi.fn(), suspendFollow: vi.fn(), closeSpeakerPopover: vi.fn(),
}
function openEditor(openAt: LineAddress | null, { segments = LINES, ready = true } = {}) {
  return renderHook(({ ready }) => {
    const search = useTranscriptSearch({ ...editor, segments, canReplace: true, exportModalOpen: false })
    useOpenAtLine({
      transcriptId: 't1', openAt, ready, getSegments: () => segments,
      jumpToSegment, selectInFind: search.selectAt, flash,
      findInUse: search.findReplaceOpen || search.findInput !== '',
    })
    return search
  }, { initialProps: { ready } })
}

beforeEach(() => {
  vi.clearAllMocks()
  handOverWords(null)
})

describe('opening at a line', () => {
  it('waits for the text, then goes there once with the words found selected', () => {
    found('l2', 'A budget is a Budget.', 14, 20)
    const { result, rerender } = openEditor({ lineId: 'l2', startMs: 5000 }, { ready: false })
    expect(jumpToSegment).not.toHaveBeenCalled()
    rerender({ ready: true })
    rerender({ ready: false })
    rerender({ ready: true })
    expect(jumpToSegment.mock.calls).toEqual([['l2', 'instant']])
    expect(result.current.findInput).toBe('Budget')
    // The third of four: the second one in its line.
    expect(result.current.matchSummary).toBe('3 of 4 matches')
    expect(result.current.currentMatch).toEqual({ segId: 'l2', index: 14, length: 6 })
    expect(flash).not.toHaveBeenCalled()
    // Playing from here still moves the page along.
    expect(editor.suspendFollow).not.toHaveBeenCalled()
  })

  it('lights the line up when no words came with it, as in a new tab', () => {
    const { result } = openEditor({ lineId: 'l3', startMs: 10_000 })
    expect(jumpToSegment).toHaveBeenCalledWith('l3', 'instant')
    expect(flash).toHaveBeenCalledWith(['l3'])
    expect(result.current.findInput).toBe('')
  })

  it('leaves Find alone when the line was edited since the search', () => {
    found('l3', 'The old budget holds.', 8, 14)
    const { result } = openEditor({ lineId: 'l3', startMs: 10_000 })
    expect(jumpToSegment).toHaveBeenCalledWith('l3', 'instant')
    expect(flash).toHaveBeenCalledWith(['l3'])
    expect(result.current.findInput).toBe('')
  })

  it('goes to the line now spoken at that time when the one asked for is gone', () => {
    openEditor({ lineId: 'gone', startMs: 5200 })
    expect(jumpToSegment).toHaveBeenCalledWith('l2', 'instant')
    expect(toast).not.toHaveBeenCalled()
  })

  it.each([['nothing is said then', 7000], ['the address gives no time', null]])('stays at the top and says so when %s', (_case, startMs) => {
    openEditor({ lineId: 'gone', startMs })
    expect(jumpToSegment).not.toHaveBeenCalled()
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'That line has moved' }))
  })
})

describe('while it loads', () => {
  it('leaves the words of a line opened next for that line', () => {
    found('next', 'The next line', 4, 8)
    const { rerender } = openEditor({ lineId: 'l2', startMs: 5000 }, { ready: false })
    rerender({ ready: true })
    expect(takeWords('next')).toMatchObject({ lineId: 'next' })
  })

  it('keeps what was typed in Find meanwhile', () => {
    found('l3', LINES[2].text, 4, 10)
    const { result, rerender } = openEditor({ lineId: 'l3', startMs: 10_000 }, { ready: false })
    act(() => { result.current.setFindInput('first') })
    rerender({ ready: true })
    expect(jumpToSegment).toHaveBeenCalledWith('l3', 'instant')
    expect(result.current.findInput).toBe('first')
    expect(flash).toHaveBeenCalledWith(['l3'])
  })

  it('leaves Find empty when it was typed in and cleared meanwhile', () => {
    found('l3', LINES[2].text, 4, 10)
    const { result, rerender } = openEditor({ lineId: 'l3', startMs: 10_000 }, { ready: false })
    act(() => { result.current.setFindInput('first') })
    act(() => { result.current.setFindInput('') })
    rerender({ ready: true })
    expect(result.current.findInput).toBe('')
    expect(flash).toHaveBeenCalledWith(['l3'])
  })

  it('waits in a tab nobody has looked at yet', () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    try {
      openEditor({ lineId: 'l3', startMs: 10_000 })
      expect(jumpToSegment).not.toHaveBeenCalled()
      hidden.mockReturnValue(false)
      act(() => { document.dispatchEvent(new Event('visibilitychange')) })
      expect(flash).toHaveBeenCalledWith(['l3'])
    } finally {
      hidden.mockRestore()
    }
  })
})

describe('a transcript already open', () => {
  it('goes to another line, and selects its words even when Find holds the same ones', () => {
    found('l1', LINES[0].text, 4, 10)
    const { result, unmount } = openEditor({ lineId: 'l1', startMs: 0 })
    expect(result.current.matchSummary).toBe('1 of 4 matches')

    let here = false
    act(() => { here = openHere('t1', { lineId: 'l3', startMs: 10_000 }, words('l3', LINES[2].text, 4, 10)) })
    expect(here).toBe(true)
    expect(jumpToSegment).toHaveBeenLastCalledWith('l3', 'instant')
    expect(result.current.matchSummary).toBe('4 of 4 matches')

    expect(openHere('t2', null)).toBe(false)
    unmount()
    expect(openHere('t1', null)).toBe(false)
  })

  it('goes there once its text has loaded', () => {
    const { rerender } = openEditor(null, { ready: false })
    act(() => { openHere('t1', { lineId: 'l2', startMs: 5000 }) })
    expect(jumpToSegment).not.toHaveBeenCalled()
    rerender({ ready: true })
    expect(jumpToSegment).toHaveBeenCalledWith('l2', 'instant')
  })

  it('leaves Find empty when what it held was cleared before the text loaded', () => {
    const { result, rerender } = openEditor(null, { ready: false })
    act(() => { result.current.setFindInput('first') })
    act(() => { openHere('t1', { lineId: 'l3', startMs: 10_000 }, words('l3', LINES[2].text, 4, 10)) })
    act(() => { result.current.setFindInput('') })
    rerender({ ready: true })
    expect(result.current.findInput).toBe('')
    expect(flash).toHaveBeenCalledWith(['l3'])
  })
})

it('typing other words afterwards starts from their first match again', () => {
  vi.useFakeTimers()
  try {
    found('l3', LINES[2].text, 4, 10)
    const { result } = openEditor({ lineId: 'l3', startMs: 10_000 })
    expect(result.current.matchSummary).toBe('4 of 4 matches')
    act(() => { result.current.setFindInput('the') })
    act(() => { vi.advanceTimersByTime(800) })
    expect(result.current.matchSummary).toBe('1 of 2 matches')
  } finally {
    vi.useRealTimers()
  }
})
