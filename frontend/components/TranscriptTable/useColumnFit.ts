import { startTransition, useCallback, useLayoutEffect, useRef, useState } from 'react'
import { fitColumns, UNDER_TITLE, type ColumnFit, type TranscriptColumn } from './fit'

/** Whether every row looks the same. Of the columns left out, only those written under the title show in it. */
const sameFit = (a: ColumnFit | null, b: ColumnFit) =>
  a !== null && a.template === b.template && (a.tags === b.tags || !b.shown.includes('tags')) && a.compact === b.compact &&
  a.shown.join() === b.shown.join() && UNDER_TITLE.every((column) => a.lost.includes(column) === b.lost.includes(column))

/**
 * How the columns fit the element given `ref`, measured before it is first
 * painted: null until then, so the rows are drawn once. It is the same object
 * until something about it changes, not at every pixel, so the rows aren't
 * drawn again while a window is dragged or the sidebar folds.
 */
export function useColumnFit(wanted: readonly TranscriptColumn[]) {
  const ref = useRef<HTMLDivElement>(null)
  const [fit, setFit] = useState<ColumnFit | null>(null)

  const measure = useCallback(() => {
    // Without a layout (tests) every column has room.
    const next = fitColumns(ref.current?.clientWidth || 1200, wanted)
    setFit((current) => (sameFit(current, next) ? current : next))
  }, [wanted])

  const measured = useRef(false)
  useLayoutEffect(() => {
    // Other columns chosen later draw every row again, which the menu they were chosen in needn't wait for.
    if (measured.current) startTransition(measure)
    else measure()
    measured.current = true
    if (!ref.current || typeof ResizeObserver === 'undefined') return
    // A long list takes a moment to draw again; the resize itself doesn't wait for it.
    const observer = new ResizeObserver(() => startTransition(measure))
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [measure])

  return { ref, fit }
}
