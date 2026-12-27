'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Check, ChevronLeft, ChevronRight, ListFilter, Settings2, X, type LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup,
  DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'

export type FilterChoice = {
  value: string
  label: string
  /** A dot before the label, such as a tag's colour. */
  color?: string
  /** Tells it from another with the same label, where its place among the choices can't be seen. */
  path?: string
  /** How deep it sits under the choices above it. */
  depth?: number
}

/** One thing a list can be filtered by. */
export type FilterKind<K extends string = string> = {
  kind: K
  label: string
  icon: LucideIcon
  choices: readonly FilterChoice[]
  /** How many items each choice alone would list. Asked for only while its choices show. */
  counts: () => ReadonlyMap<string, number>
  /** Only one choice at a time. */
  single?: boolean
  /** Said while there are no choices. */
  none?: string
  /** A last item that goes elsewhere, once the menu has closed. */
  manage?: { label: string; onSelect: () => void }
}

/** Something the list leaves out until it is asked for. */
export type FilterToggle = {
  /** Its item in the menu. */
  label: string
  /** Its label while it is on. */
  onLabel: string
  count: number
  on: boolean
  onChange: (on: boolean) => void
}

type FilterProps<K extends string> = {
  kinds: readonly FilterKind<K>[]
  selected: Readonly<Record<K, readonly string[]>>
  onChange: (kind: K, values: readonly string[]) => void
  toggle?: FilterToggle
  /** The Filter button, which gets the focus when a label it had goes. */
  button: RefObject<HTMLButtonElement | null>
}

const ITEM = 'min-h-9 gap-2.5 px-3 py-1.5 text-[13px] justify-start focus:bg-subtle-hover'
const RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-trust-blue/60'

/** Opens a menu of what the list can be filtered by, and says how many kinds are on. */
export function FilterButton<K extends string>(props: FilterProps<K>) {
  const { kinds, selected, toggle, button } = props
  const on = kinds.filter(({ kind }) => selected[kind].length > 0).length + (toggle?.on ? 1 : 0)
  return (
    <FilterMenu {...props}>
      <Button
        ref={button}
        data-filter-button=""
        aria-label={on ? `Filter, ${on} on` : 'Filter'}
        className="h-[34px] shrink-0 gap-2 px-2.5 py-0 text-[13px] active:scale-100 data-[state=open]:bg-control-hover md:px-3"
      >
        <ListFilter className="h-4 w-4" aria-hidden="true" />
        <span className="max-md:hidden">Filter</span>
        {on > 0 && (
          <span className="min-w-[17px] rounded-sm bg-accent px-1 text-center font-mono text-[11px] leading-[17px] text-accent-foreground">{on}</span>
        )}
      </Button>
    </FilterMenu>
  )
}

/** The filters that are on, one label for each kind: a press changes it, its cross takes it off. */
export function FilterLabels<K extends string>({ onClear, ...props }: FilterProps<K> & { onClear: () => void }) {
  const { kinds, selected, onChange, toggle, button } = props
  // A label stays while its menu is open, also with nothing left ticked in it.
  const [open, setOpen] = useState<K | null>(null)
  const on = kinds.filter(({ kind }) => selected[kind].length > 0 || open === kind)
  if (on.length === 0 && !toggle?.on) return null
  return (
    <div role="group" aria-label="Filters on" className="flex flex-wrap items-center gap-2">
      {on.map(({ kind, label, choices }) => {
        const chosen = choices.filter(({ value }) => selected[kind].includes(value))
        const text = chosen.length === 0 ? 'Any' : chosen.length > 2 ? `${chosen.length} selected` : chosen.map((choice) => choice.path ?? choice.label).join(' or ')
        return (
          <span key={kind} className={LABEL}>
            <FilterMenu {...props} start={kind} onOpenChange={(next) => setOpen(next ? kind : null)}>
              <button
                type="button"
                aria-label={`${label}: ${text}. Change`}
                className={cn('flex min-w-0 items-center gap-1.5 pl-2.5 pr-2 hover:bg-subtle-hover data-[state=open]:bg-subtle-hover focus-visible:ring-inset', RING)}
              >
                <span className="shrink-0 text-muted">{label}</span>
                {chosen.length < 3 && chosen.map(({ value, color }) => color && <Dot key={value} color={color} />)}
                <span className="truncate">{text}</span>
              </button>
            </FilterMenu>
            <LabelCross name={`Remove ${label.toLowerCase()} filter`} onClick={() => { onChange(kind, []); button.current?.focus() }} />
          </span>
        )
      })}
      {toggle?.on && (
        <span className={LABEL}>
          <span className="flex min-w-0 items-center px-2.5"><span className="truncate">{toggle.onLabel}</span></span>
          <LabelCross name={`Remove “${toggle.onLabel}”`} onClick={() => { toggle.onChange(false); button.current?.focus() }} />
        </span>
      )}
      <Button size="sm" variant="ghost" className="px-2 py-1" onClick={() => { onClear(); button.current?.focus() }}>
        Clear all
      </Button>
    </div>
  )
}

