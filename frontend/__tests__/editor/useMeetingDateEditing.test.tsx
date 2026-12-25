import { beforeEach, describe, expect, test, vi, type MockedFunction } from 'vitest'
import { useState } from 'react'
import { act, renderHook, waitFor } from '@testing-library/react'
import { useMeetingDateEditing } from '@/app/(app)/editor/[id]/hooks/useMeetingDateEditing'
import { useEditorHistory } from '@/app/(app)/editor/[id]/hooks/useEditorHistory'
import { useEditorWriteQueue } from '@/app/(app)/editor/[id]/hooks/useEditorWriteQueue'
import { useSegmentHolds } from '@/app/(app)/editor/[id]/hooks/useSegmentHolds'
import { setTranscriptMeetingDate } from '@/lib/supabase/queries'

const write = setTranscriptMeetingDate as MockedFunction<typeof setTranscriptMeetingDate>
const refresh = vi.fn(async () => true)
const onSaved = vi.fn()

function useHarness(initial: string | null) {
  const [date, setDate] = useState(initial)
  const holds = useSegmentHolds()
  const history = useEditorHistory({
    enqueue: useEditorWriteQueue(), holds, reveal: () => {}, refresh, isReconnecting: () => false, reconnecting: false,
  })
  const editing = useMeetingDateEditing({
    transcriptId: 't1', meetingDate: date, setMeetingDate: setDate, onSaved, send: (call) => call(), history, holds,
  })
  return { date, history, editing }
}

describe('useMeetingDateEditing', () => {
  // What the database holds: a write that expects anything else is refused.
  let stored: string | null
  beforeEach(() => {
    stored = null
    refresh.mockClear()
    onSaved.mockClear()
    write.mockReset().mockImplementation(async (id, expected, date) => {
      if (stored !== expected && stored !== date) throw Object.assign(new Error('changed'), { code: 'SP002' })
      stored = date
      return { id, meeting_date: date } as Awaited<ReturnType<typeof setTranscriptMeetingDate>>
    })
  })

  test('saves the day, tells the lists, and undoes and redoes it', async () => {
    const { result } = renderHook(() => useHarness(null))
    act(() => result.current.editing.change('2026-05-06'))
    await waitFor(() => expect(result.current.date).toBe('2026-05-06'))
    expect(stored).toBe('2026-05-06')
    expect(onSaved).toHaveBeenLastCalledWith('2026-05-06')

    act(() => { result.current.history.undo() })
    await waitFor(() => expect(result.current.date).toBeNull())
    expect(stored).toBeNull()

    act(() => { result.current.history.redo() })
    await waitFor(() => expect(result.current.date).toBe('2026-05-06'))
    expect(stored).toBe('2026-05-06')
  })

  test('a date changed in another tab is not written over: the editor reads it again', async () => {
    const { result } = renderHook(() => useHarness(null))
    stored = '2026-04-01'
    act(() => result.current.editing.change('2026-05-06'))
    await waitFor(() => expect(refresh).toHaveBeenCalled())
    expect(stored).toBe('2026-04-01')
    expect(result.current.date).toBeNull()
  })
})
