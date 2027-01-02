"use client"

import { Fragment, useState, useEffect, useCallback, useRef } from 'react'
import { usePathname } from 'next/navigation'
import { Contact, Files, FolderOpen, Library, PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { GuardedLink } from '@/lib/recording/guardedNavigation'
import { holdLeave } from '@/lib/editor/leaveGuard'
import { hasUnresolvedRecordingArtifact } from '@/lib/recording/session'
import { isRemoteRecordingBlocking, useRemotePresenceStatus } from '@/lib/recording/RemotePresenceContext'
import { deleteAccount, signOutOtherDevices } from '@/lib/account/client'
import { isAccountChangedError } from '@/lib/auth/account-boundary'
import { useAuth } from '@/lib/auth/AuthProvider'
import { toast } from '@/components/ui/toaster'
import { Tooltip, TooltipContent, TooltipTrigger, TooltipProvider } from '@/components/ui/tooltip'
import AccountMenu from '@/components/AccountMenu'
import { SidebarProjects } from '@/components/SidebarProjects'
import {
  NAV_DIVIDER,
  NAV_ROW,
  NAV_ROW_ACTIVE,
  NAV_ROW_FOCUS,
  NAV_ROW_IDLE,
  NAV_ROW_MOTION,
  NavRowContent,
  type NavItem,
} from '@/components/SidebarRow'
import { DeleteAccountDialog } from '@/components/Settings/DeleteAccountDialog'
import { SettingsDialog } from '@/components/Settings/SettingsDialog'
import { SIDEBAR_COLLAPSED_KEY } from '@/lib/constants'
import { useTranscriptsData } from '@/lib/projects/ProjectsProvider'
import { forgetPreferences } from '@/lib/settings/preferences'
import { deleteQueue } from '@/lib/transcripts/deleteQueue'
import {
  DARK_MODE_MEDIA_QUERY,
  applyThemePreference,
  detectInitialTheme,
  resolveAppTheme,
  supportsSystemThemePreference,
  systemPrefersDark,
} from '@/lib/theme'
import type { AppTheme } from '@/types/theme'
import { cn } from '@/lib/utils'

const section = (href: string) => (pathname: string) =>
  pathname === href ? 'page' : pathname.startsWith(`${href}/`) ? 'beneath' : null
const atProjects = section('/projects')

const PROJECTS: NavItem = {
  label: 'Projects',
  icon: FolderOpen,
  href: '/projects',
  at: (pathname) => (pathname === '/unfiled' ? 'beneath' : atProjects(pathname)),
}
/** The links; Projects follows them, with its tree. */
const NAV_ITEMS: NavItem[] = [
  { label: 'Library', icon: Library, href: '/', at: (pathname) => (pathname === '/' ? 'page' : null) },
  { label: 'All Transcripts', icon: Files, href: '/transcripts', at: section('/transcripts') },
  { label: 'People', icon: Contact, href: '/people', at: section('/people') },
]

/** One item of the real sidebar; its tooltip stands in for the words while collapsed. */
function NavRow({ item, count, pathname, isCollapsed, labelClass }: {
  item: NavItem
  /** How many there are behind it, once known. */
  count?: number
  pathname: string
  isCollapsed: boolean
  labelClass: string
}) {
  const at = item.at(pathname)
  return (
    <Tooltip disabled={!isCollapsed}>
      <TooltipTrigger asChild>
        {/* A link, not a button, so Next has the page ready before the click. */}
        <GuardedLink
          href={item.href}
          aria-label={count === undefined ? item.label : `${item.label}, ${count}`}
          aria-current={at === 'page' ? 'page' : at === 'beneath' ? 'true' : undefined}
          className={cn(
            NAV_ROW,
            NAV_ROW_MOTION,
            NAV_ROW_FOCUS,
            'active:scale-[0.98]',
            at ? NAV_ROW_ACTIVE : NAV_ROW_IDLE
          )}
        >
          <NavRowContent item={item} hidden={isCollapsed} labelClass={labelClass} />
          {count !== undefined && (
            <span className={cn('ml-auto hidden pr-3 font-mono text-xs text-muted md:block', labelClass)}>{count}</span>
          )}
        </GuardedLink>
      </TooltipTrigger>
      <TooltipContent side="right" align="center" sideOffset={10}>
        {item.label}
      </TooltipContent>
    </Tooltip>
  )
}

interface SidebarProps {
  className?: string
}

export default function Sidebar({ className = '' }: SidebarProps) {
  const pathname = usePathname() ?? ''
  const [isCollapsed, setIsCollapsed] = useState(false)
  const [theme, setTheme] = useState<AppTheme>('light')
  const [supportsSystemTheme, setSupportsSystemTheme] = useState(false)
  const { user, userId, signOut, hasStopped } = useAuth()
  const { transcripts, transcriptsLoading, transcriptError } = useTranscriptsData()
  const remoteRecording = useRemotePresenceStatus()
  // For a sign-out that waited: another tab may have begun recording since.
  const latestRemoteRecording = useRef(remoteRecording)
  useEffect(() => { latestRemoteRecording.current = remoteRecording }, [remoteRecording])
  const [mounted, setMounted] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [deletingAccount, setDeletingAccount] = useState(false)
  const accountButton = useRef<HTMLButtonElement>(null)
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

  /** Whether something under way must end before `doing`, having said so. */
  const mustWait = (doing: string, othersAreOut = false): boolean => {
    // Another tab has signed in as someone else, or out: the session isn't this
    // page's to end. The page is covered, and says so itself.
    if (hasStopped()) return true
    const stay = (title: string, description: string) =>
      toast({ title, description: othersAreOut ? `Your other devices are signed out. ${description}` : description })
    // Auth-boundary guard (Phase 3): a recording artifact must be resolved before
    // leaving the user/context it belongs to. Block it and tell the user to
    // finish or discard first — never silently discard their audio.
    if (hasUnresolvedRecordingArtifact()) {
      stay('Finish your recording first', `Save & transcribe or discard your in-progress recording before ${doing}.`)
      return true
    }
    // The session is shared by every tab: signing out here would stop another
    // tab's recording from uploading, so the same rule holds across tabs.
    if (isRemoteRecordingBlocking(latestRemoteRecording.current)) {
      stay(
        'Finish your recording first',
        `A recording is in progress in another tab. Save & transcribe or discard it there before ${doing}.`,
      )
      return true
    }
    // Leaving would stop it partway, with no page left to say so. In
    // another tab nothing holds it: the queue stops, and the rest are kept.
    if (deleteQueue.getState().run) {
      stay('Transcripts are still being deleted', `Wait until that finishes, or stop it, before ${doing}.`)
      return true
    }
    return false
  }

  const leave = (everywhere: boolean, othersAreOut = false) => {
    if (mustWait('signing out', othersAreOut)) return
    // Changes the editor has not saved yet are saved first, while still signed in.
    if (holdLeave(() => leave(everywhere, othersAreOut))) return
    if (everywhere) {
      void signOutEverywhere()
      return
    }
    // Leaves the page: sign-out ends the session and lands on the sign-in page.
    void signOut()
  }
  const handleSignOut = () => leave(false)

  /** The other devices first: this one must stay signed in to say that it didn't work. */
  const signOutEverywhere = async () => {
    if (!userId) return
    const dismiss = toast({ title: 'Signing out everywhere…', durationMs: Infinity })
    try {
      await signOutOtherDevices(userId)
    } catch (error) {
      dismiss()
      // The page is being covered, and says why itself.
      if (isAccountChangedError(error)) return
      toast({
        title: "Couldn't sign out everywhere",
        description: "You're still signed in here, and may be on other devices. Try again.",
        variant: 'error',
      })
      return
    }
    dismiss()
    // Asks again: a recording may have begun, or the account changed, meanwhile.
    leave(false, true)
  }

  const askToDeleteAccount = () => {
    if (mustWait('deleting your account')) return
    if (holdLeave(askToDeleteAccount)) return
    setDeletingAccount(true)
  }

  const handleDeleteAccount = async () => {
    // Asks again: a recording may have begun in another tab since.
    if (!user || !userId || mustWait('deleting your account')) return
    await deleteAccount(user.email, userId)
    forgetPreferences(userId)
    // Someone else has signed in meanwhile: they stay signed in.
    if (hasStopped()) return
    await signOut({ gone: 'deleted' })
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
                  <span className="h-6 w-1 rounded-full bg-foreground" />
                  <span className="h-2 w-2 rounded-xs bg-ember-red" />
                </span>
              </span>
              <span
                className="hidden whitespace-nowrap font-serif text-2xl italic tracking-tight text-foreground md:block"
                style={{ opacity: 'var(--sidebar-initial-label-opacity, 1)' }}
              >
                olivetti
              </span>
            </div>
            <PanelLeftClose
              className="hidden h-[18px] w-[18px] shrink-0 text-foreground/40 md:block"
              style={{ opacity: 'var(--sidebar-initial-label-opacity, 1)' }}
              strokeWidth={1.75}
            />
          </div>

          <div className="sidebar-initial-inline-padding flex flex-col gap-1 pt-3">
            {[...NAV_ITEMS, PROJECTS].map((item) => (
              <Fragment key={item.label}>
                {item === PROJECTS && <div className={NAV_DIVIDER} />}
                <div className={cn(NAV_ROW, item.at(pathname) ? NAV_ROW_ACTIVE : 'text-foreground/70')}>
                  <NavRowContent item={item} labelStyle={{ opacity: 'var(--sidebar-initial-label-opacity, 1)' }} />
                </div>
              </Fragment>
            ))}
          </div>
        </div>

        <div className="sidebar-initial-account-padding border-t border-(--border)">
          <div className="flex items-center gap-3 overflow-hidden rounded-md p-2">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-foreground font-mono text-xs text-paper dark:text-ink">?</div>
            <span
              className="hidden whitespace-nowrap text-xs font-bold text-foreground md:block"
              style={{ opacity: 'var(--sidebar-initial-label-opacity, 1)' }}
            >
              Account
            </span>
          </div>
        </div>
      </nav>
    )
  }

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
  // A list that never loaded isn't an empty one.
  const transcriptCount = transcriptsLoading || (transcriptError && transcripts.length === 0)
    ? undefined
    : transcripts.length

  return (
    <nav
      aria-label="Main"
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
              <GuardedLink
                href="/"
                aria-label="Go to home"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md focus:outline-hidden focus-visible:ring-2 focus-visible:ring-trust-blue/50 md:hidden"
              >
                <span className="flex items-center gap-1.5" aria-hidden="true">
                  <span className="h-6 w-1 rounded-full bg-foreground" />
                  <span className="h-2 w-2 rounded-xs bg-ember-red" />
                </span>
              </GuardedLink>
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
                        <span className="h-6 w-1 rounded-full bg-foreground" />
                        <span className="h-2 w-2 rounded-xs bg-ember-red" />
                      </span>
                    </span>
                    <PanelLeftOpen
                      className="h-[18px] w-[18px] scale-90 text-foreground/50 opacity-0 transition-[opacity,scale] duration-150 ease-out group-hover/header-toggle:scale-100 group-hover/header-toggle:opacity-100 group-focus-visible/header-toggle:scale-100 group-focus-visible/header-toggle:opacity-100 motion-reduce:transition-none"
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
                  <GuardedLink
                    href="/"
                    aria-label="Go to home"
                    className="flex min-w-0 items-center overflow-hidden rounded-sm border-0 bg-transparent p-0 text-left focus:outline-hidden focus-visible:ring-2 focus-visible:ring-trust-blue/50"
                  >
                    <span className="flex w-10 shrink-0 items-center justify-center" aria-hidden="true">
                      <span className="flex items-center gap-1.5">
                        <span className="h-6 w-1 rounded-full bg-foreground" />
                        <span className="h-2 w-2 rounded-xs bg-ember-red" />
                      </span>
                    </span>
                    <span className={`hidden whitespace-nowrap font-serif text-2xl italic tracking-tight text-foreground md:block ${labelTransitionClass} ${labelStateClass}`}>
                      olivetti
                    </span>
                  </GuardedLink>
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

        <div className={`scrollbar-thin flex min-h-0 flex-1 flex-col gap-1 overflow-x-hidden overflow-y-auto pt-3 pb-2 ${isCollapsed ? 'px-3 md:px-2' : 'px-3'}`}>
          {NAV_ITEMS.map((item) => (
            <NavRow
              key={item.label}
              item={item}
              count={item.href === '/transcripts' ? transcriptCount : undefined}
              pathname={pathname}
              isCollapsed={isCollapsed}
              labelClass={`${labelTransitionClass} ${labelStateClass}`}
            />
          ))}
          <div aria-hidden="true" className={NAV_DIVIDER} />
          <SidebarProjects
            item={PROJECTS}
            pathname={pathname}
            isCollapsed={isCollapsed}
            labelClass={`${labelTransitionClass} ${labelStateClass}`}
          />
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
          onOpenSettings={() => setSettingsOpen(true)}
          buttonRef={accountButton}
        />
        {/* Here because the sidebar owns the theme and the guards on signing out. */}
        <SettingsDialog
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          returnFocusTo={accountButton}
          theme={theme}
          supportsSystemTheme={supportsSystemTheme}
          onSetTheme={setThemePreference}
          onSignOutEverywhere={() => leave(true)}
          onDeleteAccount={askToDeleteAccount}
        />
        {user && (
          <DeleteAccountDialog
            open={deletingAccount}
            onOpenChange={setDeletingAccount}
            email={user.email}
            onDelete={handleDeleteAccount}
          />
        )}
      </div>
    </nav>
  )
}
