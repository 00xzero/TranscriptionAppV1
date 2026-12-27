import type { MoveTranscriptsResult } from '@/contracts/db'

const transcripts = (count: number) => `${count} transcript${count === 1 ? '' : 's'}`
const sentences = (...parts: (string | false)[]) => parts.filter(Boolean).join(' ') || undefined
const gone = (count: number) => count > 0 && (count === 1 ? '1 no longer exists.' : `${count} no longer exist.`)

/** What a move did, in words. `place` is where they were moved to. */
export function moveReport(
  { moved, already_there, missing }: MoveTranscriptsResult,
  place: string,
  titleOf: (id: string) => string
): { title: string; description?: string } {
  const there = already_there.length
  if (moved.length === 0) {
    return {
      title: there === 1 ? `“${titleOf(already_there[0])}” was already in ${place}` : `Those transcripts were already in ${place}`,
      description: sentences(gone(missing.length)),
    }
  }
  return {
    title: `Moved ${moved.length === 1 ? `“${titleOf(moved[0].id)}”` : transcripts(moved.length)} to ${place}`,
    description: sentences(there > 0 && `${there} ${there === 1 ? 'was' : 'were'} already there.`, gone(missing.length)),
  }
}

/** Transcripts that left one project together, and so go back together. Null is Unfiled. */
export type MoveOrigin = { projectId: string | null; ids: string[] }

/** By the project each came from, as the database said when it moved them: the page may have shown an older one. */
export function moveOrigins(moved: MoveTranscriptsResult['moved']): MoveOrigin[] {
  const origins = new Map<string | null, string[]>()
  for (const { id, from_project_id } of moved) {
    const ids = origins.get(from_project_id)
    if (ids) ids.push(id)
    else origins.set(from_project_id, [id])
  }
  return [...origins].map(([projectId, ids]) => ({ projectId, ids }))
}

/** How an Undo has gone so far, in transcripts. */
export type UndoTally = {
  returned: number
  /** Moved again since, by the person or in another tab. */
  elsewhere: number
  missing: number
  /** Their project has been deleted. */
  stranded: number
}
export const NOTHING_UNDONE: UndoTally = { returned: 0, elsewhere: 0, missing: 0, stranded: 0 }

/** What an Undo did, in words. `place` is where the move had put them. */
export function undoReport({ returned, elsewhere, missing, stranded }: UndoTally, place: string) {
  const description = sentences(
    elsewhere > 0 && (elsewhere === 1
      ? '1 has been moved somewhere else since, so it stayed there.'
      : `${elsewhere} have been moved somewhere else since, so they stayed there.`),
    stranded > 0 && `${stranded} stayed in ${place}, because the project ${stranded === 1 ? 'it' : 'they'} came from no longer exists.`,
    gone(missing)
  )
  return { title: returned > 0 ? `Moved ${transcripts(returned)} back` : 'Couldn’t undo the move', description }
}

/** An Undo whose answer never came, with `left` transcripts still to be heard of. */
export function undoUnconfirmedReport({ returned }: UndoTally, left: number, place: string) {
  return {
    title: 'Couldn’t confirm the undo',
    description: `${returned > 0 ? `${transcripts(returned)} went back. ` : ''}${transcripts(left)} may still be in ${place}.`,
  }
}
