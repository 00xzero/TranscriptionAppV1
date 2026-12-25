import { useCallback, useEffect, useRef } from 'react'
import { fetchTranscriptById, setTranscriptMeetingDate } from '@/lib/supabase/queries'
import { SendClosed, type Send } from '@/lib/editor/untilAnswered'
import { changedSince } from '@/core/db-errors'
import type { EditorHistory, HistoryStep } from './useEditorHistory'
import type { SegmentHolds } from './useSegmentHolds'

const TOUCHES = ['date'] as const

/**
 * Changing the day of the meeting, as steps of the editor's history, written
 * through the write queue as the title is. Null is the day the transcript was
 * added.
 */
export function useMeetingDateEditing({ transcriptId, meetingDate, setMeetingDate, onSaved, send, history, holds }: {
  transcriptId: string
  meetingDate: string | null
  setMeetingDate: (date: string | null) => void
  onSaved: (date: string | null) => void
  send: Send
  history: EditorHistory
  holds: SegmentHolds
}) {
  const { original } = history
  const { blocked } = holds
  // The date as the database holds it, as far as this editor knows.
  const current = useRef(meetingDate)
  useEffect(() => { current.current = meetingDate }, [meetingDate])

  const change = useCallback((after: string | null) => {
    const before = current.current
    if (after === before || blocked(TOUCHES)) return

    // Runs inside the write queue, expecting the date it replaces.
    const write = async (expected: string | null, date: string | null) => {
      if (current.current !== expected) throw changedSince('The meeting date changed since')
      const row = await send(() => setTranscriptMeetingDate(transcriptId, expected, date))
      current.current = row.meeting_date
      setMeetingDate(row.meeting_date)
      onSaved(row.meeting_date)
    }
    const step: HistoryStep = {
      label: 'meeting date', failure: "Couldn't change the meeting date", scope: 'date', touches: TOUCHES,
      target: () => ({ title: true }),
      async run(dir, applied) {
        await write(dir === 'undo' ? after : before, dir === 'undo' ? before : after)
        applied()
      },
    }
    original(step, () => write(before, after))
  }, [blocked, original, send, transcriptId, setMeetingDate, onSaved])

  /** Reads the date again, for one changed in another tab. Runs inside the write queue. */
  const refresh = useCallback(async () => {
    try {
      const row = await send(() => fetchTranscriptById(transcriptId))
      if (!row) return
      const changed = row.meeting_date !== current.current
      current.current = row.meeting_date
      setMeetingDate(row.meeting_date)
      if (changed) onSaved(row.meeting_date)
    } catch (error) {
      if (!(error instanceof SendClosed)) console.error(`Failed to refresh the meeting date of transcript ${transcriptId}:`, error)
    }
  }, [send, transcriptId, setMeetingDate, onSaved])

  return { change, refresh, blocked: blocked(TOUCHES) }
}
