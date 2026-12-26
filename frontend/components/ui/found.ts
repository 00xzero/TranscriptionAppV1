import { cn } from '@/lib/utils'

/** A result to choose, and the chosen one: Find and Replace, and search. */
export const resultClassName = (current: boolean) => cn(
  'rounded-lg border transition-colors',
  current
    ? 'border-trust-blue/30 bg-trust-blue/10 dark:bg-trust-blue/15'
    : 'border-transparent hover:bg-ink/5 dark:hover:bg-paper/5'
)

/** The words that were found, inside a result. */
export const foundTextClassName = 'rounded-sm bg-warm-highlight px-0.5 text-ink dark:bg-trust-blue dark:text-solid-foreground'

/** A key to press, as a small chip. */
export const keyClassName = 'inline-flex items-center justify-center rounded border border-ink/10 bg-ink/5 px-1.5 py-0.5 font-mono text-[11px] text-ink/70 dark:border-paper/10 dark:bg-paper/5 dark:text-paper/60'
