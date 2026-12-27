import { startTransition, useCallback, useLayoutEffect, useRef, useState } from 'react'

const sameContent = (a: object, b: object) => JSON.stringify(a) === JSON.stringify(b)

/**
 * What `fitTo` makes of the width of the element given `ref`, measured before
 * it is first painted: null until then, so rows are drawn once. It is the same
 * object until something in it changes, not at every pixel, so rows aren't
 * drawn again while a window is dragged or the sidebar folds. Give `same` a
 * constant: whether two of them would draw every row alike.
 */
export function useFit<T extends object>(
  fitTo: (width: number) => T,
  same: (a: T, b: T) => boolean = sameContent
) {
  const ref = useRef<HTMLDivElement>(null)
  const [fit, setFit] = useState<T | null>(null)

  const measure = useCallback(() => {
    // Without a layout (tests) everything has room.
    const next = fitTo(ref.current?.clientWidth || 1200)
    setFit((current) => (current && same(current, next) ? current : next))
  }, [fitTo, same])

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
