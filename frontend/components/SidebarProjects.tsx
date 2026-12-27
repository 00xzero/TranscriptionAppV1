'use client'

import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronRight, Folder, FolderOpen, Inbox, Search, X } from 'lucide-react'
import { Dialog, DialogCloseButton, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { IconButton } from '@/components/ui/icon-button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { TryAgainLink } from '@/components/ui/try-again'
import { countLabel } from '@/components/Projects/format'
import {
  NAV_ROW,
  NAV_ROW_ACTIVE,
  NAV_ROW_FOCUS,
  NAV_ROW_IDLE,
  NAV_ROW_MOTION,
  NavRowContent,
  type NavItem,
} from '@/components/SidebarRow'
import { branchTotals } from '@/core/projects/tree'
import { SIDEBAR_PROJECTS_OPEN_KEY } from '@/lib/constants'
import { useMediaQuery } from '@/lib/hooks/useMediaQuery'
import { useProjectsData, useTranscriptsData } from '@/lib/projects/ProjectsProvider'
import { projectIdFromPathname } from '@/lib/projects/routes'
import { useRetry } from '@/lib/projects/useProjectsLoadState'
import { useProjectTreeView } from '@/lib/projects/useProjectTreeView'
import { GuardedLink } from '@/lib/recording/guardedNavigation'
import { cn } from '@/lib/utils'

const INDENT_PX = 16
// Deeper than this, a row would have no room left for its name.
const MAX_INDENTS = 5
// Taller where a finger does the pointing.
const ROW = 'flex h-8 items-center rounded-sm pr-2 text-[13px] transition-colors pointer-coarse:h-10'
const ROW_LINK = 'flex h-full min-w-0 flex-1 items-center gap-2 rounded-sm pr-1'
const TOGGLE_SLOT = 'flex h-full w-6 shrink-0 items-center justify-center rounded-sm text-muted pointer-coarse:w-9'
const SMALL_BUTTON = 'h-[26px] w-[26px]'

const rowClass = (active: boolean) => cn(
  ROW,
  active
    ? 'bg-warm-highlight text-trust-blue dark:bg-night-border dark:text-paper'
    : 'text-foreground/75 hover:bg-subtle hover:text-foreground'
)

/** A row's number of transcripts, or nothing while that isn't known. */
function Count({ value }: { value: number | null }) {
  if (value === null) return null
  return (
    <span className="ml-auto shrink-0 pl-1 font-mono text-xs text-muted">
      <span aria-hidden="true">{value}</span>
      <span className="sr-only">{countLabel(value, 'transcript', 'transcripts')}</span>
    </span>
  )
}

const ProjectTreeRow = memo(function ProjectTreeRow({ id, name, depth, count, folder, locked, active, onToggle, onOpened }: {
  id: string
  name: string
  depth: number
  count: number | null
  /** Whether what is inside it is shown, or null when nothing is. */
  folder: 'open' | 'closed' | null
  /** A search shows every match, so its folders can't be closed. */
  locked: boolean
  active: boolean
  onToggle: (id: string, next: 'toggle') => void
  onOpened?: () => void
}) {
  const FolderIcon = active ? FolderOpen : Folder
  const Chevron = folder === 'open' ? ChevronDown : ChevronRight
  return (
    <li className={rowClass(active)} style={{ paddingLeft: `${Math.min(depth, MAX_INDENTS) * INDENT_PX}px` }} data-active={active || undefined}>
      {folder ? (
        <button
          type="button"
          aria-label={`${folder === 'open' ? 'Collapse' : 'Expand'} ${name}`}
          aria-expanded={folder === 'open'}
          disabled={locked}
          onClick={() => onToggle(id, 'toggle')}
          className={cn(TOGGLE_SLOT, NAV_ROW_FOCUS, 'hover:text-foreground disabled:opacity-50')}
        >
          <Chevron className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      ) : (
        <span className={TOGGLE_SLOT} />
      )}
      <GuardedLink
        href={`/projects/${id}`}
        title={name}
        aria-current={active ? 'page' : undefined}
        onClick={onOpened}
        className={cn(ROW_LINK, NAV_ROW_FOCUS)}
      >
        <FolderIcon className="h-[15px] w-[15px] shrink-0 opacity-70" aria-hidden="true" />
        <span className="truncate">{name}</span>
        <Count value={count} />
      </GuardedLink>
    </li>
  )
})

/** What the tree shows, kept here so that opening it another way finds it as it was. */
function useSidebarTree(pathname: string) {
  const { tree, projects, projectsLoading, projectError, refetchProjects } = useProjectsData()
  const { transcripts, transcriptsLoading, transcriptError } = useTranscriptsData()
  const activeId = projectIdFromPathname(pathname) ?? null
  const atUnfiled = pathname === '/unfiled'
  const view = useProjectTreeView(tree, activeId)
  const totals = useMemo(() => branchTotals(tree, transcripts), [tree, transcripts])
  const unfiled = useMemo(() => transcripts.filter((transcript) => transcript.project_id === null).length, [transcripts])
  // A list that never loaded isn't an empty one; one that has keeps its rows.
  const counted = !transcriptsLoading && !(transcriptError && transcripts.length === 0)

  return {
    ...view,
    activeId,
    atUnfiled,
    loading: projectsLoading,
    failed: !projectsLoading && projectError !== null && projects.length === 0,
    retry: useRetry(refetchProjects),
    countOf: (id: string) => (counted ? totals.get(id)?.transcripts ?? 0 : null),
    unfiledCount: counted ? unfiled : null,
    /** The page being read has a row of its own in the tree, as it stands. */
    marksPage: atUnfiled ? !view.isSearching : view.nodes.some(({ project }) => project.id === activeId),
  }
}
type SidebarTree = ReturnType<typeof useSidebarTree>

function TreeSearch({ view, inputRef, className, onEscape }: {
  view: SidebarTree
  inputRef: React.RefObject<HTMLInputElement | null>
  className?: string
  onEscape?: () => void
}) {
  return (
    <div className={cn('relative shrink-0', className)}>
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" aria-hidden="true" />
      {/* 16px on touch screens: an iPhone zooms in on a field with smaller text. */}
      <Input
        ref={inputRef}
        aria-label="Search projects"
        placeholder="Search projects…"
        autoComplete="off"
        spellCheck={false}
        value={view.query}
        onChange={(event) => view.setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || event.nativeEvent.isComposing || !onEscape) return
          event.preventDefault()
          onEscape()
        }}
        className="h-8 px-8 py-0 text-[13px] pointer-coarse:h-10 pointer-coarse:text-base"
      />
      {view.query && (
        <IconButton
          label="Clear search"
          icon={<X className="h-3.5 w-3.5" aria-hidden="true" />}
          onClick={() => {
            view.setQuery('')
            inputRef.current?.focus()
          }}
          className="absolute right-1 top-1/2 h-6 w-6 -translate-y-1/2 pointer-coarse:h-8 pointer-coarse:w-8"
        />
      )}
    </div>
  )
}

