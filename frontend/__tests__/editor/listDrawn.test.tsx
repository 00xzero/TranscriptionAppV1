import { expect, test } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useTranscriptSync } from '@/app/(app)/editor/[id]/hooks/useTranscriptSync'

const segments = Array.from({ length: 40 }, (_, at) => ({ id: `s${at}`, speaker_id: null, start_ms: at * 1000, end_ms: at * 1000 + 900 }))

/** The list as it is once the one row it measures has been drawn. */
function started(count: number) {
  const page = document.createElement('div')
  page.innerHTML = '<div data-testid="virtuoso-item-list"><p></p></div>'
  const rows = segments.slice(0, count)
  const { result } = renderHook(() => useTranscriptSync({ segments: rows, editingId: null, speakerPopover: null, followAudio: true }))
  act(() => {
    result.current.scrollContainerRef(page)
    result.current.handleRangeChanged({ startIndex: 0, endIndex: 0 })
  })
  return { result, list: page.firstElementChild as HTMLElement }
}

test('a long list can be scrolled only once it has room for the rows not drawn', async () => {
  const { result, list } = started(40)
  expect(result.current.listDrawn).toBe(false)
  await act(async () => { list.style.paddingBottom = '9000px' })
  expect(result.current.listDrawn).toBe(true)
})

test('a list drawn whole has no such room to wait for', () => {
  expect(started(1).result.current.listDrawn).toBe(true)
})
