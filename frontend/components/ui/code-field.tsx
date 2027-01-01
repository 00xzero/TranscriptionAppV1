'use client'

import { useEffect, useRef, type PointerEvent } from 'react'
import * as OneTimePasswordField from '@radix-ui/react-one-time-password-field'
import { cn } from '@/lib/utils'

const LENGTH = 6
const BOX = '[data-radix-otp-input]'

interface CodeFieldProps {
  name: string
  disabled?: boolean
  invalid?: boolean
  /** It was right: the boxes turn green. */
  accepted?: boolean
  /** Send the form once all six digits are in. Off where pressing the button is the decision. */
  autoSubmit?: boolean
  /** Put the cursor in the first box as they appear. Off where a dialog places it, or a phone's keyboard would cover what is above. `in place` doesn't scroll to it. */
  focusOnOpen?: boolean | 'in place'
  'aria-labelledby'?: string
  'aria-describedby'?: string
}

/**
 * Six boxes for a code, emailed or from an authenticator app, on Radix's OneTimePasswordField (0.2.1, an
 * unstable preview: this wrapper is the one place to change if its API
 * moves). It takes a pasted code and the phone's one-time-code autofill.
 */
export function CodeField({ name, disabled, invalid, accepted, autoSubmit = true, focusOnOpen = true, ...rest }: CodeFieldProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const openedRef = useRef(false)

  // Radix takes `autoFocus` but does nothing with it, and the boxes can appear
  // disabled, when they can't take the cursor: so once, when first enabled.
  useEffect(() => {
    if (!focusOnOpen || disabled || openedRef.current) return
    openedRef.current = true
    rootRef.current?.querySelector<HTMLInputElement>(BOX)?.focus({ preventScroll: focusOnOpen === 'in place' })
  }, [disabled, focusOnOpen])

  // In place of Radix's own, which puts off selecting a box that already has
  // the cursor until the next frame. Selecting also moves the cursor, so a late
  // frame took it back to the first box while someone was typing, and the first
  // digit was overwritten. Moved at once, it can't arrive late.
  const pressBox = (event: PointerEvent<HTMLInputElement>) => {
    event.preventDefault()
    const boxes = [...(rootRef.current?.querySelectorAll<HTMLInputElement>(BOX) ?? [])]
    const nextEmpty = boxes.find((box) => box.value === '')
    const pressed = event.currentTarget
    const box = pressed.value === '' && nextEmpty ? nextEmpty : pressed
    box.focus()
  }

  return (
    <OneTimePasswordField.Root
      ref={rootRef}
      name={name}
      autoSubmit={autoSubmit}
      disabled={disabled}
      validationType="numeric"
      className="flex justify-center gap-2"
      {...rest}
    >
      {Array.from({ length: LENGTH }, (_, index) => (
        <OneTimePasswordField.Input
          key={index}
          onPointerDown={pressBox}
          // The press leaves a caret; selected, the next digit replaces this one.
          onClick={(event) => {
            if (document.activeElement === event.currentTarget) event.currentTarget.select()
          }}
          aria-invalid={invalid || undefined}
          className={cn(
            // Narrower where six don't fit.
            'h-12 w-11 min-w-0 rounded-sm border border-border bg-field/50 text-center font-mono text-xl text-foreground transition-colors',
            'focus:border-accent focus:bg-field focus:outline-hidden disabled:opacity-50',
            'aria-invalid:border-ember-red',
            accepted && 'selection:bg-transparent border-emerald-700 bg-emerald-700/10 text-emerald-700 disabled:opacity-100 dark:border-emerald-300 dark:text-emerald-300'
          )}
        />
      ))}
      <OneTimePasswordField.HiddenInput />
    </OneTimePasswordField.Root>
  )
}