/** Unfiled, then the projects. `onOpened` runs when a place in it is chosen. */
function TreeList({ view, className, onOpened }: { view: SidebarTree; className?: string; onOpened?: () => void }) {
  const list = useRef<HTMLUListElement>(null)
  const place = view.marksPage ? view.activeId ?? 'unfiled' : null

  // Brings the page's own row into view. Only this list may move: scrollIntoView
  // would also scroll the frame around it.
  useEffect(() => {
    if (!place) return
    const frame = requestAnimationFrame(() => {
      const row = list.current?.querySelector('[data-active]')
      if (!list.current || !row) return
      const box = list.current.getBoundingClientRect()
      const { top, bottom } = row.getBoundingClientRect()
      if (top < box.top) list.current.scrollTop -= box.top - top
      else if (bottom > box.bottom) list.current.scrollTop += bottom - box.bottom
    })
    return () => cancelAnimationFrame(frame)
  }, [place])

  return (
    <ul ref={list} aria-label="Project tree" className={cn('scrollbar-thin overflow-y-auto', className)}>
      {!view.isSearching && (
        <li className={rowClass(view.atUnfiled)} data-active={view.atUnfiled || undefined}>
          <span className={TOGGLE_SLOT} />
          <GuardedLink
            href="/unfiled"
            aria-current={view.atUnfiled ? 'page' : undefined}
            onClick={onOpened}
            className={cn(ROW_LINK, NAV_ROW_FOCUS)}
          >
            <Inbox className="h-[15px] w-[15px] shrink-0 opacity-70" aria-hidden="true" />
            <span className="truncate">Unfiled</span>
            <Count value={view.unfiledCount} />
          </GuardedLink>
        </li>
      )}
      {view.loading ? (
        <li className="space-y-3 px-2 py-2">
          {/* Not announced: the page beside it says what is loading. */}
          <span className="sr-only">Loading projects…</span>
          {[0, 1, 2].map((row) => <div key={row} className="h-4 animate-pulse rounded-sm bg-subtle" />)}
        </li>
      ) : view.failed ? (
        <li className="px-2 py-2 text-xs text-muted">
          We couldn’t load your projects. <TryAgainLink onRetry={view.retry} />
        </li>
      ) : (
        <>
          {!view.isSearching && view.nodes.length > 0 && <li aria-hidden="true" className="mx-1 my-1.5 border-t border-border" />}
          {view.nodes.map(({ project, depth }) => (
            <ProjectTreeRow
              key={project.id}
              id={project.id}
              name={project.name}
              depth={depth}
              count={view.countOf(project.id)}
              folder={view.visibleChildren(project.id).length === 0 ? null : view.isExpanded(project.id) ? 'open' : 'closed'}
              locked={view.isSearching}
              active={project.id === view.activeId}
              onToggle={view.setNodeExpanded}
              onOpened={onOpened}
            />
          ))}
          {view.isSearching && view.nodes.length === 0 && (
            <li role="status" className="px-2 py-3 text-center text-[13px] text-muted">No matching projects.</li>
          )}
        </>
      )}
    </ul>
  )
}

