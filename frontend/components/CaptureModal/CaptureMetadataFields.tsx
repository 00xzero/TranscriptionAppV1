import CaptureDetails from './CaptureDetails'
import KeyTermsInput from './KeyTermsInput'
import CaptureAdvancedOptions, { UPLOADS_ONLY_HINT, keyTermsHint } from './CaptureAdvancedOptions'
import type { TranscriptionOptions } from '@/contracts/transcription-options'
import { choiceLabel, engineChoice } from '@/core/transcription/engines/capabilities'

interface CaptureMetadataFieldsProps {
  projectId: string | null
  onProjectChange: (projectId: string | null) => void
  title: string
  setTitle: (value: string) => void
  titleError: string | null
  keyTerms: string[]
  /** What Settings holds is in: until then the terms and options can't be changed. */
  keyTermsReady: boolean
  keyTermInput: string
  setKeyTermInput: (value: string) => void
  keyTermsError: string | null
  handleKeyTermKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void
  handleAddTermClick: () => void
  removeTerm: (index: number) => void
  transcriptionOptions: TranscriptionOptions
  onTranscriptionOptionsChange: (options: TranscriptionOptions) => void
  /** Set for a recording, and whether its engine stands in for one that takes only uploads. */
  recording?: { engineReplaced: boolean }
  disabled: boolean
}

export default function CaptureMetadataFields({
  projectId,
  onProjectChange,
  title,
  setTitle,
  titleError,
  keyTerms,
  keyTermsReady,
  keyTermInput,
  setKeyTermInput,
  keyTermsError,
  handleKeyTermKeyDown,
  handleAddTermClick,
  removeTerm,
  transcriptionOptions,
  onTranscriptionOptionsChange,
  recording,
  disabled,
}: CaptureMetadataFieldsProps) {
  return (
    <>
      <CaptureDetails
        projectId={projectId}
        onProjectChange={onProjectChange}
        title={title}
        setTitle={setTitle}
        titleError={titleError}
        disabled={disabled}
      />
      <KeyTermsInput
        keyTerms={keyTerms}
        keyTermInput={keyTermInput}
        setKeyTermInput={setKeyTermInput}
        keyTermsError={keyTermsError}
        disabled={disabled || !keyTermsReady}
        onKeyDown={handleKeyTermKeyDown}
        onAddClick={handleAddTermClick}
        onRemoveTerm={removeTerm}
        unused={keyTermsHint(transcriptionOptions, keyTerms)}
      />
      {/* Outside Advanced, which starts closed: another company will get the audio. */}
      {recording?.engineReplaced && (
        <p role="status" className="text-xs text-muted">
          {UPLOADS_ONLY_HINT} This recording will use {choiceLabel(engineChoice(transcriptionOptions))}.
        </p>
      )}
      <CaptureAdvancedOptions
        engineHint={recording && !recording.engineReplaced ? UPLOADS_ONLY_HINT : undefined}
        forRecording={recording !== undefined}
        options={transcriptionOptions}
        onOptionsChange={onTranscriptionOptionsChange}
        disabled={disabled || !keyTermsReady}
      />
    </>
  )
}
