'use client'

import { Item } from '@radix-ui/react-radio-group'
import { THEME_OPTIONS } from '@/components/AccountMenu'
import { RadioGroup } from '@/components/ui/radio-group'
import type { Preferences } from '@/contracts/preferences'
import { TRANSCRIPT_TEXT_CLASS, transcriptTextStyle } from '@/lib/settings/transcriptLook'
import { cn } from '@/lib/utils'
import type { AppTheme } from '@/types/theme'
import { Choice, Group, Row, SAVED_HERE, SHARED_HERE, rowLabelId } from './parts'
import type { SavedSettings } from './useSavedSettings'

export interface ThemeControl {
  theme: AppTheme
  supportsSystemTheme: boolean
  onSetTheme: (theme: AppTheme) => void
}

const DATES = [
  { value: 'automatic', label: 'Automatic' },
  { value: 'day-first', label: 'DD/MM/YYYY' },
  { value: 'month-first', label: 'MM/DD/YYYY' },
  { value: 'iso', label: 'YYYY-MM-DD' },
] as const
const TIMES = [
  { value: 'automatic', label: 'Automatic' },
  { value: '12-hour', label: '12-hour' },
  { value: '24-hour', label: '24-hour' },
] as const
const SIZES = [
  { value: 'small', label: 'Small' },
  { value: 'normal', label: 'Normal' },
  { value: 'large', label: 'Large' },
  { value: 'extra-large', label: 'Extra large' },
] as const
const FONTS = [
  { value: 'sans', label: 'Sans serif' },
  { value: 'serif', label: 'Serif' },
] as const
const WIDTHS = [
  { value: 'narrow', label: 'Narrow' },
  { value: 'normal', label: 'Normal' },
  { value: 'wide', label: 'Wide' },
] as const

/** How much of the preview each width takes: a picture of the difference, not its measure. */
const PREVIEW_WIDTHS: Record<Preferences['textWidth'], string> = {
  narrow: 'max-w-[70%]',
  normal: 'max-w-[85%]',
  wide: 'max-w-full',
}

export function AppearanceSection({ theme, supportsSystemTheme, onSetTheme, settings }: ThemeControl & {
  settings: SavedSettings
}) {
  const { preferences, ready, save } = settings
  return (
    <>
      <Group title="Olivetti">
        <Row id="theme" hint={SHARED_HERE}>
          <RadioGroup
            value={theme}
            onValueChange={(value) => onSetTheme(value as AppTheme)}
            orientation="horizontal"
            aria-labelledby={rowLabelId('theme')}
            className="flex shrink-0 gap-0.5 rounded-md bg-subtle p-0.5"
          >
            {THEME_OPTIONS.filter((option) => supportsSystemTheme || option.value !== 'system').map((option) => (
              <Item
                key={option.value}
                value={option.value}
                aria-label={option.label}
                title={option.label}
                className="flex h-8 w-10 items-center justify-center rounded text-muted transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-trust-blue/50 data-[state=checked]:bg-subtle-hover data-[state=checked]:text-foreground"
              >
                <option.icon className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
              </Item>
            ))}
          </RadioGroup>
        </Row>
      </Group>
      <Group title="Dates and times" hint={SAVED_HERE}>
        <Row id="dateFormat" hint="In lists, transcripts and People. Exported files and recording names keep their own.">
          <Choice id="dateFormat" value={preferences.dateFormat} options={DATES} disabled={!ready} onChange={(dateFormat) => save({ dateFormat })} />
        </Row>
        <Row id="timeFormat" hint="Where a time of day is shown, such as in the list of transcripts.">
          <Choice id="timeFormat" value={preferences.timeFormat} options={TIMES} disabled={!ready} onChange={(timeFormat) => save({ timeFormat })} />
        </Row>
      </Group>
      <Group title="Transcripts" hint={SAVED_HERE}>
        <Row id="textSize">
          <Choice id="textSize" value={preferences.textSize} options={SIZES} disabled={!ready} onChange={(textSize) => save({ textSize })} />
        </Row>
        <Row id="textFont">
          <Choice id="textFont" value={preferences.textFont} options={FONTS} disabled={!ready} onChange={(textFont) => save({ textFont })} />
        </Row>
        <Row
          id="textWidth"
          below={
            <div
              role="img"
              aria-label="How a transcript will look"
              data-testid="transcript-preview"
              className="mt-3 rounded-md border border-border bg-(--bg) px-5 py-4"
              style={transcriptTextStyle(preferences)}
            >
              <div className={cn(PREVIEW_WIDTHS[preferences.textWidth])}>
                <p className="mb-1.5 text-sm font-bold text-foreground">
                  Priya <span className="ml-2 font-mono text-[11px] font-normal text-muted">00:42</span>
                </p>
                <p className={cn(TRANSCRIPT_TEXT_CLASS, 'text-ink/90 dark:text-paper/80')}>
                  Let&apos;s agree the opening date first. Everything else depends on it, so I&apos;d rather settle that today than leave it until the next visit.
                </p>
              </div>
            </div>
          }
        >
          <Choice id="textWidth" value={preferences.textWidth} options={WIDTHS} disabled={!ready} onChange={(textWidth) => save({ textWidth })} />
        </Row>
      </Group>
    </>
  )
}
