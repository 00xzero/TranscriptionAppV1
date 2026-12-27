import { useCallback, useMemo, useState } from 'react'
import { useTranscriptsData } from '@/lib/projects/ProjectsProvider'
import { useDeletes } from './deleteQueue'

const NONE: ReadonlySet<string> = new Set()

/**
 * Which transcripts are ticked on a page. It belongs to the page and not to
 * its list, which goes while a move empties it and may have to come back; going
 * elsewhere clears it.
 *
 * Searching, filtering and changes made elsewhere leave it alone: one that has
 * left the page's list is still ticked, and counted as not shown. Only one that
 * no longer exists, or is being deleted, drops out, and that is worked out
 * rather than unticked, so one that is let go of has its tick back.
 */
export function useTranscriptSelection() {
  const { transcripts } = useTranscriptsData()
  const { deleting } = useDeletes()
  const [marked, setMarked] = useState(NONE)
  /** Those ticked when only they were asked for. Unticking one there leaves it in view. */
  const [kept, setKept] = useState<ReadonlySet<string> | null>(null)

  const ticked = useMemo(() => {
    if (marked.size === 0) return marked
    return new Set(transcripts.flatMap(({ id }) => (marked.has(id) && !deleting.has(id) ? [id] : [])))
  }, [marked, transcripts, deleting])
  const only = useMemo(() => {
    const rows = kept ? transcripts.filter(({ id }) => kept.has(id)) : []
    return rows.length > 0 ? rows : null
  }, [kept, transcripts])

  /** Ticks or unticks these. */
  const tick = useCallback((ids: readonly string[], on: boolean) => setMarked((current) => {
    const next = new Set(current)
    for (const id of ids) {
      if (on) next.add(id)
      else next.delete(id)
    }
    return next
  }), [])
  /** Unticks all but these. */
  const keep = useCallback((ids: ReadonlySet<string>) => {
    setMarked(ids)
    setKept(null)
  }, [])
  const clear = useCallback(() => keep(NONE), [keep])

  return {
    ticked,
    tick,
    keep,
    clear,
    /** The rows to show in place of the list, while only the ticked ones were asked for. */
    only,
    showOnly: () => setKept(ticked),
    showAll: () => setKept(null),
  }
}

export type TranscriptSelection = ReturnType<typeof useTranscriptSelection>
