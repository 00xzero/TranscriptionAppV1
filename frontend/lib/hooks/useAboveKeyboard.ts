import { useEffect, type RefObject } from 'react'

/**
 * A phone lays its keyboard over the page: while what `ref` holds is there, its
 * dialog is told how much is covered (`--keyboard`), to end above that, and it
 * is kept in view.
 */
export function useAboveKeyboard(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const view = window.visualViewport
    const dialog = ref.current?.closest<HTMLElement>('[role="dialog"]')
    if (!view || !dialog) return
    const fit = () => {
      const covered = Math.round(window.innerHeight - view.height * view.scale)
      // An iPhone floats a bar above its keyboard, and only sometimes counts it as covering the page.
      dialog.style.setProperty('--keyboard', `${covered > 100 ? covered + 56 : 0}px`)
      ref.current?.scrollIntoView({ block: 'nearest' })
    }
    view.addEventListener('resize', fit)
    return () => {
      view.removeEventListener('resize', fit)
      dialog.style.removeProperty('--keyboard')
    }
  }, [ref])
}
