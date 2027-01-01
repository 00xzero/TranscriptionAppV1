"use client"

import * as React from 'react'
import type { AppUser } from '@/lib/auth/AuthProvider'
import { Settings, Moon, Sun, Monitor, LogOut, ChevronsUpDown } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { AppTheme } from '@/types/theme'

interface AccountMenuProps {
  /** Nullable so the theme toggle + sign out stay reachable while getUser() is loading or has failed. */
  user: AppUser | null
  isCollapsed: boolean
  /** Current theme preference: 'light' | 'dark' | 'system'. */
  theme: AppTheme
  supportsSystemTheme: boolean
  onSetTheme: (theme: AppTheme) => void
  /** Sidebar's guarded handleSignOut — passed through unchanged (recording-artifact guard lives there). */
  onSignOut: () => void
  onOpenSettings: () => void
  /** The account row, where focus returns when Settings closes. */
  buttonRef?: React.Ref<HTMLButtonElement>
}

// Characters as people see them: an emoji can be several joined together.
const firstOf = (text: string, count: number) =>
  Array.from(new Intl.Segmenter().segment(text), ({ segment }) => segment).slice(0, count).join('')

// Derive up-to-two-letter initials, falling back to '?' when there is no user yet.
function getUserInitials(user: AppUser | null): string {
  if (!user) return '?'
  const email = user.email || ''
  const name = (user.name || email || '?').trim()

  if (!name) return '?'

  if (name.includes(' ')) {
    const parts = name.split(' ').filter((part: string) => part.length > 0)
    if (parts.length >= 2) {
      return (firstOf(parts[0], 1) + firstOf(parts[parts.length - 1], 1)).toUpperCase()
    }
  }

  const initials = firstOf(name, 2).toUpperCase()
  return initials.length > 0 ? initials : '?'
}

const avatarClass =
  'w-8 h-8 rounded-full bg-ink dark:bg-paper text-paper dark:text-ink flex items-center justify-center font-mono text-xs shrink-0'

const themeToggleMetrics = {
  '--theme-toggle-item-size': '1.75rem',
  '--theme-toggle-item-gap': '0.125rem',
} as React.CSSProperties

export const THEME_OPTIONS: { value: AppTheme; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
]

// Inline three-way theme control. The options are Radix radio menu items styled
// as segmented buttons, so they keep the menu's keyboard model while preserving
// the compact toggle-button feel.
function ThemeToggle({
  theme,
  supportsSystemTheme,
  onSetTheme,
}: {
  theme: AppTheme
  supportsSystemTheme: boolean
  onSetTheme: (theme: AppTheme) => void
}) {
  const options = supportsSystemTheme
    ? THEME_OPTIONS
    : THEME_OPTIONS.filter((opt) => opt.value !== 'system')
  const activeIndex = Math.max(
    0,
    options.findIndex((opt) => opt.value === theme)
  )
  const optionRefs = React.useRef<Array<HTMLDivElement | null>>([])

  const selectOption = React.useCallback(
    (index: number) => {
      const nextIndex = (index + options.length) % options.length
      const nextOption = options[nextIndex]
      if (!nextOption) return
      onSetTheme(nextOption.value)
      requestAnimationFrame(() => optionRefs.current[nextIndex]?.focus())
    },
    [onSetTheme, options]
  )

  const handleOptionKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>, index: number) => {
      // Horizontal keys cycle the segments (radiogroup feel). Up/Down are left
      // to Radix so they navigate between menu rows — stopPropagation() here
      // keeps Radix from also acting on the keys we handle. Do NOT handle
      // ArrowUp/ArrowDown, or vertical menu navigation gets trapped in the group.
      switch (event.key) {
        case 'ArrowRight':
          event.preventDefault()
          event.stopPropagation()
          selectOption(index + 1)
          break
        case 'ArrowLeft':
          event.preventDefault()
          event.stopPropagation()
          selectOption(index - 1)
          break
        case 'Home':
          event.preventDefault()
          event.stopPropagation()
          selectOption(0)
          break
        case 'End':
          event.preventDefault()
          event.stopPropagation()
          selectOption(options.length - 1)
          break
      }
    },
    [options.length, selectOption]
  )

  return (
    <div className="flex items-center gap-2 px-3 py-2">
      <span className="text-xs text-muted dark:text-paper/60">Appearance</span>
      <DropdownMenuRadioGroup
        value={theme}
        onValueChange={(value) => onSetTheme(value as AppTheme)}
        aria-label="Appearance"
        className="relative ml-auto flex items-center gap-[var(--theme-toggle-item-gap)] rounded-md border border-subtle-border p-0.5"
        style={themeToggleMetrics}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-0.5 top-0.5 h-[var(--theme-toggle-item-size)] w-[var(--theme-toggle-item-size)] rounded bg-ink transition-transform duration-200 ease-out motion-reduce:transition-none dark:bg-paper"
          style={{
            transform: `translateX(calc(${activeIndex} * (var(--theme-toggle-item-size) + var(--theme-toggle-item-gap))))`,
          }}
        />
        {options.map((opt, index) => {
          const active = theme === opt.value
          return (
            <DropdownMenuRadioItem
              key={opt.value}
              value={opt.value}
              textValue={opt.label}
              ref={(node) => {
                optionRefs.current[index] = node
              }}
              aria-label={opt.label}
              onSelect={(event) => event.preventDefault()}
              onKeyDown={(event) => handleOptionKeyDown(event, index)}
              className={`relative z-10 flex h-[var(--theme-toggle-item-size)] w-[var(--theme-toggle-item-size)] items-center justify-center rounded transition-colors focus:outline-hidden data-[highlighted]:ring-1 data-[highlighted]:ring-inset data-[highlighted]:ring-ink/15 dark:data-[highlighted]:ring-paper/20 ${
                active
                  ? 'text-paper dark:text-ink'
                  : 'text-foreground/50 hover:bg-subtle data-[highlighted]:bg-subtle'
              }`}
            >
              <opt.icon className="w-4 h-4" strokeWidth={1.75} />
            </DropdownMenuRadioItem>
          )
        })}
      </DropdownMenuRadioGroup>
    </div>
  )
}

