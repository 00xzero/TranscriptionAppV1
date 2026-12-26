import type { ReactNode } from 'react'
import type { SearchMeaning } from '@/contracts/search'
import { markLine } from '@/core/search/marks'
import { Avatar } from '@/components/ui/avatar'
import type { SpeakerDisplay } from '@/lib/speakers/display'
import { cn } from '@/lib/utils'

const LONG_LINE = 160
/** How much of a long line to show before its first match in a list. */
const LEAD = 60

/** A line with its matches marked. `clip` starts it near the first match, for a list that shows only two rows of it. */
export function MarkedText({ text, meanings, clip = false }: {
  text: string
  meanings: readonly SearchMeaning[]
  clip?: boolean
}) {
  const { spans } = markLine(text, meanings)
  const first = spans[0]?.start ?? 0
  let at = 0
  if (clip && text.length > LONG_LINE && first > LEAD * 1.5) {
    const space = text.indexOf(' ', first - LEAD)
    at = space >= 0 && space < first ? space + 1 : first
  }
  const parts: ReactNode[] = at ? ['… '] : []
  for (const { start, end } of spans) {
    if (start < at) continue
    parts.push(text.slice(at, start), (
      // As the editor's Find marks them.
      <mark key={start} className="rounded-[2px] bg-warm-highlight text-ink dark:bg-trust-blue dark:text-solid-foreground">{text.slice(start, end)}</mark>
    ))
    at = end
  }
  parts.push(text.slice(at))
  return parts
}

export function SpeakerFace({ speaker, className }: { speaker: SpeakerDisplay; className?: string }) {
  return <Avatar size="sm" color={speaker.color} className={cn('h-5 min-w-5', className)}>{speaker.avatarText}</Avatar>
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded border border-border bg-control px-1 font-mono text-[11px] leading-none">
      {children}
    </kbd>
  )
}

/** The square before a row that isn't a person. */
export function RowIcon({ children }: { children: ReactNode }) {
  return (
    <span aria-hidden="true" className="grid h-[26px] w-[26px] shrink-0 place-items-center rounded-md bg-subtle text-muted [&_svg]:h-3.5 [&_svg]:w-3.5">
      {children}
    </span>
  )
}
