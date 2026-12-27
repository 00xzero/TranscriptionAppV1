import * as React from 'react'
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

/** 62px with its line. What is reached by keyboard scrolls clear of the heading row. */
export function TableRow({ className, ...props }: DivProps) {
  return (
    <div
      role="row"
      className={cn(
        ROW,
        'skip-offscreen min-h-[62px] border-b border-border transition-colors [--row-content:61px] last:border-b-0 hover:bg-subtle',
        '[&_:is(a,button)]:scroll-mt-10',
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
