'use client'

import { Fragment, useEffect, useRef, useState, type RefObject } from 'react'
import { Search } from 'lucide-react'
import { Dialog, DialogCloseButton, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { usePasswordReset, type PasswordReset } from '@/lib/account/usePasswordReset'
import { useKeyTermsField } from '@/lib/capture/useKeyTermsField'
import { cn } from '@/lib/utils'
import { AccountSection } from './AccountSection'
import { AppearanceSection, type ThemeControl } from './AppearanceSection'
import { EditorSection } from './EditorSection'
import { NotificationsSection } from './NotificationsSection'
import { ComingSoon, OWN_ESCAPE, rowId } from './parts'
import { PrivacySection } from './PrivacySection'
import { RecordingSection } from './RecordingSection'
import { SECTIONS, searchSettings, settingEntry, type SectionId, type SettingId } from './sections'
import { TranscriptionSection } from './TranscriptionSection'
import { useSavedSettings } from './useSavedSettings'

const sectionLabel = (id: SectionId) => SECTIONS.find((section) => section.id === id)!.label

const NAV_BUTTON =
  'flex shrink-0 items-center gap-3 whitespace-nowrap rounded-md px-3 text-left text-sm font-medium text-foreground transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-trust-blue/50 md:w-full'

interface SettingsDialogProps extends ThemeControl {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The button that leads here: focus goes back to it. */
  returnFocusTo: RefObject<HTMLElement | null>
  // Each does it, or says why it can't yet. They run once the dialog has gone, as they may open one of their own.
  onSignOutEverywhere: () => void
  onDeleteAccount: () => void
}

export function SettingsDialog({ open, onOpenChange, returnFocusTo, onSignOutEverywhere, onDeleteAccount, ...theme }: SettingsDialogProps) {
  const onceClosed = useRef<(() => void) | null>(null)
  const closeThen = (action: () => void) => {
    onceClosed.current = action
    onOpenChange(false)
  }
  const passwordReset = usePasswordReset()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        focusSelfOnOpen
        className="group/settings top-[8vh] flex h-[min(700px,84vh,calc(92dvh-var(--keyboard,0px)-8px))] w-[960px] max-w-[92vw] flex-col overflow-hidden p-0"
        onEscapeKeyDown={(event) => { if (document.activeElement?.closest(`[${OWN_ESCAPE}]`)) event.preventDefault() }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          returnFocusTo.current?.focus()
          const action = onceClosed.current
          onceClosed.current = null
          action?.()
        }}
      >
        <Settings
          theme={theme}
          passwordReset={passwordReset}
          onSignOutEverywhere={() => closeThen(onSignOutEverywhere)}
          onDeleteAccount={() => closeThen(onDeleteAccount)}
        />
      </DialogContent>
    </Dialog>
  )
}

