import type { ReactNode } from 'react'
import { CircleAlert, Info } from 'lucide-react'
import { cn } from '@/lib/utils'

/** A message beside a form: an icon and a line of text, red for an error. A field's own is named by its aria-describedby. */
export function FieldMessage({ tone, id, className, children }: {
  tone: 'error' | 'notice'
  id?: string
  className?: string
  children: ReactNode
}) {
  const Icon = tone === 'error' ? CircleAlert : Info
  return (
    <p
      id={id}
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn('flex items-start gap-1.5 text-[0.8125rem] text-foreground', className)}
    >
      <Icon
        aria-hidden="true"
        strokeWidth={2}
        className={cn('mt-[2px] h-3.5 w-3.5 shrink-0', tone === 'error' ? 'text-ember-red' : 'text-accent')}
      />
      <span>{children}</span>
    </p>
  )
}
