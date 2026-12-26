'use client'

import type { ReactNode } from 'react'
import { GuardedLink as Link } from '@/lib/recording/guardedNavigation'
import { cn } from '@/lib/utils'
import { RelativeTime } from './RelativeTime'

export function ProjectList({ children }: { children: ReactNode }) {
  return (
    <div className="divide-y divide-border rounded-sm border border-border bg-panel">
      {children}
    </div>
  )
}

export function ListSectionHeading({ id, title, meta, as: Heading = 'h2' }: {
  id: string
  title: string
  meta: string
  /** `h1` where the list is the whole page. */
  as?: 'h1' | 'h2'
}) {
  return (
    <div className="mb-3 flex items-baseline justify-between border-b border-border pb-2">
      <Heading id={id} className="font-serif text-2xl text-foreground">
        {title}
      </Heading>
      <span className="font-mono text-xs text-muted">{meta}</span>
    </div>
  )
}

export function ProjectListSkeleton() {
  return (
    <ProjectList>
      {[0, 1, 2].map((row) => (
        <ListRowSkeleton key={row} />
      ))}
    </ProjectList>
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

interface ListRowProps {
  testId: string
  /** Omit to render the row's main area inert. */
  href?: string
  title?: string
  updatedAt: string
  actions?: ReactNode
  className?: string
  children: ReactNode
}

export function ListRow({ testId, href, title, updatedAt, actions, className, children }: ListRowProps) {
  const mainClassName = 'flex min-w-0 flex-1 items-center gap-4'

  return (
    <div
      data-testid={testId}
      className={cn(
        'sm:skip-offscreen group flex min-h-18 items-center justify-between p-4 transition-colors hover:bg-subtle',
        className
      )}
    >
      {href ? (
        <Link href={href} title={title} className={mainClassName}>
          {children}
        </Link>
      ) : (
        <div className={mainClassName}>{children}</div>
      )}
      <div className="flex items-center gap-4">
        <span className="hidden font-sans text-xs text-muted md:block dark:text-paper/60">
          <RelativeTime date={updatedAt} />
        </span>
        {actions}
      </div>
    </div>
  )
}
