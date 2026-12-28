'use client'

import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { Check, Columns3, GripVertical, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { DEFAULT_PREFERENCES, type TranscriptColumnChoice } from '@/contracts/preferences'
import { usePreferences } from '@/lib/settings/usePreferences'
import { cn } from '@/lib/utils'
import { fitColumns, UNDER_TITLE, type TranscriptColumn } from './fit'
import { COLUMN_NAMES } from './TranscriptTable'

const ITEM = 'min-h-9 gap-2.5 py-1 pl-3 pr-1 text-[13px]'

function moved(columns: readonly TranscriptColumnChoice[], id: TranscriptColumn, to: number): TranscriptColumnChoice[] {
  const others = columns.filter((column) => column.id !== id)
  const index = Math.max(0, Math.min(others.length, to))
  return [...others.slice(0, index), ...columns.filter((column) => column.id === id), ...others.slice(index)]
}

/**
 * Which columns the tables of transcripts show, and in what order: ticked, and
 * dragged by the grip or moved with Alt and the arrow keys. Kept for the
 * account in this browser, and the same on every page.
 */
export function ColumnsMenu({ available, tableWidth }: {
  /** The columns that belong on this page. */
  available: readonly TranscriptColumn[]
  /** How wide the table is, in pixels. Asked for as the menu opens. */
  tableWidth: () => number
}) {
  const { preferences, unsaved, update } = usePreferences()
  const columns = preferences.transcriptColumns
  const [width, setWidth] = useState(0)
  /**
   * The order while one is dragged. It moves the items with CSS and not in the
   * page: moving the item under a finger there would end the drag. Letting go
   * saves it, so the rows are drawn again once.
   */
  const [drag, setDrag] = useState<{ id: TranscriptColumn; order: TranscriptColumnChoice[] } | null>(null)
  const [said, setSaid] = useState('')
  const list = useRef<HTMLDivElement>(null)

  const shown = columns.filter((column) => column.shown && available.includes(column.id)).map(({ id }) => id)
  // The lists with this menu have tick boxes.
  const { lost, compact } = fitColumns(width || 1200, shown, true)
  /** Why a ticked column isn't in the table. */
  const absence = (id: TranscriptColumn) =>
    !available.includes(id) ? 'Not used here' : !lost.includes(id) ? null : compact && UNDER_TITLE.includes(id) ? 'Under the title' : 'No room'
  const save = (next: TranscriptColumnChoice[]) => {
    if (next.some((column, index) => column !== columns[index])) update({ transcriptColumns: next })
  }
  // The title is the first column, and never moves.
  const say = (id: TranscriptColumn, order: readonly TranscriptColumnChoice[]) =>
    setSaid(`${COLUMN_NAMES[id]}, ${order.findIndex((column) => column.id === id) + 2} of ${order.length + 1}`)

  const moveByKey = (event: KeyboardEvent, id: TranscriptColumn) => {
    if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
    event.preventDefault()
    const next = moved(columns, id, columns.findIndex((column) => column.id === id) + (event.key === 'ArrowUp' ? -1 : 1))
    save(next)
    say(id, next)
  }

  const grip = (id: TranscriptColumn) => ({
    onPointerDown: (event: PointerEvent<HTMLSpanElement>) => {
      // Picks no text. It goes on up: the menu has to see that the press is inside it.
      event.preventDefault()
      if (event.button !== 0) return
      event.currentTarget.setPointerCapture(event.pointerId)
      setDrag({ id, order: columns })
    },
    onPointerMove: (event: PointerEvent<HTMLSpanElement>) => {
      const box = list.current?.getBoundingClientRect()
      if (!drag || !box) return
      const to = Math.floor((event.clientY - box.top) / (box.height / columns.length))
      const order = moved(drag.order, id, to)
      if (order.some((column, index) => column !== drag.order[index])) setDrag({ id, order })
    },
    onPointerUp: () => {
      if (!drag) return
      save(drag.order)
      say(id, drag.order)
      setDrag(null)
    },
    onPointerCancel: () => setDrag(null),
    // A grip never ticks its item.
    onClick: (event: { stopPropagation: () => void }) => event.stopPropagation(),
  })

  return (
    <DropdownMenu onOpenChange={(open) => {
      setDrag(null)
      setSaid('')
      if (open) setWidth(tableWidth())
    }}>
      <DropdownMenuTrigger asChild>
        <Button
          aria-label="Columns"
          className="h-[34px] shrink-0 gap-2 px-2.5 py-0 text-[13px] active:scale-100 data-[state=open]:bg-control-hover md:px-3"
        >
          <Columns3 className="h-4 w-4" aria-hidden="true" />
          <span className="max-md:hidden">Columns</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        collisionPadding={8}
        className="max-h-(--radix-dropdown-menu-content-available-height) w-64 overflow-y-auto"
      >
        <p className="px-3 pb-1.5 pt-2 text-xs text-muted">Tick to show, drag to reorder</p>
        {unsaved && (
          <p role="alert" className="mx-1 mb-1 rounded-sm bg-ember-red/10 px-2 py-1.5 text-xs text-foreground">
            Couldn’t save this in your browser. It lasts in this tab until you reload or close it.
          </p>
        )}
        <div className={cn(ITEM, 'flex items-center pr-3 text-muted')}>
          <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="flex-1">{COLUMN_NAMES.title}</span>
          <span className="text-[11px]">Always first</span>
        </div>
        <div ref={list} role="group" aria-label="Columns" className={cn('flex flex-col', drag && 'cursor-grabbing select-none')}>
          {columns.map(({ id, shown: ticked }) => (
            <DropdownMenuCheckboxItem
              key={id}
              data-column={id}
              checked={ticked}
              textValue={COLUMN_NAMES[id]}
              aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
              className={cn(ITEM, 'focus:bg-subtle-hover', drag?.id === id && 'bg-subtle-hover ring-1 ring-inset ring-accent')}
              style={drag ? { order: drag.order.findIndex((column) => column.id === id) } : undefined}
              onKeyDown={(event) => moveByKey(event, id)}
              onSelect={(event) => {
                event.preventDefault()
                save(columns.map((column) => (column.id === id ? { id, shown: !ticked } : column)))
              }}
            >
              <Check className={cn('h-4 w-4 shrink-0', !ticked && 'invisible')} aria-hidden="true" />
              <span className="flex-1">{COLUMN_NAMES[id]}</span>
              {ticked && <span className="text-[11px] text-muted">{absence(id)}</span>}
              <span
                aria-hidden="true"
                data-grip={id}
                className="flex h-7 w-8 shrink-0 cursor-grab touch-none items-center justify-center rounded-sm text-muted active:cursor-grabbing pointer-coarse:h-10 pointer-coarse:w-11"
                {...grip(id)}
              >
                <GripVertical className="h-3.5 w-3.5" />
              </span>
            </DropdownMenuCheckboxItem>
          ))}
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className={cn(ITEM, 'focus:bg-subtle-hover')}
          onSelect={(event) => {
            event.preventDefault()
            update({ transcriptColumns: DEFAULT_PREFERENCES.transcriptColumns })
          }}
        >
          <RotateCcw className="h-4 w-4 text-muted" aria-hidden="true" />
          Reset columns
        </DropdownMenuItem>
        <span role="status" className="sr-only">{said}</span>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