/** Mounted with the dialog, so it always opens on Account. */
function Settings({ theme, passwordReset, onSignOutEverywhere, onDeleteAccount }: {
  theme: ThemeControl
  passwordReset: PasswordReset
  onSignOutEverywhere: () => void
  onDeleteAccount: () => void
}) {
  const [section, setSection] = useState<SectionId>('account')
  const [query, setQuery] = useState('')
  /** The row to go to once its section is drawn. A new object each time, so the same row can be asked for twice. */
  const [target, setTarget] = useState<{ id: SettingId } | null>(null)
  const settings = useSavedSettings()
  // Held here, not in its section, so a term half typed is still there after a look at another section.
  const keyTermsField = useKeyTermsField({
    keyTerms: settings.preferences.keyTerms,
    onKeyTermsChange: (keyTerms) => settings.save({ keyTerms }),
  })
  const unfinishedHere = section === 'transcription' && keyTermsField.keyTermInput.trim() !== ''
  const body = useRef<HTMLDivElement>(null)
  const nav = useRef<HTMLElement>(null)

  const openSection = (id: SectionId) => {
    setSection(id)
    setTarget(null)
    settings.clearSaved()
    if (body.current) body.current.scrollTop = 0
  }
  const openSetting = (id: SettingId) => {
    setSection(settingEntry(id).section)
    settings.clearSaved()
    setQuery('')
    setTarget({ id })
  }

  useEffect(() => {
    if (!target) return
    const row = document.getElementById(rowId(target.id))
    row?.scrollIntoView({ block: 'center' })
    row?.focus({ preventScroll: true })
  }, [target])

  const searching = query.trim() !== ''
  const results = searchSettings(query)

  // On a narrow screen the sections are a strip that scrolls sideways, drawn from its start again after a search.
  useEffect(() => {
    if (searching) return
    nav.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [section, searching])

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-border pl-6 pr-4">
        <DialogTitle>Settings</DialogTitle>
        <div className="flex items-center gap-3">
          <span role="status" className="text-[13px] text-muted">{settings.justSaved && !unfinishedHere && 'Saved'}</span>
          <DialogCloseButton />
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div className="flex shrink-0 flex-col gap-3 border-b border-border bg-subtle p-3 max-md:group-data-[keyboard]/settings:not-focus-within:hidden md:w-58 md:overflow-y-auto md:border-b-0 md:border-r md:py-4">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden="true" />
            <Input
              type="search"
              aria-label="Search settings"
              placeholder="Search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || !results[0]) return
                event.preventDefault()
                openSetting(results[0])
              }}
              className="pl-9"
            />
          </div>
          {searching ? (
            <div className="max-h-[min(12rem,25dvh)] overflow-y-auto md:max-h-none md:overflow-visible">
              <p role="status" className={results.length > 0 ? 'sr-only' : 'px-3 py-2 text-sm text-muted'}>
                {results.length === 0 ? 'No settings found' : `${results.length} found`}
              </p>
              <ul className="space-y-0.5">
                {results.map((id) => {
                  const { label, section: of, comingSoon } = settingEntry(id)
                  return (
                    <li key={id}>
                      <button
                        type="button"
                        onClick={() => openSetting(id)}
                        className="w-full rounded-md px-3 py-2 text-left transition-colors hover:bg-subtle focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-trust-blue/50"
                      >
                        <span className="block text-sm font-medium text-foreground">{label}</span>
                        <span className="mt-0.5 flex items-center gap-2 text-xs text-muted">
                          {sectionLabel(of)}{comingSoon && <ComingSoon />}
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            </div>
          ) : (
            <nav ref={nav} aria-label="Settings sections" className="scrollbar-thin flex gap-1 overflow-x-auto md:flex-col md:overflow-visible">
              {SECTIONS.map(({ id, label, icon: Icon, group }, index) => (
                <Fragment key={id}>
                  {index > 0 && SECTIONS[index - 1].group !== group && (
                    <hr className="mx-3 my-1.5 hidden border-border md:block" />
                  )}
                  <button
                    type="button"
                    aria-current={section === id ? 'page' : undefined}
                    onClick={() => openSection(id)}
                    className={cn(NAV_BUTTON, 'h-9 md:h-10', section === id ? 'bg-subtle-hover' : 'hover:bg-subtle')}
                  >
                    <Icon className="h-[18px] w-[18px] shrink-0 opacity-80" strokeWidth={1.75} aria-hidden="true" />
                    {label}
                  </button>
                </Fragment>
              ))}
            </nav>
          )}
        </div>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {settings.unsaved && (
            <p role="alert" className="shrink-0 border-b border-ember-red/40 bg-ember-red/10 px-5 py-2.5 md:px-8 text-[13px] text-foreground">
              Couldn&apos;t save this in your browser. It lasts in this tab until you reload or close it.
            </p>
          )}
          {/* `relative` keeps what is hidden for screen readers in here: outside it, it makes the whole dialog scroll. */}
          <div ref={body} role="region" aria-label={sectionLabel(section)} className="scrollbar-thin relative min-h-0 min-w-0 flex-1 overflow-y-auto px-5 py-5 md:px-8 md:py-6">
            {section === 'account' && (
              <AccountSection passwordReset={passwordReset} onSignOutEverywhere={onSignOutEverywhere} onDeleteAccount={onDeleteAccount} />
            )}
            {section === 'appearance' && <AppearanceSection {...theme} settings={settings} />}
            {section === 'notifications' && <NotificationsSection />}
            {section === 'privacy' && <PrivacySection />}
            {section === 'transcription' && <TranscriptionSection settings={settings} field={keyTermsField} />}
            {section === 'recording' && <RecordingSection />}
            {section === 'editor' && <EditorSection settings={settings} onOpenAppearance={() => openSetting('textSize')} />}
          </div>
        </div>
      </div>
    </div>
  )
}
