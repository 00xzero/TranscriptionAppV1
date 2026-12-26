import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement, useLayoutEffect } from 'react'
import { render, renderHook, act } from '@testing-library/react'
import { useTranscriptSync } from '@/app/(app)/editor/[id]/hooks/useTranscriptSync'
import type { Seg } from '@/app/(app)/editor/[id]/types'

vi.mock('react-virtuoso')

function makeSegment(overrides: Partial<Seg> = {}): Seg {
  return {
    id: 's1',
    transcript_id: 'p1',
    user_id: 'u1',
    speaker_id: 'sp1',
    diarization_index: null,
    start_ms: 0,
    end_ms: 5000,
    text: 'First segment',
    is_edited: false,
    is_filler: false,
    algo_version: 'test',
    revision: 0,
    created_at: '2024-01-01T00:00:00Z',
    updated_at: '2024-01-01T00:00:00Z',
    ...overrides,
  }
}

const segments: Seg[] = [
  makeSegment(),
  makeSegment({ id: 's2', start_ms: 5000, end_ms: 10000, text: 'Second segment' }),
  makeSegment({ id: 's3', speaker_id: 'sp2', start_ms: 10000, end_ms: 15000, text: 'Third segment' }),
]

function setup(overrides?: Partial<Parameters<typeof useTranscriptSync>[0]>) {
  const defaultProps = {
    segments,
    editingId: null,
    speakerPopover: null,
    followAudio: true,
    ...overrides,
  }

  return renderHook(
    ({ segments, editingId, speakerPopover, followAudio }) =>
      useTranscriptSync({ segments, editingId, speakerPopover, followAudio }),
    { initialProps: defaultProps },
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.restoreAllMocks()
  vi.useFakeTimers()
})

afterEach(() => {
  vi.runOnlyPendingTimers()
  vi.useRealTimers()
})

