'use client'

import type { ReactNode } from 'react'
import { GuardedLink as Link } from '@/lib/recording/guardedNavigation'

export function ProjectList({ children }: { children: ReactNode }) {
  return (
    <div className="divide-y divide-border rounded-sm border border-border bg-panel">
      {children}
    </div>
  )
}

/** A section's heading, with what `meta` says at the end of its line. */
export function ListSectionHeading({ id, title, meta }: {
  id: string
  title: ReactNode
  meta: ReactNode
}) {
  return (
    <div className="mb-3 flex items-baseline justify-between gap-3 border-b border-border pb-2">
      <h2 id={id} className="font-serif text-2xl text-foreground">
        {title}
      </h2>
      <span className="shrink-0 font-mono text-xs tabular-nums text-muted">{meta}</span>
    </div>
  )
}

/** "83", or "12 of 83" while some are left out. The heading beside it says of what; a screen reader is told again. */
export function ListCount({ shown, total, noun }: { shown: number; total: number; noun: string }) {
  return (
    <>
      {shown === total ? total : `${shown} of ${total}`}
      <span className="sr-only"> {total === 1 ? noun : `${noun}s`}</span>
    </>
  )
}

export function ListRowSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="flex min-h-18 animate-pulse items-center justify-between p-4"
    >
      <div className="flex min-w-0 flex-1 items-center gap-4">
        <div className="h-10 w-10 shrink-0 rounded-sm bg-subtle" />
        <div className="min-w-0 flex-1 space-y-2">
          <div className="h-3 w-36 max-w-full rounded-sm bg-subtle" />
          <div className="h-2 w-52 max-w-full rounded-sm bg-subtle" />
        </div>
      </div>
      <div className="flex items-center gap-4">
        <div className="hidden h-2 w-16 rounded-sm bg-subtle md:block" />
        <div className="h-8 w-8 rounded-full bg-subtle" />
      </div>
    </div>
  )
}

/** A transcript as two lines of text, for a list inside a dialog. `action` stands outside the link. */
export function CompactTranscriptRow({ id, title, detail, action, testId }: {
  id: string
  title: string
  detail: ReactNode
  action?: ReactNode
  testId?: string
}) {
  return (
    <div data-testid={testId} className="group flex min-h-16 items-center gap-3 px-4 py-3 transition-colors hover:bg-subtle">
      <Link href={`/editor/${id}`} prefetch={false} title={`Open ${title}`} className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-ink transition-colors group-hover:text-trust-blue dark:text-paper">
          {title}
        </p>
        <p className="truncate font-mono text-[11px] text-muted dark:text-paper/50">{detail}</p>
      </Link>
      {action}
    </div>
  )
}
