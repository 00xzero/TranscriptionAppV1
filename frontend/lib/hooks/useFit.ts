import { startTransition, useCallback, useLayoutEffect, useRef, useState } from 'react'

/**
 * What `fitTo` makes of the width of the element given `ref`, measured before
 * it is first painted: null until then, so rows are drawn once. It is the same
 * object until something in it changes, not at every pixel, so rows aren't
 * drawn again while a window is dragged or the sidebar folds.
 */
export function useFit<T extends object>(fitTo: (width: number) => T) {
  const ref = useRef<HTMLDivElement>(null)
  const [fit, setFit] = useState<T | null>(null)

  const measure = useCallback(() => {
    // Without a layout (tests) everything has room.
    const next = fitTo(ref.current?.clientWidth || 1200)
    setFit((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next))
  }, [fitTo])

  useLayoutEffect(() => {
    measure()
    if (!ref.current || typeof ResizeObserver === 'undefined') return
    // A long list takes a moment to draw again; the resize itself doesn't wait for it.
    const observer = new ResizeObserver(() => startTransition(measure))
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [measure])

  return { ref, fit }
}
