import { Check, Minus } from 'lucide-react'
import type { ComponentPropsWithoutRef } from 'react'
import { cn } from '@/lib/utils'

type CheckboxProps = Omit<ComponentPropsWithoutRef<'input'>, 'type' | 'checked' | 'onChange'> & {
  /** `mixed`: some of what it stands for is ticked. */
  checked: boolean | 'mixed'
  /** `range`: Shift was held, which asks for everything from the last one ticked. */
  onChange: (checked: boolean, range: boolean) => void
}

/**
 * A tick box that fills its parent, which must be positioned: the whole of it
 * takes the press, and the box is drawn in the middle. Its colours change at
 * once: fading thousands together holds up the page.
 */
export function Checkbox({ checked, onChange, className, ...props }: CheckboxProps) {
  const Icon = checked === 'mixed' ? Minus : Check
  return (
    <>
      <input
        type="checkbox"
        checked={checked === true}
        ref={(input) => { if (input) input.indeterminate = checked === 'mixed' }}
        onChange={(event) => onChange(event.target.checked, (event.nativeEvent as MouseEvent).shiftKey === true)}
        // Shift and a press would also select the text between.
        onMouseDown={(event) => {
          if (!event.shiftKey) return
          event.preventDefault()
          event.currentTarget.focus()
        }}
        className={cn('peer absolute inset-0 h-full w-full cursor-pointer appearance-none outline-none disabled:cursor-not-allowed', className)}
        {...props}
      />
      <span
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute left-1/2 top-1/2 flex h-4 w-4 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-[3px] border',
          'peer-focus-visible:ring-2 peer-focus-visible:ring-trust-blue/60 peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-panel peer-disabled:opacity-35',
          checked ? 'border-accent bg-accent text-accent-foreground' : 'border-foreground/45 peer-hover:border-foreground'
        )}
      >
        {checked && <Icon className="h-3 w-3" strokeWidth={3.5} />}
      </span>
    </>
  )
}