/** The tree in a panel of its own, where the sidebar has only room for icons. */
function TreePanel({ view, title, close, inputRef, onOpened }: {
  view: SidebarTree
  title: ReactNode
  close: ReactNode
  inputRef: React.RefObject<HTMLInputElement | null>
  onOpened: () => void
}) {
  return (
    <>
      <div className="flex h-12 shrink-0 items-center justify-between pl-4 pr-2">
        {title}
        {close}
      </div>
      <TreeSearch view={view} inputRef={inputRef} className="mx-3 mb-2" />
      <TreeList view={view} onOpened={onOpened} className="min-h-0 flex-1 px-3 pb-2" />
      <GuardedLink
        href="/projects"
        onClick={onOpened}
        className={cn('flex shrink-0 items-center border-t border-border px-4 py-3 text-[13px] text-foreground/75 hover:bg-subtle hover:text-foreground', NAV_ROW_FOCUS)}
      >
        All projects
      </GuardedLink>
    </>
  )
}

function readOpen(): boolean {
  try { return localStorage.getItem(SIDEBAR_PROJECTS_OPEN_KEY) !== 'false' } catch { return true }
}

/**
 * Projects in the sidebar: a link with the tree beneath it. Where there is only
 * room for its icon, the icon opens the tree instead: beside the sidebar, or
 * on a phone in a drawer. Rendered in the browser only, once the sidebar has mounted.
 */