describe('useTranscriptSync', () => {
  it('uses the committed segment order when a child reports a range during split undo', async () => {
    const split = [segments[0], makeSegment({ id: 'split' }), ...segments.slice(1)]
    type Sync = ReturnType<typeof useTranscriptSync>

    function RangeReport({ endIndex, report }: {
      endIndex: number
      report: Sync['handleRangeChanged']
    }) {
      useLayoutEffect(() => report({ startIndex: endIndex, endIndex }), [endIndex, report])
      return null
    }

    let sync!: Sync
    function Editor({ undo }: { undo: boolean }) {
      sync = useTranscriptSync({ segments: undo ? segments : split, editingId: null, speakerPopover: null, followAudio: true })
      return createElement(RangeReport, { endIndex: undo ? 2 : 4, report: sync.handleRangeChanged })
    }

    const view = render(createElement(Editor, { undo: false }))
    await act(async () => { sync.onWordSeek('s3') })
    expect(sync.syncDirection).toBe('up')
    const originalCallback = sync.handleRangeChanged

    await act(async () => { view.rerender(createElement(Editor, { undo: true })) })
    expect(sync.handleRangeChanged).toBe(originalCallback)
    expect(sync.syncDirection).toBe('up')
  })

  describe('findActiveSegmentId', () => {
    it('returns correct segment for a given time', () => {
      const { result } = setup()

      expect(result.current.findActiveSegmentId(2500)).toBe('s1')
      expect(result.current.findActiveSegmentId(7500)).toBe('s2')
      expect(result.current.findActiveSegmentId(12500)).toBe('s3')
    })

    it('applies SYNC_OFFSET_MS', () => {
      const { result } = setup()

      expect(result.current.findActiveSegmentId(5150)).toBe('s1')
      expect(result.current.findActiveSegmentId(5151)).toBe('s2')
      expect(result.current.findActiveSegmentId(4999)).toBe('s1')
    })
  })

  describe('onAudioTick', () => {
    it('sets activeIds', () => {
      const { result } = setup()

      act(() => {
        result.current.onAudioTick(2500)
      })

      expect(result.current.activeIds.segId).toBe('s1')
    })

    it('skips update during seek lock', () => {
      const { result } = setup()

      act(() => {
        result.current.onAudioTick(2500)
      })
      expect(result.current.activeIds.segId).toBe('s1')

      act(() => {
        result.current.onSegmentSeek('s1')
      })

      act(() => {
        result.current.onAudioTick(7500)
      })

      expect(result.current.activeIds.segId).toBe('s1')
    })
  })

  describe('onWordSeek', () => {
    it('updates the active segment immediately and keeps it during seek lock', () => {
      const { result } = setup()

      act(() => {
        result.current.onAudioTick(2500)
      })
      expect(result.current.activeIds.segId).toBe('s1')

      act(() => {
        result.current.onWordSeek('s3')
      })

      expect(result.current.activeIds.segId).toBe('s3')

      act(() => {
        result.current.onAudioTick(7500)
      })

      expect(result.current.activeIds.segId).toBe('s3')
    })
  })

  describe('isFollowMode', () => {
    it('defaults to true', () => {
      const { result } = setup()
      expect(result.current.isFollowMode).toBe(true)
    })
  })

  describe('editing disables follow mode', () => {
    it('sets isFollowMode to false when editingId is provided', () => {
      const { result, rerender } = setup()

      expect(result.current.isFollowMode).toBe(true)

      rerender({ segments, editingId: 's1', speakerPopover: null, followAudio: true })

      expect(result.current.isFollowMode).toBe(false)
    })
  })

  describe('resumeFollow', () => {
    it('re-enables follow mode', () => {
      const { result, rerender } = setup()

      rerender({ segments, editingId: 's1', speakerPopover: null, followAudio: true })
      expect(result.current.isFollowMode).toBe(false)

      rerender({ segments, editingId: null, speakerPopover: null, followAudio: true })

      act(() => {
        result.current.resumeFollow()
      })

      expect(result.current.isFollowMode).toBe(true)
    })
  })

  describe('blocking state', () => {
    it('does not auto-resume follow mode when editing ends', () => {
      const { result, rerender } = setup()

      rerender({ segments, editingId: 's1', speakerPopover: null, followAudio: true })
      expect(result.current.isFollowMode).toBe(false)

      rerender({ segments, editingId: null, speakerPopover: null, followAudio: true })

      expect(result.current.isFollowMode).toBe(false)
    })
  })

  describe('user scroll detection', () => {
    it('keeps a wheel turn across a re-render, so the scroll that follows counts as the reader’s', () => {
      const container = document.createElement('div')
      const { result, rerender } = setup()
      act(() => result.current.scrollContainerRef(container))
      expect(result.current.hasUserScrolled).toBe(false)

      act(() => {
        container.dispatchEvent(new Event('wheel'))
      })
      // Any re-render before the scroll arrives, such as new segments.
      rerender({ segments: [...segments], editingId: null, speakerPopover: null, followAudio: true })
      act(() => {
        container.dispatchEvent(new Event('scroll'))
      })

      expect(result.current.hasUserScrolled).toBe(true)
    })
  })

  describe('waveform height measurement', () => {
    it('does not replace expanded height with collapsed transition measurements', () => {
      const { result } = setup()
      const waveform = document.createElement('div')
      let measuredHeight = 320

      vi.spyOn(waveform, 'getBoundingClientRect').mockImplementation(() => ({
        left: 0,
        right: 0,
        top: 0,
        bottom: measuredHeight,
        width: 0,
        height: measuredHeight,
        x: 0,
        y: 0,
        toJSON: () => {},
      }))
      Object.defineProperty(waveform, 'offsetHeight', {
        configurable: true,
        get: () => measuredHeight,
      })

      act(() => {
        result.current.expandedWaveformContainerRef(waveform)
      })

      expect(result.current.expandedWaveformHeight).toBe(320)

      act(() => {
        result.current.setWaveformCollapsed(true)
      })

      measuredHeight = 24

      act(() => {
        result.current.expandedWaveformContainerRef(waveform)
      })

      expect(result.current.expandedWaveformHeight).toBe(320)
    })

    it('ignores transient measurements while the waveform transition is settling', () => {
      const { result } = setup()
      const waveform = document.createElement('div')
      let measuredHeight = 320

      vi.spyOn(waveform, 'getBoundingClientRect').mockImplementation(() => ({
        left: 0,
        right: 0,
        top: 0,
        bottom: measuredHeight,
        width: 0,
        height: measuredHeight,
        x: 0,
        y: 0,
        toJSON: () => {},
      }))
      Object.defineProperty(waveform, 'offsetHeight', {
        configurable: true,
        get: () => measuredHeight,
      })

      act(() => {
        vi.advanceTimersByTime(350)
        result.current.expandedWaveformContainerRef(waveform)
      })
      expect(result.current.expandedWaveformHeight).toBe(320)

      act(() => {
        result.current.setWaveformCollapsed(true)
      })
      act(() => {
        result.current.setWaveformCollapsed(false)
      })

      measuredHeight = 240
      act(() => {
        result.current.expandedWaveformContainerRef(waveform)
      })
      expect(result.current.expandedWaveformHeight).toBe(320)

      measuredHeight = 320
      act(() => {
        vi.advanceTimersByTime(350)
      })
      expect(result.current.expandedWaveformHeight).toBe(320)
    })
  })
})
