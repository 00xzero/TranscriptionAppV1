"use client"

import { useState, useEffect, useCallback } from 'react'
import { usePathname } from 'next/navigation'
import { Contact, FolderOpen, Library, PenLine, Users, PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { GuardedLink, useGuardedNavigate } from '@/lib/recording/guardedNavigation'
import { holdLeave } from '@/lib/editor/leaveGuard'
import { hasUnresolvedRecordingArtifact } from '@/lib/recording/session'
import { isRemoteRecordingBlocking, useRemotePresenceStatus } from '@/lib/recording/RemotePresenceContext'
import { useAuth } from '@/lib/auth/AuthProvider'
import { toast } from '@/components/ui/toaster'
import { Tooltip, TooltipContent, TooltipTrigger, TooltipProvider } from '@/components/ui/tooltip'
import AccountMenu from '@/components/AccountMenu'
import { SIDEBAR_COLLAPSED_KEY } from '@/lib/constants'
import {
  DARK_MODE_MEDIA_QUERY,
  applyThemePreference,
  detectInitialTheme,
  resolveAppTheme,
  supportsSystemThemePreference,
  systemPrefersDark,
} from '@/lib/theme'
import type { AppTheme } from '@/types/theme'

interface SidebarProps {
  className?: string
}

export default function Sidebar({ className = '' }: SidebarProps) {
  const pathname = usePathname()
  const [isCollapsed, setIsCollapsed] = useState(false)
  const [theme, setTheme] = useState<AppTheme>('light')
  const [supportsSystemTheme, setSupportsSystemTheme] = useState(false)
  const { user, signOut } = useAuth()
  const remoteRecording = useRemotePresenceStatus()
  const [mounted, setMounted] = useState(false)
  // Gates transition classes so the first real-DOM paint (at the persisted
  // width) never animates in from the SSR placeholder width. Flipped a frame
  // after `mounted` so the correct width paints once before motion is armed.
  const [motionReady, setMotionReady] = useState(false)

  // Initialize state from localStorage after mount
  useEffect(() => {
    setMounted(true)
    // Load collapsed state
    try {
      const saved = localStorage.getItem(SIDEBAR_COLLAPSED_KEY)
      if (saved === 'true') setIsCollapsed(true)
    } catch { }
    // Load theme
    const canUseSystemTheme = supportsSystemThemePreference()
    setSupportsSystemTheme(canUseSystemTheme)
    const initialTheme = detectInitialTheme(canUseSystemTheme)
    setTheme(initialTheme)
    applyThemePreference(initialTheme)
  }, [])

  useEffect(() => {
    if (!mounted) return
    const raf = requestAnimationFrame(() => setMotionReady(true))
    return () => cancelAnimationFrame(raf)
  }, [mounted])

  const toggleCollapsed = useCallback(() => {
    setIsCollapsed(prev => {
      const newValue = !prev
      try { localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(newValue)) } catch { }
      return newValue
    })
  }, [])

  const setThemePreference = useCallback((next: AppTheme) => {
    const preference = next === 'system' && !supportsSystemTheme
      ? resolveAppTheme('system', systemPrefersDark())
      : next
    setTheme(preference)
    applyThemePreference(preference)
  }, [supportsSystemTheme])

  // Keep 'system' live: when the OS appearance flips while the app is open and
  // the user is following the system, re-apply. Pinned light/dark ignore this.
  useEffect(() => {
    if (!mounted || theme !== 'system' || !supportsSystemTheme) return
    const mql = window.matchMedia(DARK_MODE_MEDIA_QUERY)
    const handler = () => applyThemePreference('system')
    mql.addEventListener('change', handler)
    return () => mql.removeEventListener('change', handler)
  }, [theme, mounted, supportsSystemTheme])

  const guardedNav = useGuardedNavigate()

  const handleSignOut = () => {
    // Auth-boundary guard (Phase 3): a recording artifact must be resolved before
    // leaving the user/context it belongs to. Block sign-out and tell the user to
    // finish or discard first — never silently discard their audio.
    if (hasUnresolvedRecordingArtifact()) {
      toast({
        title: 'Finish your recording first',
        description:
          'Save & transcribe or discard your in-progress recording before signing out.',
      })
      return
    }
    // The session is shared by every tab: signing out here would stop another
    // tab's recording from uploading, so the same rule holds across tabs.
    if (isRemoteRecordingBlocking(remoteRecording)) {
      toast({
        title: 'Finish your recording first',
        description:
          'A recording is in progress in another tab. Save & transcribe or discard it there before signing out.',
      })
      return
    }
    // Changes the editor has not saved yet are saved first, while still signed in.
    if (holdLeave(() => { void handleSignOut() })) return
    // Leaves the page: sign-out ends the session and lands on the sign-in page.
    void signOut()
  }

  const navigateTo = (path: string) => {
    guardedNav.push(path)
  }

  // SSR placeholder
  if (!mounted) {
    return (
      <nav
        aria-hidden="true"
        className={`sidebar-initial-shell flex shrink-0 flex-col justify-between overflow-hidden border-r border-(--border) bg-(--surface-alt) dark:bg-night-surface ${className}`}
      >
        <div>
          <div className="sidebar-initial-inline-padding flex h-[var(--header-height)] items-center justify-between gap-2 overflow-hidden">
            <div className="flex min-w-0 items-center">
              <span className="flex w-10 shrink-0 items-center justify-center">
                <span className="flex items-center gap-1.5">
                  <span className="h-6 w-1 rounded-full bg-ink dark:bg-paper" />
                  <span className="h-2 w-2 rounded-xs bg-ember-red" />
                </span>
              </span>
              <span
                className="hidden whitespace-nowrap font-serif text-2xl italic tracking-tight text-ink md:block dark:text-paper"
                style={{ opacity: 'var(--sidebar-initial-label-opacity, 1)' }}
              >
                olivetti
              </span>
            </div>
            <PanelLeftClose
              className="hidden h-[18px] w-[18px] shrink-0 text-ink/40 md:block dark:text-paper/40"
              style={{ opacity: 'var(--sidebar-initial-label-opacity, 1)' }}
              strokeWidth={1.75}
            />
          </div>

          <div className="sidebar-initial-inline-padding space-y-1 pt-3 pb-6">
            <div className="flex items-center overflow-hidden whitespace-nowrap rounded-md border border-border bg-field/50 py-2.5 text-foreground shadow-xs dark:bg-subtle">
              <span className="flex w-10 shrink-0 items-center justify-center">
                <Library className="h-[18px] w-[18px] opacity-60" strokeWidth={1.75} />
              </span>
              <span
                className="hidden pr-3 text-sm font-medium md:block"
                style={{ opacity: 'var(--sidebar-initial-label-opacity, 1)' }}
              >
                Library
              </span>
            </div>
            <div className="flex items-center overflow-hidden whitespace-nowrap rounded-md py-2.5 text-ink/70 dark:text-paper/70">
              <span className="flex w-10 shrink-0 items-center justify-center">
                <FolderOpen className="h-[18px] w-[18px] opacity-60" strokeWidth={1.75} />
              </span>
              <span
                className="hidden pr-3 text-sm font-medium md:block"
                style={{ opacity: 'var(--sidebar-initial-label-opacity, 1)' }}
              >
                Projects
              </span>
            </div>
            <div className="flex items-center overflow-hidden whitespace-nowrap rounded-md py-2.5 text-ink/70 dark:text-paper/70">
              <span className="flex w-10 shrink-0 items-center justify-center">
                <Contact className="h-[18px] w-[18px] opacity-60" strokeWidth={1.75} />
              </span>
              <span
                className="hidden pr-3 text-sm font-medium md:block"
                style={{ opacity: 'var(--sidebar-initial-label-opacity, 1)' }}
              >
                People
              </span>
            </div>
            <div className="flex items-center overflow-hidden whitespace-nowrap rounded-md py-2.5 text-ink/70 dark:text-paper/70">
              <span className="flex w-10 shrink-0 items-center justify-center">
                <PenLine className="h-[18px] w-[18px] opacity-60" strokeWidth={1.75} />
              </span>
              <span
                className="hidden pr-3 text-sm font-medium md:block"
                style={{ opacity: 'var(--sidebar-initial-label-opacity, 1)' }}
              >
                Drafts <span className="ml-1 font-mono text-[11px] font-normal opacity-50">(coming soon)</span>
              </span>
            </div>
            <div className="flex items-center overflow-hidden whitespace-nowrap rounded-md py-2.5 text-ink/70 dark:text-paper/70">
              <span className="flex w-10 shrink-0 items-center justify-center">
                <Users className="h-[18px] w-[18px] opacity-60" strokeWidth={1.75} />
              </span>
              <span
                className="hidden pr-3 text-sm font-medium md:block"
                style={{ opacity: 'var(--sidebar-initial-label-opacity, 1)' }}
              >
                Shared <span className="ml-1 font-mono text-[11px] font-normal opacity-50">(coming soon)</span>
              </span>
            </div>
          </div>
        </div>

        <div className="sidebar-initial-account-padding border-t border-(--border)">
          <div className="flex items-center gap-3 overflow-hidden rounded-md p-2">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink font-mono text-xs text-paper dark:bg-paper dark:text-ink">?</div>
            <span
              className="hidden whitespace-nowrap text-xs font-bold text-ink md:block dark:text-paper"
              style={{ opacity: 'var(--sidebar-initial-label-opacity, 1)' }}
            >
              Account
            </span>
          </div>
        </div>
      </nav>
    )
  }

  const isLibraryActive = pathname === '/' || pathname === '/transcripts'
  const isProjectsActive = pathname?.startsWith('/projects') ?? false
  const isPeopleActive = pathname === '/people' || (pathname?.startsWith('/people/') ?? false)

  // Motion is gated behind `motionReady` (armed one rAF after mount) so the
  // very first real-DOM paint lands at the persisted width with no transition
  // wired up — otherwise React reuses the SSR placeholder's <nav> node and a
  // collapsed-on-load sidebar would visibly animate 256px -> 64px.
  const navTransitionClass = motionReady
    ? 'transition-[width] duration-100 ease-in-out motion-reduce:transition-none'
    : ''
  // Labels share the nav's duration and no longer wait on a delay, so the whole
  // sidebar arrives at once instead of the text trailing the edge.
  const labelTransitionClass = motionReady
    ? 'transition-[opacity,translate] duration-100 ease-in-out motion-reduce:transition-none'
    : ''
  const labelStateClass = isCollapsed
    ? 'opacity-0 -translate-x-1 pointer-events-none'
    : 'opacity-100 translate-x-0'
  const iconRotateTransitionClass = motionReady
    ? 'transition-transform duration-100 motion-reduce:transition-none'
    : ''
  // Sidebar-scoped tooltip delay: near-instant when collapsed (icons are the
  // only affordance), the app default (700ms, see app/layout.tsx) otherwise.
  const sidebarTooltipDelay = isCollapsed ? 150 : 700

  return (
    <nav
      data-state={isCollapsed ? 'collapsed' : 'expanded'}
      className={`
        group/sidebar flex flex-col justify-between shrink-0 z-20 overflow-hidden
        bg-(--surface-alt) dark:bg-night-surface border-r border-(--border)
        ${navTransitionClass}
        ${isCollapsed ? 'w-16 md:w-14' : 'w-16 md:w-64'}
        ${className}
      `}
    >
      <TooltipProvider delayDuration={sidebarTooltipDelay}>
        {/* Logo Area */}
        <div className={`h-[var(--header-height)] gap-2 flex items-center justify-between overflow-hidden ${isCollapsed ? 'px-3 md:px-2' : 'px-3'}`}>
          {isCollapsed ? (
            <>
              <button
                type="button"
                aria-label="Go to home"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md focus:outline-hidden focus-visible:ring-2 focus-visible:ring-trust-blue/50 md:hidden"
                onClick={() => navigateTo('/')}
              >
                <span className="flex items-center gap-1.5" aria-hidden="true">
                  <span className="h-6 w-1 rounded-full bg-ink dark:bg-paper" />
                  <span className="h-2 w-2 rounded-xs bg-ember-red" />
                </span>
              </button>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={toggleCollapsed}
                    aria-label="Expand Sidebar"
                    className="group/header-toggle relative hidden h-10 w-10 shrink-0 items-center justify-center rounded-md text-foreground hover:bg-subtle focus:outline-hidden focus-visible:ring-2 focus-visible:ring-trust-blue/50 md:flex"
                  >
                    <span className="absolute inset-0 flex items-center justify-center transition-[opacity,scale] duration-150 ease-out group-hover/header-toggle:scale-90 group-hover/header-toggle:opacity-0 group-focus-visible/header-toggle:scale-90 group-focus-visible/header-toggle:opacity-0 motion-reduce:transition-none">
                      <span className="flex items-center gap-1.5" aria-hidden="true">
                        <span className="h-6 w-1 rounded-full bg-ink dark:bg-paper" />
                        <span className="h-2 w-2 rounded-xs bg-ember-red" />
                      </span>
                    </span>
                    <PanelLeftOpen
                      className="h-[18px] w-[18px] scale-90 text-ink/50 opacity-0 transition-[opacity,scale] duration-150 ease-out group-hover/header-toggle:scale-100 group-hover/header-toggle:opacity-100 group-focus-visible/header-toggle:scale-100 group-focus-visible/header-toggle:opacity-100 motion-reduce:transition-none dark:text-paper/50"
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="right" align="center" sideOffset={10}>Expand Sidebar</TooltipContent>
              </Tooltip>
            </>
          ) : (
            <>
              <Tooltip open={false}>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-label="Go to home"
                    className="flex min-w-0 items-center overflow-hidden rounded-sm border-0 bg-transparent p-0 text-left focus:outline-hidden focus-visible:ring-2 focus-visible:ring-trust-blue/50"
                    onClick={() => navigateTo('/')}
                  >
                    <span className="flex w-10 shrink-0 items-center justify-center" aria-hidden="true">
                      <span className="flex items-center gap-1.5">
                        <span className="h-6 w-1 rounded-full bg-ink dark:bg-paper" />
                        <span className="h-2 w-2 rounded-xs bg-ember-red" />
                      </span>
                    </span>
                    <h1 className={`hidden whitespace-nowrap font-serif text-2xl italic tracking-tight text-ink md:block dark:text-paper ${labelTransitionClass} ${labelStateClass}`}>
                      olivetti
                    </h1>
                  </button>
                </TooltipTrigger>
                <TooltipContent>Home</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={toggleCollapsed}
                    className="hidden h-6 w-6 shrink-0 items-center justify-center rounded-sm text-foreground/40 transition-colors duration-150 hover:bg-subtle-hover active:scale-[0.98] motion-reduce:transition-none md:flex"
                    aria-label="Collapse Sidebar"
                  >
                    <PanelLeftClose
                      className={`h-[18px] w-[18px] ${iconRotateTransitionClass}`}
                      strokeWidth={1.75}
                    />
                  </button>
                </TooltipTrigger>
                <TooltipContent>Collapse Sidebar</TooltipContent>
              </Tooltip>
            </>
          )}
        </div>

        {/* Primary Nav: links, not buttons, so Next has each page ready before the click. */}
        <div className={`flex-1 pt-3 pb-6 space-y-1 ${isCollapsed ? 'px-3 md:px-2' : 'px-3'}`}>
          {/* Library */}
          <Tooltip disabled={!isCollapsed}>
            <TooltipTrigger asChild>
              <GuardedLink
                href="/"
                aria-label="Library"
                className={`
                  w-full flex items-center py-2.5 rounded-md overflow-hidden whitespace-nowrap
                  transition-[background-color,border-color,color,scale] duration-150 ease-out motion-reduce:transition-none active:scale-[0.98]
                  ${isLibraryActive
                    ? 'bg-field/50 dark:bg-subtle shadow-xs border border-border text-foreground'
                    : 'hover:bg-subtle text-foreground/70'
                  }
                `}
              >
                <span className="w-10 flex items-center justify-center shrink-0">
                  <Library className="w-[18px] h-[18px] opacity-60 group-hover:opacity-100" strokeWidth={1.75} />
                </span>
                <span
                  aria-hidden={isCollapsed}
                  className={`hidden md:block pr-3 font-medium text-sm ${labelTransitionClass} ${labelStateClass}`}
                >
                  Library
                </span>
              </GuardedLink>
            </TooltipTrigger>
            <TooltipContent side="right" align="center" sideOffset={10}>Library</TooltipContent>
          </Tooltip>

          {/* Projects */}
          <Tooltip disabled={!isCollapsed}>
            <TooltipTrigger asChild>
              <GuardedLink
                href="/projects"
                aria-label="Projects"
                className={`
                  w-full flex items-center py-2.5 rounded-md overflow-hidden whitespace-nowrap
                  transition-[background-color,border-color,color,scale] duration-150 ease-out motion-reduce:transition-none active:scale-[0.98]
                  ${isProjectsActive
                    ? 'bg-field/50 dark:bg-subtle shadow-xs border border-border text-foreground'
                    : 'hover:bg-subtle text-foreground/70'
                  }
                `}
              >
                <span className="w-10 flex items-center justify-center shrink-0">
                  <FolderOpen className="w-[18px] h-[18px] opacity-60 group-hover:opacity-100" strokeWidth={1.75} />
                </span>
                <span
                  aria-hidden={isCollapsed}
                  className={`hidden md:block pr-3 font-medium text-sm ${labelTransitionClass} ${labelStateClass}`}
                >
                  Projects
                </span>
              </GuardedLink>
            </TooltipTrigger>
            <TooltipContent side="right" align="center" sideOffset={10}>Projects</TooltipContent>
          </Tooltip>

          {/* People */}
          <Tooltip disabled={!isCollapsed}>
            <TooltipTrigger asChild>
              <GuardedLink
                href="/people"
                aria-label="People"
                className={`
                  w-full flex items-center py-2.5 rounded-md overflow-hidden whitespace-nowrap
                  transition-[background-color,border-color,color,scale] duration-150 ease-out motion-reduce:transition-none active:scale-[0.98]
                  ${isPeopleActive
                    ? 'bg-field/50 dark:bg-subtle shadow-xs border border-border text-foreground'
                    : 'hover:bg-subtle text-foreground/70'
                  }
                `}
              >
                <span className="w-10 flex items-center justify-center shrink-0">
                  <Contact className="w-[18px] h-[18px] opacity-60 group-hover:opacity-100" strokeWidth={1.75} />
                </span>
                <span
                  aria-hidden={isCollapsed}
                  className={`hidden md:block pr-3 font-medium text-sm ${labelTransitionClass} ${labelStateClass}`}
                >
                  People
                </span>
              </GuardedLink>
            </TooltipTrigger>
            <TooltipContent side="right" align="center" sideOffset={10}>People</TooltipContent>
          </Tooltip>

          {/* Drafts - Coming Soon. `aria-disabled` keeps the real button focusable so
              keyboard users can still discover the explanatory tooltip. */}
          <Tooltip disabled={!isCollapsed}>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-disabled="true"
                aria-label="Drafts (coming soon)"
                className="w-full flex items-center py-2.5 rounded-md cursor-not-allowed hover:bg-subtle text-foreground/70 overflow-hidden whitespace-nowrap transition-colors duration-150 motion-reduce:transition-none focus:outline-hidden focus-visible:ring-2 focus-visible:ring-trust-blue/50"
              >
                <span className="w-10 flex items-center justify-center shrink-0">
                  <PenLine className="w-[18px] h-[18px] opacity-60" strokeWidth={1.75} />
                </span>
                <span
                  aria-hidden={isCollapsed}
                  className={`hidden md:block pr-3 font-medium text-sm ${labelTransitionClass} ${labelStateClass}`}
                >
                  Drafts <span className="text-[11px] opacity-50 ml-1 font-normal font-mono">(coming soon)</span>
                </span>
              </button>
            </TooltipTrigger>
            <TooltipContent side="right" align="center" sideOffset={10}>Drafts — coming soon</TooltipContent>
          </Tooltip>

          {/* Shared - Coming Soon (same disabled-trigger pattern as Drafts). */}
          <Tooltip disabled={!isCollapsed}>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-disabled="true"
                aria-label="Shared (coming soon)"
                className="w-full flex items-center py-2.5 rounded-md cursor-not-allowed hover:bg-subtle text-foreground/70 overflow-hidden whitespace-nowrap transition-colors duration-150 motion-reduce:transition-none focus:outline-hidden focus-visible:ring-2 focus-visible:ring-trust-blue/50"
              >
                <span className="w-10 flex items-center justify-center shrink-0">
                  <Users className="w-[18px] h-[18px] opacity-60" strokeWidth={1.75} />
                </span>
                <span
                  aria-hidden={isCollapsed}
                  className={`hidden md:block pr-3 font-medium text-sm ${labelTransitionClass} ${labelStateClass}`}
                >
                  Shared <span className="text-[11px] opacity-50 ml-1 font-normal font-mono">(coming soon)</span>
                </span>
              </button>
            </TooltipTrigger>
            <TooltipContent side="right" align="center" sideOffset={10}>Shared — coming soon</TooltipContent>
          </Tooltip>
        </div>
      </TooltipProvider>

      {/* User / Bottom — full-width account row + upward menu (theme, sign out live inside).
          Rendered unconditionally so theme + sign out stay reachable while `user` is null. */}
      <div className={`border-t border-(--border) ${isCollapsed ? 'p-2 md:p-1' : 'p-2'}`}>
        <AccountMenu
          user={user}
          isCollapsed={isCollapsed}
          theme={theme}
          supportsSystemTheme={supportsSystemTheme}
          onSetTheme={setThemePreference}
          onSignOut={handleSignOut}
        />
      </div>
    </nav>
  )
}
