import type { ReactNode } from 'react'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/utils'

/**
 * A button's words, with a spinner in their place while it works. The words
 * keep their space, so nothing moves, and stay the button's accessible name.
 */
export function BusyLabel({ busy, children }: { busy: boolean; children: ReactNode }) {
  return (
    <span className="relative inline-flex items-center justify-center">
      <span className={cn(busy && 'opacity-0')}>{children}</span>
      {busy && <Spinner className="absolute h-4 w-4 motion-reduce:animate-none" />}
    </span>
  )
}
