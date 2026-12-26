import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { cn } from '@/lib/utils'

/** Which key was just pressed, for the moment its button lights up. */
export function usePressedKey() {
  const [pressed, setPressed] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const press = useCallback((key: string) => {
    clearTimeout(timer.current)
    setPressed(key)
    timer.current = setTimeout(() => setPressed(null), 150)
  }, [])
  return [pressed, press] as const
}

/** The up and down buttons of a list that the arrow keys move through: Find and Replace, and search. */
export function StepArrows({ previous, next, pressed, onPrevious, onNext, canPrevious, canNext, keepFocus = false }: {
  /** What each button does: its name and tooltip. */
  previous: string
  next: string
  pressed: string | null
  onPrevious: () => void
  onNext: () => void
  canPrevious: boolean
  canNext: boolean
  /** A click leaves the focus where it was, such as the box being typed in. */
  keepFocus?: boolean
}) {
  const arrow = (label: string, key: string, Icon: typeof ChevronUp, enabled: boolean, onClick: () => void) => (
    <button
      type="button"
      onMouseDown={keepFocus ? (event) => event.preventDefault() : undefined}
      onClick={enabled ? onClick : undefined}
      // Not `disabled`, which would drop the keyboard's place on reaching the end.
      aria-disabled={!enabled || undefined}
      aria-label={label}
      title={label}
      className={cn(
        'flex h-7 w-7 items-center justify-center rounded-md border transition-colors aria-disabled:cursor-default aria-disabled:opacity-30',
        pressed === key
          ? 'border-ink/20 bg-ink/10 text-ink/80 dark:border-paper/20 dark:bg-paper/10 dark:text-paper/70'
          : cn('border-ink/10 bg-ink/5 text-ink/60 dark:border-paper/10 dark:bg-paper/5 dark:text-paper/50', enabled && 'hover:bg-ink/10 dark:hover:bg-paper/10')
      )}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
    </button>
  )
  return (
    <div className="flex items-center gap-2">
      {arrow(previous, 'ArrowUp', ChevronUp, canPrevious, onPrevious)}
      {arrow(next, 'ArrowDown', ChevronDown, canNext, onNext)}
    </div>
  )
}
