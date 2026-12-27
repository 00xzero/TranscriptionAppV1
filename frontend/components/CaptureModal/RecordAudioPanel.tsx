import { Label } from '@/components/ui/label'
import { MicrophoneSelect, MicrophoneTest } from './MicrophoneControls'
import CaptureMetadataFields from './CaptureMetadataFields'
import type { TranscriptionOptions } from '@/contracts/transcription-options'
import type { MicTestApi } from '@/lib/recording/useMicTest'

const micSelectId = 'capture-mic-select'

interface RecordAudioPanelProps {
  projectId: string | null
  onProjectChange: (projectId: string | null) => void
  title: string
  setTitle: (value: string) => void
  titleError: string | null
  keyTerms: string[]
  keyTermsReady: boolean
  keyTermInput: string
  setKeyTermInput: (value: string) => void
  keyTermsError: string | null
  handleKeyTermKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void
  handleAddTermClick: () => void
  removeTerm: (index: number) => void
  transcriptionOptions: TranscriptionOptions
  onTranscriptionOptionsChange: (options: TranscriptionOptions) => void
  /** The engine chosen for uploads can't record, so another one stands in for it here. */
  engineReplaced: boolean
  isUploading: boolean
  /** Locks the transcript details while an upload or recording start is in progress. */
  fieldsDisabled: boolean
  micTest: MicTestApi
  codecSupported: boolean | null
  recordingActive: boolean
}

export default function RecordAudioPanel({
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
  engineReplaced,
  isUploading,
  fieldsDisabled,
  micTest,
  codecSupported,
  recordingActive,
}: RecordAudioPanelProps) {
  const micControlsDisabled = isUploading || recordingActive || codecSupported === false

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <p className="block text-[11px] font-mono uppercase tracking-wider text-muted dark:text-foreground/60">Microphone</p>
        <div className="space-y-1">
          <Label className="text-xs font-medium opacity-80" htmlFor={micSelectId}>Input device</Label>
          <MicrophoneSelect id={micSelectId} micTest={micTest} disabled={micControlsDisabled} className="bg-(--field)/50" />
        </div>
        <MicrophoneTest micTest={micTest} disabled={micControlsDisabled} codecSupported={codecSupported} />
      </div>

      <CaptureMetadataFields
        projectId={projectId}
        onProjectChange={onProjectChange}
        title={title}
        setTitle={setTitle}
        titleError={titleError}
        keyTerms={keyTerms}
        keyTermsReady={keyTermsReady}
        keyTermInput={keyTermInput}
        setKeyTermInput={setKeyTermInput}
        keyTermsError={keyTermsError}
        handleKeyTermKeyDown={handleKeyTermKeyDown}
        handleAddTermClick={handleAddTermClick}
        removeTerm={removeTerm}
        transcriptionOptions={transcriptionOptions}
        onTranscriptionOptionsChange={onTranscriptionOptionsChange}
        recording={{ engineReplaced }}
        disabled={fieldsDisabled}
      />
    </div>
  )
}
