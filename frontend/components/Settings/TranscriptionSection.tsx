'use client'

import { ENGINES_OFFERED, engineSwitches, languageHint, languagesOffered, withEngineChoice } from '@/components/CaptureModal/CaptureAdvancedOptions'
import CaptureProjectField from '@/components/CaptureModal/CaptureProjectField'
import KeyTermsInput from '@/components/CaptureModal/KeyTermsInput'
import { Switch } from '@/components/ui/switch'
import { defaultTranscriptionOptions } from '@/core/transcription/default-options'
import { TRANSCRIPTION_ENGINE_BRANDS } from '@/contracts/transcription-options'
import { canRecordWith, choiceLabel, engineChoice, optionsForRecording } from '@/core/transcription/engines/capabilities'
import { isProjectAvailable } from '@/core/projects/tree'
import type { useKeyTermsField } from '@/lib/capture/useKeyTermsField'
import { useProjectsData } from '@/lib/projects/ProjectsProvider'
import { cn } from '@/lib/utils'
import { Choice, Group, Hint, QUIET_FIELD, Row, SAVED_HERE, rowLabelId } from './parts'
import type { SavedSettings } from './useSavedSettings'

export function TranscriptionSection({ settings, field }: {
  settings: SavedSettings
  field: ReturnType<typeof useKeyTermsField>
}) {
  const { preferences, ready, save } = settings
  const unfinished = field.keyTermInput.trim() !== ''
  const { tree, projectsLoading, projectError } = useProjectsData()
  const options = defaultTranscriptionOptions(preferences)
  const { speakers, fillerWords, profanity } = engineSwitches(options)
  const uploadsOnlyHint = canRecordWith(options)
    ? undefined
    : `${TRANSCRIPTION_ENGINE_BRANDS[options.engine]} is for uploads only. Recordings start with ${choiceLabel(engineChoice(optionsForRecording(options, null)))} instead.`
  const chooseEngine = (choice: string) => {
    const { engine, model, language } = withEngineChoice(options, choice)
    save({ defaultEngine: engine, defaultModel: model ?? null, defaultLanguage: language })
  }
  const remember = preferences.rememberLastOptions
  // A default that has been deleted since: Capture files in Unfiled then, so say that.
  const project = preferences.defaultProjectId
  const projectGone = project !== null && !projectsLoading && !projectError && !isProjectAvailable(tree, project)
  return (
    <>
      <Group title="Options for new transcripts" hint={SAVED_HERE}>
        <Row
          id="rememberOptions"
          hint="Capture starts with the engine, language and other options last used in this browser. Turn this off to always start with the defaults below."
        >
          <Switch
            aria-labelledby={rowLabelId('rememberOptions')}
            checked={remember}
            disabled={!ready}
            onCheckedChange={(rememberLastOptions) => save({ rememberLastOptions })}
          />
        </Row>
        <Row id="defaultEngine" decidedBy={remember && 'rememberOptions'} hint={uploadsOnlyHint}>
          <Choice id="defaultEngine" value={engineChoice(options)} options={ENGINES_OFFERED} disabled={!ready || remember} onChange={chooseEngine} />
        </Row>
        <Row id="defaultLanguage" decidedBy={remember && 'rememberOptions'} hint={languageHint(options)}>
          <Choice id="defaultLanguage" value={options.language} options={languagesOffered(options)} disabled={!ready || remember} onChange={(defaultLanguage) => save({ defaultLanguage })} />
        </Row>
        <Row id="detectSpeakers" decidedBy={remember && 'rememberOptions'} hint={speakers.hint}>
          <Switch
            aria-labelledby={rowLabelId('detectSpeakers')}
            checked={speakers.checked}
            disabled={!ready || remember || !speakers.available}
            onCheckedChange={(defaultDetectSpeakers) => save({ defaultDetectSpeakers })}
          />
        </Row>
        <Row id="fillerWords" decidedBy={remember && 'rememberOptions'} hint={fillerWords.hint}>
          <Switch
            aria-labelledby={rowLabelId('fillerWords')}
            checked={fillerWords.checked}
            disabled={!ready || remember || !fillerWords.available}
            onCheckedChange={(defaultKeepFillerWords) => save({ defaultKeepFillerWords })}
          />
        </Row>
        <Row id="maskProfanity" decidedBy={remember && 'rememberOptions'} hint={profanity.hint}>
          <Switch
            aria-labelledby={rowLabelId('maskProfanity')}
            checked={profanity.checked}
            disabled={!ready || remember || !profanity.available}
            onCheckedChange={(defaultMaskProfanity) => save({ defaultMaskProfanity })}
          />
        </Row>
      </Group>
      <Group title="Filled in every time" hint={SAVED_HERE}>
        <Row id="defaultProject" hint="Where new transcripts go. Capture opened inside a project still uses that project.">
          <div className="min-w-0 max-w-full shrink-0 sm:max-w-64">
            <CaptureProjectField
              labelledBy={rowLabelId('defaultProject')}
              className={cn(
                QUIET_FIELD,
                'h-9 max-w-full focus:border-transparent focus:ring-2 focus:ring-trust-blue/30 data-[state=open]:border-transparent data-[state=open]:bg-subtle'
              )}
              projectId={projectGone ? null : project}
              onProjectChange={(defaultProjectId) => save({ defaultProjectId })}
              disabled={!ready}
            />
          </div>
        </Row>
        <Row
          id="keyTerms"
          hint={
            <>
              Names and phrases the engine should listen for. We fill them in for new uploads and recordings; changes there apply only to that one. They stay here after you sign out.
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
      </Group>
    </>
  )
}
