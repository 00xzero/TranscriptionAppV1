'use client'

import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { PLAYBACK_RATES, SKIP_SECONDS, type Preferences } from '@/contracts/preferences'
import { useApplePlatform } from '@/lib/editor/undoShortcut'
import { Choice, Group, Row, SAVED_HERE, rowLabelId } from './parts'
import type { SavedSettings } from './useSavedSettings'

const SPEEDS = PLAYBACK_RATES.map((rate) => ({ value: String(rate), label: `${rate}x` }))
const SKIPS = SKIP_SECONDS.map((seconds) => ({ value: String(seconds), label: `${seconds} seconds` }))

function Key({ children }: { children: string }) {
  return (
    <kbd className="inline-flex min-w-7 items-center justify-center rounded border border-border bg-subtle px-1.5 py-0.5 font-mono text-xs text-foreground">
      {children}
    </kbd>
  )
}

function shortcuts(apple: boolean, skipSeconds: number): { does: string; keys: string[]; or?: string[] }[] {
  const command = apple ? '⌘' : 'Ctrl'
  return [
    { does: 'Play or pause', keys: ['Space'] },
    { does: `Back or forward ${skipSeconds} seconds`, keys: ['J'], or: ['L'] },
    { does: 'Back or forward a quarter of a second', keys: [','], or: ['.'] },
    { does: 'Find and replace', keys: [command, 'F'] },
    { does: 'Export', keys: [command, 'E'] },
    { does: 'Undo', keys: [command, 'Z'] },
    apple
      ? { does: 'Redo', keys: [command, '⇧', 'Z'] }
      : { does: 'Redo', keys: [command, 'Y'], or: [command, 'Shift', 'Z'] },
    { does: 'Split a segment, while editing its text', keys: ['Enter'] },
  ]
}

export function EditorSection({ settings, onOpenAppearance }: { settings: SavedSettings; onOpenAppearance: () => void }) {
  const { preferences, ready, save } = settings
  const apple = useApplePlatform()
  return (
    <>
      <Group title="Playback" hint={SAVED_HERE}>
        <Row id="startingSpeed" hint="Used when you open a transcript.">
          <Choice
            id="startingSpeed"
            value={String(preferences.startingSpeed)}
            options={SPEEDS}
            disabled={!ready}
            onChange={(value) => save({ startingSpeed: Number(value) as Preferences['startingSpeed'] })}
          />
        </Row>
        <Row id="skip" hint="J goes back and L goes forward. The player's own buttons move 5 seconds.">
          <Choice
            id="skip"
            value={String(preferences.skipSeconds)}
            options={SKIPS}
            disabled={!ready}
            onChange={(value) => save({ skipSeconds: Number(value) as Preferences['skipSeconds'] })}
          />
        </Row>
        <Row id="followAudio" hint="Scrolls to the words being played. When it's off, Sync to audio in the transcript follows them.">
          <Switch
            aria-labelledby={rowLabelId('followAudio')}
            checked={preferences.followAudio}
            disabled={!ready}
            onCheckedChange={(followAudio) => save({ followAudio })}
          />
        </Row>
        <Row id="look">
          <Button onClick={onOpenAppearance} className="shrink-0">Open Appearance</Button>
        </Row>
      </Group>
      <Group>
        <Row
          id="shortcuts"
          hint="In an open transcript. The playback keys work when the focus isn't on a field or button."
          below={
            <ul className="mt-2 divide-y divide-subtle-border">
              {shortcuts(apple, preferences.skipSeconds).map(({ does, keys, or }) => (
                <li key={does} className="flex items-center justify-between gap-6 py-2.5 text-sm text-foreground">
                  {does}
                  <span className="flex shrink-0 items-center gap-1">
                    {keys.map((key) => <Key key={key}>{key}</Key>)}
                    {or && <span className="px-0.5 text-[13px] text-muted">or</span>}
                    {or?.map((key) => <Key key={key}>{key}</Key>)}
                  </span>
                </li>
              ))}
            </ul>
          }
        />
      </Group>
    </>
  )
}
