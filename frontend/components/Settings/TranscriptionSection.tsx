'use client'

import KeyTermsInput from '@/components/CaptureModal/KeyTermsInput'
import type { useKeyTermsField } from '@/lib/capture/useKeyTermsField'
import { Group, Hint, Row, SAVED_HERE } from './parts'
import type { SavedSettings } from './useSavedSettings'

export function TranscriptionSection({ settings, field }: {
  settings: SavedSettings
  field: ReturnType<typeof useKeyTermsField>
}) {
  const { preferences, ready } = settings
  const unfinished = field.keyTermInput.trim() !== ''
  return (
    <Group>
      <Row
        id="keyTerms"
        hint={
          <>
            Names and phrases the engine should listen for. We fill them in for new uploads and recordings; changes there apply only to that one. {SAVED_HERE} They stay here after you sign out.
          </>
        }
        below={
          <div className="mt-3">
            <KeyTermsInput
              bare
              inputId="settings-key-terms"
              keyTerms={preferences.keyTerms}
              keyTermInput={field.keyTermInput}
              setKeyTermInput={field.setKeyTermInput}
              keyTermsError={field.keyTermsError}
              disabled={!ready}
              onKeyDown={field.handleKeyTermKeyDown}
              onAddClick={field.handleAddTermClick}
              onRemoveTerm={field.removeTerm}
            />
            <Hint className="mt-2 empty:hidden">{unfinished && 'Press Enter to add it.'}</Hint>
          </div>
        }
      />
      <Row
        id="captureOptions"
        hint="Choose these when you upload or record. This browser remembers your last choices, and shares them between accounts."
      />
    </Group>
  )
}
