import * as React from 'react'
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react'
import { cn } from '@/lib/utils'

/*
  A table whose rows are grids, so that rows off screen can be skipped
  (skip-offscreen does nothing on a real table row), with the roles that make
  it a table to a screen reader. Give the Table `--table-columns`, a
  `grid-template-columns` that every row shares.

  The heading row stays in view under the page's header as the list scrolls.
  That needs every box between it and the scrolling page to leave overflow
  alone: don't wrap a Table in a scroller, and don't clip it.
*/

type DivProps = React.ComponentPropsWithRef<'div'>

const ROW = 'grid grid-cols-(--table-columns) items-center'

export function Table({ className, ...props }: DivProps) {
  return <div role="table" className={cn('rounded-sm border border-border bg-panel text-[13px] text-muted', className)} {...props} />
}

export function TableHeader({ className, ...props }: DivProps) {
  return <div role="rowgroup" className={cn('sticky top-(--header-height) z-10 rounded-t-sm border-b border-border bg-surface', className)} {...props} />
}

export function TableBody(props: DivProps) {
  return <div role="rowgroup" {...props} />
}

export function TableHeaderRow({ className, ...props }: DivProps) {
  return <div role="row" className={cn(ROW, 'h-10', className)} {...props} />
}

/** 62px with its line. What is reached by keyboard scrolls clear of the heading row, and of a bar over the foot of the page. */
export function TableRow({ className, ...props }: DivProps) {
  return (
    <div
      role="row"
      className={cn(
        ROW,
        'skip-offscreen min-h-[62px] border-b border-border transition-colors [--row-content:61px] last:border-b-0 hover:bg-subtle',
        '[&_:is(a,button,input)]:scroll-mb-20 [&_:is(a,button,input)]:scroll-mt-10',
        className
      )}
      {...props}
    />
  )
}

export function TableHead({ className, ...props }: DivProps) {
  return <div role="columnheader" className={cn('min-w-0 px-1.5 text-xs font-medium md:px-2.5', className)} {...props} />
}

export function TableCell({ className, ...props }: DivProps) {
  return <div role="cell" className={cn('min-w-0 px-1.5 md:px-2.5', className)} {...props} />
}

/** A row's name, and a link in a row. */
export const ROW_NAME = 'truncate text-sm font-medium leading-[22px] text-foreground md:text-[15px]'
export const ROW_LINK = 'rounded-xs hover:text-trust-blue hover:underline hover:underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-trust-blue/60'

/** A cell with nothing in it. */
export const NothingHere = () => <><span aria-hidden="true">–</span><span className="sr-only">None</span></>

/** The line under a name: what there is to say, with a dot between each. */
export function CompactLine({ children, wrap = false, dropLast = false }: {
  children: readonly React.ReactNode[]
  /** For parts that must all be read: on the narrowest phones they take a second line. */
  wrap?: boolean
  /** The last part, if it is text, is left out whole where it has no room, sooner than shorten the ones before it. */
  dropLast?: boolean
}) {
  const parts = children.filter(Boolean)
  if (parts.length === 0) return null
  return (
    <div className={cn('flex min-h-[18px] min-w-0 items-center gap-x-1.5 text-xs leading-[18px] tabular-nums', wrap && 'flex-wrap')}>
      {parts.map((part, index) => {
        const dot = index > 0 && <span aria-hidden="true">·</span>
        const text = typeof part === 'string'
        if (dropLast && dot && text && index === parts.length - 1) {
          // It gets the room the others leave. In less than its own width it wraps past the
          // nothing before it, on to a line out of sight: only text may, as a link there could be tabbed to.
          return (
            <span key={index} className="flex h-[18px] min-w-0 grow basis-0 flex-wrap overflow-clip before:h-full before:w-px before:content-['']">
              <span className="flex shrink-0 gap-x-1.5">{dot}{part}</span>
            </span>
          )
        }
        return (
          <React.Fragment key={index}>
            {dot}
            {text ? <span className="shrink-0">{part}</span> : part}
          </React.Fragment>
        )
      })}
    </div>
  )
}

/** Which way a heading sorts, as TanStack Table says it. */
export type Sorted = 'asc' | 'desc' | false
const SORT_NAME = { asc: 'ascending', desc: 'descending' } as const
export const ariaSort = (sorted: Sorted) => (sorted ? SORT_NAME[sorted] : undefined)

/** A heading's button: a press sorts by it, and another turns it round. */
export function SortButton({ label, sorted, onSort, describe = false }: {
  label: string
  sorted: Sorted
  onSort: ((event: unknown) => void) | undefined
  /** Says its direction itself, where the heading cell's `aria-sort` is another column's. */
  describe?: boolean
}) {
  const Icon = sorted === 'asc' ? ArrowUp : sorted === 'desc' ? ArrowDown : ChevronsUpDown
  return (
    <button
      type="button"
      aria-label={describe && sorted ? `${label}, sorted ${SORT_NAME[sorted]}` : undefined}
      onClick={onSort}
      className={cn(
        'group/sort -ml-1.5 inline-flex h-7 min-w-0 items-center gap-1 rounded-sm px-1.5 transition-colors hover:bg-subtle hover:text-foreground',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-trust-blue/60',
        sorted && 'text-foreground'
      )}
    >
      <span className="truncate">{label}</span>
      <Icon
        aria-hidden="true"
        className={cn(
          'h-3.5 w-3.5 shrink-0',
          !sorted && 'opacity-0 transition-opacity group-hover/sort:opacity-60 group-focus-visible/sort:opacity-60'
        )}
      />
    </button>
  )
}

/** While a list is read: as tall as its rows, so little moves when they come. */
export function TableSkeleton({ search = false }: {
  /** With the search field above it. */
  search?: boolean
}) {
  return (
    <div aria-hidden="true" className="animate-pulse space-y-3">
      {search && <div className="h-[34px] max-w-[340px] rounded-sm bg-subtle" />}
      <div className="divide-y divide-border rounded-sm border border-border bg-panel">
        <div className="h-10 rounded-t-sm bg-surface" />
        {[0, 1, 2, 3, 4].map((row) => (
          <div key={row} data-testid="skeleton-row" className="flex h-[62px] items-center gap-6 px-[18px]">
            <div className="h-3 w-48 max-w-1/2 rounded-sm bg-subtle" />
            <div className="ml-auto h-2.5 w-20 rounded-sm bg-subtle" />
          </div>
        ))}
      </div>
    </div>
  )
}