export default function AccountMenu({
  user,
  isCollapsed,
  theme,
  supportsSystemTheme,
  onSetTheme,
  onSignOut,
  onOpenSettings,
  buttonRef,
}: AccountMenuProps) {
  // Set while the menu closes for Settings, which opens once it has gone, so
  // the menu doesn't take the focus back from it.
  const openingSettings = React.useRef(false)
  const initials = getUserInitials(user)
  const displayName =
    user?.name || user?.email?.split('@')[0] || 'Account'
  const email = user?.email ?? ''

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          ref={buttonRef}
          type="button"
          aria-label="Account menu"
          className="
            w-full flex items-center justify-start gap-3 rounded-md p-2 text-left overflow-hidden transition-colors
            hover:bg-subtle
            data-[state=open]:bg-subtle
            focus:outline-hidden focus-visible:ring-2 focus-visible:ring-trust-blue/50
          "
        >
          <div className={avatarClass}>{initials}</div>
          {/* Name/email/affordance — always mounted (opacity/translate animate on collapse) so it
              glides in step with the sidebar's own labels instead of popping in. Mobile stays
              avatar-only via `hidden md:flex`. */}
          <div
            aria-hidden={isCollapsed}
            className={`
              hidden md:flex flex-1 min-w-0 items-center gap-2
              transition-[opacity,translate] duration-200 motion-reduce:transition-none
              ${isCollapsed ? 'opacity-0 -translate-x-1 pointer-events-none delay-0' : 'opacity-100 translate-x-0 delay-100'}
            `}
          >
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-ink dark:text-paper truncate">
                {displayName}
              </p>
              {email && (
                <p className="text-[11px] text-muted dark:text-paper/50 font-mono truncate">
                  {email}
                </p>
              )}
            </div>
            <ChevronsUpDown className="w-4 h-4 text-ink/40 dark:text-paper/40 shrink-0" strokeWidth={1.75} />
          </div>
        </button>
      </DropdownMenuTrigger>

      <DropdownMenuContent
        side="top"
        align="start"
        sideOffset={8}
        className="w-60"
        onCloseAutoFocus={(event) => {
          if (!openingSettings.current) return
          openingSettings.current = false
          event.preventDefault()
          onOpenSettings()
        }}
      >
        {/* Identity header — non-interactive, slightly taller than the action rows. */}
        <div className="flex items-center gap-3 px-3 py-2.5">
          <div className={avatarClass}>{initials}</div>
          <div className="min-w-0">
            <p className="text-sm font-bold text-ink dark:text-paper truncate">{displayName}</p>
            {email && (
              <p className="text-xs text-muted dark:text-paper/50 font-mono truncate">{email}</p>
            )}
          </div>
        </div>

        <DropdownMenuSeparator />

        <DropdownMenuItem className="gap-2.5" onSelect={() => { openingSettings.current = true }}>
          <Settings className="w-4 h-4 opacity-60 shrink-0" strokeWidth={1.75} />
          <span>Settings</span>
        </DropdownMenuItem>

        <DropdownMenuSeparator />

        {/* Appearance — inline three-way toggle (buttons keep the menu open). */}
        <ThemeToggle
          theme={theme}
          supportsSystemTheme={supportsSystemTheme}
          onSetTheme={onSetTheme}
        />

        <DropdownMenuSeparator />

        <DropdownMenuItem className="gap-2.5" onSelect={() => onSignOut()}>
          <LogOut className="w-4 h-4 opacity-60 shrink-0" strokeWidth={1.75} />
          <span>Sign out</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