const LABEL = 'inline-flex h-7 max-w-full items-stretch overflow-hidden rounded-sm border border-border bg-control text-xs pointer-coarse:h-9'

function LabelCross({ name, onClick }: { name: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={name}
      className={cn('flex w-[26px] shrink-0 items-center justify-center border-l border-border text-muted hover:bg-subtle-hover hover:text-foreground focus-visible:ring-inset pointer-coarse:w-9', RING)}
      onClick={onClick}
    >
      <X className="h-3 w-3" aria-hidden="true" />
    </button>
  )
}

const Dot = ({ color }: { color: string }) => (
  <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />
)

const Ticked = ({ on }: { on: boolean }) => (
  <Check aria-hidden="true" className={cn('h-4 w-4 shrink-0', !on && 'invisible')} />
)

/**
 * The menu: the kinds, then the choices of the one picked, in the same box, so
 * it works in the width of a phone. It stays open while choices are ticked.
 */
function FilterMenu<K extends string>({ kinds, selected, onChange, toggle, button, start = null, onOpenChange, children }: FilterProps<K> & {
  /** Opens on this kind's choices. */
  start?: K | null
  onOpenChange?: (open: boolean) => void
  /** The button that opens it. */
  children: ReactNode
}) {
  const [at, setAt] = useState<K | null>(start)
  const trigger = useRef<HTMLButtonElement>(null)
  const content = useRef<HTMLDivElement>(null)
  /** What Manage… does, held until the menu has gone. */
  const afterClose = useRef<(() => void) | null>(null)
  /** The item to give focus to in the view just gone to; the first ticked or the first choice if it is ''. */
  const focusNext = useRef<string | null>(null)

  const go = useCallback((to: K | null, from: string) => {
    focusNext.current = from
    setAt(to)
  }, [])
  useEffect(() => {
    if (focusNext.current === null) return
    const items = [...content.current?.querySelectorAll<HTMLElement>('[data-item]') ?? []]
    const next = focusNext.current
    focusNext.current = null
    ;(items.find((item) => (next ? item.dataset.item === next : item.ariaChecked === 'true')) ?? items[0])?.focus()
  }, [at])

  const current = kinds.find(({ kind }) => kind === at)
  return (
    <DropdownMenu onOpenChange={(open) => {
      if (open) setAt(start)
      onOpenChange?.(open)
    }}>
      <DropdownMenuTrigger asChild ref={trigger}>{children}</DropdownMenuTrigger>
      <DropdownMenuContent
        ref={content}
        align="start"
        collisionPadding={8}
        aria-label={current ? `Filter by ${current.label.toLowerCase()}` : 'Filter by'}
        className={cn('max-h-[min(26rem,var(--radix-dropdown-menu-content-available-height))] max-w-[calc(100vw-16px)] overflow-y-auto', current ? 'w-72' : 'w-52')}
        onKeyDown={(event) => {
          const item = (event.target as HTMLElement).dataset.item
          const kind = kinds.find((entry) => entry.kind === item)?.kind
          if (event.key === 'ArrowRight' && !current && kind) go(kind, '')
          else if (event.key === 'ArrowLeft' && current) go(null, current.kind)
          else return
          event.preventDefault()
        }}
        onCloseAutoFocus={(event) => {
          if (!trigger.current?.isConnected) {
            event.preventDefault()
            button.current?.focus()
          } else if (afterClose.current) {
            event.preventDefault()
            trigger.current.focus()
          }
          afterClose.current?.()
          afterClose.current = null
        }}
      >
        {current ? (
          <Choices
            key={current.kind}
            {...current}
            selected={selected[current.kind]}
            onChange={(values) => onChange(current.kind, values)}
            onBack={() => go(null, current.kind)}
            onManage={(run) => { afterClose.current = run }}
          />
        ) : (
          <>
            <p className="px-3 pb-1.5 pt-2 text-xs text-muted">Filter by</p>
            {kinds.map(({ kind, label, icon: Icon }) => (
              <DropdownMenuItem
                key={kind}
                data-item={kind}
                aria-haspopup="menu"
                className={ITEM}
                onSelect={(event) => { event.preventDefault(); go(kind, '') }}
              >
                <Icon className="h-4 w-4 text-muted" aria-hidden="true" />
                <span className="flex-1">{label}</span>
                {selected[kind].length > 0 && (
                  <span className="text-xs tabular-nums text-muted">{selected[kind].length}<span className="sr-only"> on</span></span>
                )}
                <ChevronRight className="-mr-1 h-3.5 w-3.5 text-muted" aria-hidden="true" />
              </DropdownMenuItem>
            ))}
            {toggle && (
              <>
                {kinds.length > 0 && <DropdownMenuSeparator />}
                <DropdownMenuCheckboxItem
                  data-item="toggle"
                  checked={toggle.on}
                  className={ITEM}
                  onSelect={(event) => { event.preventDefault(); toggle.onChange(!toggle.on) }}
                >
                  <Ticked on={toggle.on} />
                  <span className="flex-1">{toggle.label}</span>
                  <span className="text-xs tabular-nums text-muted">{toggle.count}</span>
                </DropdownMenuCheckboxItem>
              </>
            )}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function Choices<K extends string>({ label, choices, counts, single, none, manage, selected, onChange, onBack, onManage }: FilterKind<K> & {
  selected: readonly string[]
  onChange: (values: readonly string[]) => void
  onBack: () => void
  onManage: (run: () => void) => void
}) {
  const count = useMemo(() => counts(), [counts])
  // Pressing the one chosen takes it off, as unticking does.
  const toggle = (value: string) => onChange(
    selected.includes(value) ? selected.filter((entry) => entry !== value) : single ? [value] : [...selected, value])
  const Item = single ? DropdownMenuRadioItem : DropdownMenuCheckboxItem
  const items = choices.map(({ value, label: name, color, path, depth = 0 }) => (
    <Item
      key={value}
      value={value}
      data-item={value}
      checked={selected.includes(value)}
      textValue={name}
      className={ITEM}
      style={{ paddingLeft: 12 + Math.min(depth, 6) * 18 }}
      onSelect={(event) => { event.preventDefault(); toggle(value) }}
    >
      <Ticked on={selected.includes(value)} />
      {color && <Dot color={color} />}
      <span title={path ?? name} className="min-w-0 flex-1 truncate">{name}{path && <span className="sr-only"> ({path})</span>}</span>
      <span className="shrink-0 text-xs tabular-nums text-muted">{count.get(value) ?? 0}</span>
    </Item>
  ))
  return (
    <>
      <DropdownMenuItem className={cn(ITEM, 'font-medium')} onSelect={(event) => { event.preventDefault(); onBack() }}>
        <ChevronLeft className="-ml-1 h-4 w-4 text-muted" aria-hidden="true" />
        <span className="sr-only">Back from </span>{label}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      {single ? <DropdownMenuRadioGroup value={selected[0] ?? ''}>{items}</DropdownMenuRadioGroup> : items}
      {choices.length === 0 && none && <p role="status" className="px-3 py-2 text-[13px] text-muted">{none}</p>}
      {manage && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem className={ITEM} onSelect={() => onManage(manage.onSelect)}>
            <Settings2 className="h-4 w-4 text-muted" aria-hidden="true" />
            {manage.label}
          </DropdownMenuItem>
        </>
      )}
    </>
  )
}
