import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** Every transcript a dialog is about to act on, in a box that scrolls, by keyboard too. */
export function TitleList({ label, transcripts, noteOf, className }: {
  label: string
  transcripts: readonly { id: string; title: string }[]
  /** What to say beside one, if anything. */
  noteOf: (id: string) => ReactNode
  className?: string
}) {
  return (
    <ul
      tabIndex={0}
      aria-label={label}
      className={cn('divide-y divide-border overflow-y-auto rounded-sm border border-border text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-trust-blue/60', className)}
    >
      {transcripts.map(({ id, title }) => {
        const note = noteOf(id)
        return (
          <li key={id} className="flex items-center justify-between gap-3 px-3 py-2">
            <span className="min-w-0 [overflow-wrap:anywhere]">{title}</span>
            {note && <span className="shrink-0 text-xs text-muted">{note}</span>}
          </li>
        )
      })}
    </ul>
  )
}
