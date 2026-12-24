import { describe, expect, it, vi } from 'vitest'
import React from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import TranscriptSegmentCard, { type TranscriptSegmentCardProps } from '@/app/(app)/editor/[id]/components/TranscriptSegmentCard'
import { createPlaybackClock } from '@/app/(app)/editor/[id]/playbackClock'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { Seg } from '@/app/(app)/editor/[id]/types'

const segment: Seg = {
  id: 's1', transcript_id: 't1', user_id: 'u1', speaker_id: null, diarization_index: null,
  start_ms: 1000, end_ms: 3000, text: 'Hello there, friend.',
  is_edited: false, is_filler: false, algo_version: 'test', revision: 0,
  created_at: '2026-10-12T00:00:00Z', updated_at: '2026-10-12T00:00:00Z',
}

const sourceWords = [
  { text: 'Hello', startMs: 1000, endMs: 1300 },
  { text: 'there,', startMs: 1500, endMs: 1900 },
  { text: 'friend.', startMs: 2200, endMs: 3000 },
]

function setup(overrides: Partial<TranscriptSegmentCardProps> = {}) {
  let ms = 0
  const clock = createPlaybackClock()
  clock.attach(() => ms)
  const onWordClick = vi.fn()
  const props: TranscriptSegmentCardProps = {
    segment,
    sourceWords,
    isActive: true,
    playbackClock: clock,
    matchesForSeg: [],
    matchIndex: -1,
    speakerLabel: 'Speaker 1', speakerColor: '#4F638C', speakerAvatar: 'S1', speakerOrganisation: null,
    needHeader: true,
    isEditing: false,

    saveStatus: undefined,
    onSegmentClick: vi.fn(),
    onWordClick,
    onSpeakerClick: vi.fn(),
    setEditingId: vi.fn(),
    getCurrentSegment: () => undefined,
    scheduleSave: vi.fn(),
    busy: undefined,
    locked: false,
    onSplit: vi.fn(),
    caretHint: () => undefined,
    flashing: false,
    onTextInput: vi.fn(),
    sealTyping: vi.fn(),
    onHistory: vi.fn(),
    ...overrides,
  }
  const view = render(<TooltipProvider><TranscriptSegmentCard {...props} /></TooltipProvider>)
  const moveTo = (next: number) => {
    ms = next
    act(() => clock.refresh())
  }
  const rerender = (next: Partial<TranscriptSegmentCardProps>) =>
    view.rerender(<TooltipProvider><TranscriptSegmentCard {...props} {...next} /></TooltipProvider>)
  return { moveTo, onWordClick, rerender }
}

const word = (text: string) => screen.getByText(text, { selector: 'span' })
const state = (text: string) => {
  const cls = word(text).className
  if (cls.includes('text-ember-red')) return 'current'
  if (cls.includes('text-foreground/30')) return 'upcoming'
  return 'plain'
}

it('marks spoken, current and upcoming words in the current segment', () => {
  const { moveTo } = setup()
  moveTo(1600)
  expect([state('Hello'), state('there,'), state('friend.')]).toEqual(['plain', 'current', 'upcoming'])
  moveTo(2500)
  expect([state('Hello'), state('there,'), state('friend.')]).toEqual(['plain', 'plain', 'current'])
})

it('emboldens the current word with a stroke, never a heavier weight that would reflow the line', () => {
  const { moveTo } = setup()
  moveTo(1600)
  const cls = word('there,').className
  expect(cls).toContain('[-webkit-text-stroke:0.45px_currentColor]')
  expect(cls).not.toMatch(/\bfont-(medium|semibold|bold|extrabold|black)\b/)
})

it('leaves words plain before anything has played', () => {
  setup()
  expect([state('Hello'), state('there,'), state('friend.')]).toEqual(['plain', 'plain', 'plain'])
})

it('leaves words plain in a segment that is not current', () => {
  const { moveTo } = setup({ isActive: false })
  moveTo(1600)
  expect([state('Hello'), state('there,'), state('friend.')]).toEqual(['plain', 'plain', 'plain'])
})

it('shows no highlight without stored word timings, but still aims clicks as before', () => {
  const { moveTo, onWordClick } = setup({ sourceWords: undefined })
  moveTo(1600)
  expect([state('Hello'), state('there,'), state('friend.')]).toEqual(['plain', 'plain', 'plain'])

  // An even spread across 1000–3000ms, as before word timings existed.
  fireEvent.click(word('friend.'))
  expect(onWordClick).toHaveBeenCalledWith('s1', 2333)

  const empty = setup({ sourceWords: [] })
  empty.moveTo(1600)
  expect(document.querySelector('.text-ember-red')).toBeNull()
})

it('shows no highlight while the segment is being edited', () => {
  const { moveTo, rerender } = setup()
  moveTo(1600)
  expect(state('there,')).toBe('current')

  rerender({ isEditing: true })
  expect(screen.getByRole('textbox')).toBeInTheDocument()
  expect(document.querySelector('.text-ember-red')).toBeNull()

  rerender({ isEditing: false })
  expect(state('there,')).toBe('current')
})

it("seeks to a word's real start time", () => {
  const { onWordClick } = setup()
  fireEvent.click(word('friend.'))
  expect(onWordClick).toHaveBeenCalledWith('s1', 2200)
})

it('keeps exact timing for words that survive an edit', () => {
  const { onWordClick } = setup({ segment: { ...segment, text: 'Hello there, my friend.' } })
  fireEvent.click(word('friend.'))
  expect(onWordClick).toHaveBeenLastCalledWith('s1', 2200)
  fireEvent.click(word('my'))
  expect(onWordClick).toHaveBeenLastCalledWith('s1', 1900)
})

it('still lines search highlights up with the text', () => {
  setup({ matchesForSeg: [{ index: 6, length: 5, matchIdx: 0 }], matchIndex: 0 })
  const highlighted = document.querySelector('.bg-warm-highlight')
  expect(highlighted?.textContent).toBe('there')
})

describe('text with a line break', () => {
  const broken = { ...segment, text: 'Hello\nthere, friend.' }

  it('shows the break, and still follows playback and aims clicks by word', () => {
    const { moveTo, onWordClick } = setup({ segment: broken })
    const text = word('Hello').parentElement!
    expect(text.textContent).toBe('Hello\nthere, friend.')
    expect(text).toHaveClass('whitespace-pre-wrap')

    moveTo(1600)
    expect([state('Hello'), state('there,'), state('friend.')]).toEqual(['plain', 'current', 'upcoming'])
    fireEvent.click(word('there,'))
    expect(onWordClick).toHaveBeenCalledWith('s1', 1500)
  })

  it('marks a found word right after the break', () => {
    setup({ segment: broken, matchesForSeg: [{ index: 6, length: 5, matchIdx: 0 }], matchIndex: 0 })
    expect(screen.getByText('there')).toHaveClass('bg-warm-highlight')
    expect(word('Hello').parentElement!.textContent).toBe('Hello\nthere, friend.')
  })
})
