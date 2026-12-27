'use client'

import { useMemo, type CSSProperties, type ReactNode, type Ref } from 'react'
import { columnVisibilityFeature, rowSortingFeature, tableFeatures, useTable, type Column, type ColumnDef } from '@tanstack/react-table'
import { ariaSort, SortButton, Table, TableBody, TableCell, TableHead, TableHeader, TableHeaderRow } from '@/components/ui/table'
import { cn } from '@/lib/utils'

export type Sort<K extends string> = { id: K; desc: boolean }
/** `descFirst`: the first press puts the largest or newest first. */
export type Heading<K extends string> = { id: K; header: string; descFirst: boolean }
/** Which columns after the first there is room for, and `grid-template-columns` for every row. */
export type TableFit<K extends string> = { shown: readonly K[]; template: string }

// The rows and their sorting are the caller's: TanStack keeps the headings.
const features = tableFeatures({ columnVisibilityFeature, rowSortingFeature })
const NO_ROWS: never[] = []

/** Rows under headings that sort them. */
export function SortedTable<K extends string>({ ref, label, headings, fit, sort, onSort, beside, actions = false, empty, children }: {
  ref?: Ref<HTMLDivElement>
  label: string
  /** A constant. The first is the name, which always has a column. */
  headings: readonly Heading<K>[]
  /** Null until the table is measured: only its box is drawn. */
  fit: TableFit<K> | null
  sort: Sort<K>
  onSort: (sort: Sort<K>) => void
  /** Its heading stands beside the name's while it has no column, as its value stands under the name. */
  beside: K
  /** Whether the rows end with a cell of actions. */
  actions?: boolean
  /** Shown under the headings in place of rows. */
  empty?: ReactNode
  /** The rows, in order. */
  children?: ReactNode
}) {
  const columns = useMemo(() => headings.map(({ id, header, descFirst }): ColumnDef<typeof features, never> =>
    ({ id, header, accessorFn: () => null, sortDescFirst: descFirst })), [headings])
  const first = headings[0].id
  const table = useTable({
    features,
    columns,
    data: NO_ROWS,
    manualSorting: true,
    enableSortingRemoval: false,
    enableMultiSort: false,
    state: {
      sorting: [sort],
      columnVisibility: Object.fromEntries(headings.map(({ id }) => [id, id === first || !!fit?.shown.includes(id)])),
    },
    onSortingChange: (change) => onSort((typeof change === 'function' ? change([sort]) : change)[0] as Sort<K>),
  })
  const besideName = fit && !fit.shown.includes(beside) && table.getColumn(beside)

  return (
    <Table ref={ref} aria-label={label} style={{ '--table-columns': fit?.template } as CSSProperties}>
      {fit && (
        <>
          <TableHeader>
            <TableHeaderRow>
              {table.getVisibleLeafColumns().map((column) => (
                <TableHead
                  key={column.id}
                  aria-sort={ariaSort(column.getIsSorted())}
                  className={cn('flex gap-3.5', column.id === first && 'pl-3 md:pl-[18px]')}
                >
                  <SortHeading column={column} />
                  {column.id === first && besideName && <SortHeading column={besideName} describe />}
                </TableHead>
              ))}
              {actions && <TableHead className="px-0 md:px-0"><span className="sr-only">Actions</span></TableHead>}
            </TableHeaderRow>
          </TableHeader>
          <TableBody>
            {empty ? (
              <div role="row">
                <TableCell className="px-4 py-8 text-center text-sm md:px-4">{empty}</TableCell>
              </div>
            ) : children}
          </TableBody>
        </>
      )}
    </Table>
  )
}

function SortHeading({ column, describe }: { column: Column<typeof features, never>; describe?: boolean }) {
  return (
    <SortButton
      label={column.columnDef.header as string}
      sorted={column.getIsSorted()}
      onSort={column.getToggleSortingHandler()}
      describe={describe}
    />
  )
}