export function SidebarProjects({ item, pathname, isCollapsed, labelClass }: {
  item: NavItem
  pathname: string
  isCollapsed: boolean
  labelClass: string
}) {
  const view = useSidebarTree(pathname)
  // The very width `md:` turns on, which is where the sidebar itself becomes icons only.
  const isPhone = useMediaQuery('not all and (min-width: 48rem)')
  const shape = isPhone ? 'drawer' : isCollapsed ? 'popover' : 'tree'
  const [treeOpen, setTreeOpen] = useState(readOpen)
  const [searchOpen, setSearchOpen] = useState(false)
  const [panelOpen, setPanelOpen] = useState(false)
  const [lastShape, setLastShape] = useState(shape)
  const searchInput = useRef<HTMLInputElement>(null)
  const searchButton = useRef<HTMLButtonElement>(null)
  const at = item.at(pathname)

  // A search belongs to where it was typed, and a panel to the icon that opened it.
  if (lastShape !== shape) {
    setLastShape(shape)
    setPanelOpen(false)
    setSearchOpen(false)
    view.setQuery('')
  }

  // Kept the same from draw to draw, so the panel's rows aren't all drawn again.
  const { setQuery } = view
  const onPanelOpenChange = useCallback((open: boolean) => {
    setPanelOpen(open)
    if (!open) setQuery('')
  }, [setQuery])
  const closePanel = useCallback(() => onPanelOpenChange(false), [onPanelOpenChange])

  const showTree = (open: boolean) => {
    setTreeOpen(open)
    try { localStorage.setItem(SIDEBAR_PROJECTS_OPEN_KEY, String(open)) } catch { }
  }
  const closeSearch = () => {
    setSearchOpen(false)
    view.setQuery('')
  }

  if (shape === 'tree') {
    // While the tree marks the page itself, one mark is enough.
    const marked = at === 'page' || (at === 'beneath' && !(treeOpen && view.marksPage))
    const searching = treeOpen && searchOpen
    return (
      <>
        <div className={cn(NAV_ROW, NAV_ROW_MOTION, 'pr-1.5', marked ? NAV_ROW_ACTIVE : NAV_ROW_IDLE)}>
          <GuardedLink
            href={item.href}
            aria-current={!marked ? undefined : at === 'page' ? 'page' : 'true'}
            className={cn('flex h-full min-w-0 flex-1 items-center rounded-md', NAV_ROW_FOCUS)}
          >
            <NavRowContent item={item} labelClass={labelClass} />
          </GuardedLink>
          <IconButton
            ref={searchButton}
            label="Search projects"
            icon={<Search className="h-[15px] w-[15px]" aria-hidden="true" />}
            aria-expanded={searching}
            onClick={() => {
              if (searching) return closeSearch()
              showTree(true)
              setSearchOpen(true)
            }}
            className={SMALL_BUTTON}
          />
          <IconButton
            label={treeOpen ? 'Hide project list' : 'Show project list'}
            icon={treeOpen
              ? <ChevronDown className="h-[15px] w-[15px]" aria-hidden="true" />
              : <ChevronRight className="h-[15px] w-[15px]" aria-hidden="true" />}
            aria-expanded={treeOpen}
            onClick={() => {
              closeSearch()
              showTree(!treeOpen)
            }}
            className={SMALL_BUTTON}
          />
        </div>
        {treeOpen && (
          // Shrinks to the room left and scrolls there; where that is almost
          // none, as on a phone held sideways, the whole menu scrolls instead.
          <div className="flex min-h-32 flex-col gap-1">
            {searching && (
              <SearchOnOpen
                view={view}
                inputRef={searchInput}
                onEscape={() => {
                  closeSearch()
                  searchButton.current?.focus()
                }}
              />
            )}
            <TreeList view={view} className="min-h-0" />
          </div>
        )}
      </>
    )
  }

  const trigger = (
    <button
      type="button"
      aria-label={item.label}
      aria-current={at && !(panelOpen && view.marksPage) ? 'true' : undefined}
      className={cn(NAV_ROW, NAV_ROW_MOTION, NAV_ROW_FOCUS, 'active:scale-[0.98]', at ? NAV_ROW_ACTIVE : NAV_ROW_IDLE)}
    >
      <NavRowContent item={item} hidden labelClass={labelClass} />
    </button>
  )
  const panel = { view, inputRef: searchInput, onOpened: closePanel }
  const titleClass = 'font-serif text-xl italic text-foreground'

  if (shape === 'drawer') {
    return (
      <Dialog open={panelOpen} onOpenChange={onPanelOpenChange}>
        <DialogTrigger asChild>{trigger}</DialogTrigger>
        {/* Not the search first: on a phone that would open the keyboard over the list. */}
        <DialogContent
          focusSelfOnOpen
          aria-describedby={undefined}
          className="left-16 top-0 flex h-dvh w-[calc(100vw-4rem)] max-w-sm translate-x-0 flex-col rounded-none border-y-0 [background:var(--surface-alt)] data-[state=open]:animate-[fadeIn_150ms_ease-out]"
        >
          <TreePanel {...panel} title={<DialogTitle className={titleClass}>{item.label}</DialogTitle>} close={<DialogCloseButton className="h-10 w-10" />} />
        </DialogContent>
      </Dialog>
    )
  }

  return (
    <Popover open={panelOpen} onOpenChange={onPanelOpenChange}>
      <Tooltip disabled={panelOpen}>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>{trigger}</PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="right" align="center" sideOffset={10}>{item.label}</TooltipContent>
      </Tooltip>
      <PopoverContent
        side="right"
        align="start"
        sideOffset={12}
        aria-label={item.label}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          // A touch screen would open its keyboard over the list.
          if (window.matchMedia?.('(pointer: coarse)').matches) (event.currentTarget as HTMLElement).focus()
          else searchInput.current?.focus()
        }}
        className="flex max-h-[min(40rem,var(--radix-popover-content-available-height))] w-72 flex-col overflow-hidden p-0"
      >
        <TreePanel
          {...panel}
          title={<h2 className={titleClass}>{item.label}</h2>}
          close={<IconButton label="Close" icon={<X className="h-4 w-4" aria-hidden="true" />} onClick={closePanel} />}
        />
      </PopoverContent>
    </Popover>
  )
}

/** The sidebar's own search field, ready to type in as it appears. */
function SearchOnOpen(props: Parameters<typeof TreeSearch>[0]) {
  const { inputRef } = props
  useEffect(() => { inputRef.current?.focus() }, [inputRef])
  return <TreeSearch {...props} />
}
