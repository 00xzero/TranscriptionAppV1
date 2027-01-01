import { useEffect, useRef, type RefObject } from 'react'
import { hasMovedOn } from '@/lib/hasMovedOn'

const SHAKE: Keyframe[] = [
  { transform: 'translateX(0)' },
  { transform: 'translateX(-8px)' },
  { transform: 'translateX(7px)' },
  { transform: 'translateX(-5px)' },
  { transform: 'translateX(3px)' },
  { transform: 'translateX(-1px)' },
  { transform: 'translateX(0)' },
]

/** A short sideways shake that settles, as a login window does; none for anyone who asked for less motion. */
function shake(element: HTMLElement | null) {
  if (!element?.animate) return
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
  element.animate(SHAKE, { duration: 400, easing: 'ease-out' })
}

/**
 * What was typed was refused: the cursor goes back in for a fresh try, and the
 * field shakes. `refusal` is a new object for each, or null. It waits until the
 * form is no longer `busy`: a disabled field can't take the cursor, and by then
 * React has emptied the form. Someone who has
 * gone to something outside the form meanwhile keeps the cursor there.
 *
 * Put `shakeRef` around the field. `fieldRef` is for one that isn't the first inside it.
 */
export function useRefusedField(refusal: object | null, busy: boolean): {
  fieldRef: RefObject<HTMLInputElement | null>
  shakeRef: RefObject<HTMLDivElement | null>
} {
  const fieldRef = useRef<HTMLInputElement>(null)
  const shakeRef = useRef<HTMLDivElement>(null)
  const answeredRef = useRef<object | null>(null)

  useEffect(() => {
    if (busy || !refusal || answeredRef.current === refusal) return
    answeredRef.current = refusal
    const box = fieldRef.current ?? shakeRef.current?.querySelector<HTMLInputElement>('input:not([type="hidden"])')
    if (!hasMovedOn(shakeRef.current?.closest('form'))) box?.focus()
    shake(shakeRef.current)
  }, [refusal, busy])

  return { fieldRef, shakeRef }
}
