/**
 * The address that opens a transcript at a line. It names the line and when it
 * starts, never what was searched for: addresses are kept in history and logs.
 */
export type LineAddress = {
  lineId: string
  /** Where the line started, to find its place if it is gone. Null when the address doesn't say. */
  startMs: number | null
}

type Param = string | string[] | undefined

export function lineHref(transcriptId: string, line: { id: string; start_ms: number }): string {
  return `/editor/${transcriptId}?line=${line.id}&t=${line.start_ms}`
}

export function readLineAddress({ line, t }: { line?: Param; t?: Param }): LineAddress | null {
  if (typeof line !== 'string' || !line) return null
  return { lineId: line, startMs: typeof t === 'string' && /^\d{1,10}$/.test(t) ? Number(t) : null }
}

/** The line an address means now: the one it names, or else the one being spoken at that time. */
export function lineAt<T extends { id: string; start_ms: number; end_ms: number }>(lines: readonly T[], { lineId, startMs }: LineAddress): T | undefined {
  return lines.find(({ id }) => id === lineId)
    ?? (startMs === null ? undefined : lines.find(({ start_ms, end_ms }) => start_ms <= startMs && startMs < end_ms))
}
