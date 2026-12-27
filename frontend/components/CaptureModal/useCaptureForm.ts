import { useState, useCallback, useEffect } from 'react'
import { validateFile, MAX_FILE_SIZE_BYTES } from '@/lib/capture/upload'
import { useCapture } from '@/lib/capture/useCapture'
import { useKeyTermsField } from '@/lib/capture/useKeyTermsField'
import { useGuardedNavigate } from '@/lib/recording/guardedNavigation'
import { showCaptureWarning } from '@/lib/capture/warnings'
import { useProjectsData } from '@/lib/projects/ProjectsProvider'
import { isProjectAvailable } from '@/core/projects/tree'
import { captureTitleInputId } from './shared'
import { formatFileSize } from '@/lib/utils'
import { TRANSCRIPT_TITLE_TOO_LONG, transcriptTitleTooLong } from '@/core/transcripts/title'
import { readRecordingPreferences, readTranscriptionPreferences, saveTranscriptionPreferences } from '@/lib/capture/transcriptionPreferences'
import { canRecordWith, optionsForRecording } from '@/core/transcription/engines/capabilities'
import type { TranscriptionOptions } from '@/contracts/transcription-options'

interface UseCaptureFormParams {
  isCaptureModalOpen: boolean
  closeCaptureModal: () => void
  /** Where the dialog was opened from, if anywhere: the default destination. */
  intentProjectId?: string | null
  /** The terms kept in Settings; null until it is known whose they are. */
  savedKeyTerms: string[] | null
  /** The defaults set in Settings. Null starts with the options this browser used last. */
  defaultOptions?: TranscriptionOptions | null
  /** The destination set in Settings, for a capture not opened from inside a project. */
  defaultProjectId?: string | null
}

export function useCaptureForm({
  isCaptureModalOpen,
  closeCaptureModal,
  intentProjectId,
  savedKeyTerms,
  defaultOptions,
  defaultProjectId,
}: UseCaptureFormParams) {
  const guardedNav = useGuardedNavigate()
  const { upload, isUploading, error, progress, uploadBytes, resetError, cancel, canCancel,
    fieldsLocked, hasSubmission, hasRetry, online, phaseMessage } = useCapture()
  const { tree, projectsLoading, projectError } = useProjectsData()

  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [title, setTitle] = useState('')
  const [keyTerms, setKeyTerms] = useState<string[]>([])
  // What Settings holds is filled in once each time the dialog opens, before
  // anything can be added or sent. From then on it belongs to this capture:
  // nothing here changes Settings, or the other way round.
  const [keyTermsReady, setKeyTermsReady] = useState(false)
  const [startingProjectId, setStartingProjectId] = useState<string | null>(null)
  // The options of the last transcript begun in this browser, read as the
  // dialog opens: another tab may have begun one since, and a change made here
  // but never used is dropped.
  const [transcriptionOptions, setTranscriptionOptions] = useState<TranscriptionOptions>(readTranscriptionPreferences)
  // A recording uses the same ones, unless their engine takes only uploads.
  // Then it has its own: those chosen for it here, or the last ones recorded
  // with. Once it has its own, changing the upload's leaves them alone.
  const [lastRecorded, setLastRecorded] = useState(readRecordingPreferences)
  const [ownRecordingOptions, setOwnRecordingOptions] = useState<TranscriptionOptions | null>(null)
  const [chosenForRecording, setChosenForRecording] = useState(false)
  const [optionsReadForOpen, setOptionsReadForOpen] = useState(isCaptureModalOpen)
  if (optionsReadForOpen !== isCaptureModalOpen) {
    // Set while rendering the opening, so its first frame already shows them.
    setOptionsReadForOpen(isCaptureModalOpen)
    if (isCaptureModalOpen) {
      setTranscriptionOptions(readTranscriptionPreferences())
      setLastRecorded(readRecordingPreferences())
      setOwnRecordingOptions(null)
      setChosenForRecording(false)
    }
  }
  // After the last options are read, as defaults set in Settings replace them.
  if (isCaptureModalOpen && !keyTermsReady && savedKeyTerms) {
    setKeyTermsReady(true)
    setKeyTerms(savedKeyTerms)
    setStartingProjectId(defaultProjectId ?? null)
    if (defaultOptions) setTranscriptionOptions(defaultOptions)
  }
  const sharesOptions = ownRecordingOptions === null && canRecordWith(transcriptionOptions)
  // Defaults set in Settings come before what was last used.
  const recordingOptions = ownRecordingOptions ?? optionsForRecording(transcriptionOptions, defaultOptions ? null : lastRecorded)
  const setUploadOptions = (options: TranscriptionOptions) => {
    if (sharesOptions && chosenForRecording && !canRecordWith(options)) setOwnRecordingOptions(transcriptionOptions)
    setTranscriptionOptions(options)
  }
  const setRecordingOptions = (options: TranscriptionOptions) => {
    setChosenForRecording(true)
    if (sharesOptions) setTranscriptionOptions(options)
    else setOwnRecordingOptions(options)
  }
  const [fileError, setFileError] = useState<string | null>(null)
  const [titleSubmitBlocked, setTitleSubmitBlocked] = useState(false)
  // The destination the user picked. Undefined until they pick one, so the
  // intent's project applies without being copied into state on open.
  const [pickedProjectId, setPickedProjectId] = useState<string | null | undefined>(undefined)

  const {
    keyTermInput,
    setKeyTermInput,
    keyTermsError,
    setKeyTermsError,
    handleKeyTermKeyDown,
    handleAddTermClick,
    removeTerm,
  } = useKeyTermsField({ keyTerms, onKeyTermsChange: setKeyTerms })

  // Reset form when modal closes
  useEffect(() => {
    if (!isCaptureModalOpen) {
      setSelectedFile(null)
      setTitle('')
      setKeyTerms([])
      setKeyTermsReady(false)
      setKeyTermInput('')
      setKeyTermsError(null)
      setFileError(null)
      setTitleSubmitBlocked(false)
      setPickedProjectId(undefined)
      resetError()
    }
  }, [isCaptureModalOpen, resetError, setKeyTermInput, setKeyTermsError])

  // The title follows the file: picking one names it after the file, and losing
  // the file (removed, or replaced by one that fails validation) empties it. An
  // edit only lasts as long as the file it was made for.
  const handleFileSelect = useCallback((file: File) => {
    resetError() // A new selection abandons the old logical file submission.
    const validationError = validateFile(file)
    setTitleSubmitBlocked(false)
    if (validationError) {
      setFileError(validationError)
      setSelectedFile(null)
      setTitle('')
    } else {
      setFileError(null)
      setSelectedFile(file)
      // In full, even over the title limit: the user sees it in the field and is
      // asked to shorten it on submit, rather than having it cut for them.
      setTitle(file.name.replace(/\.[^/.]+$/, ''))
    }
  }, [resetError])

  const clearFile = useCallback(() => {
    setSelectedFile(null)
    setFileError(null)
    resetError()
    setTitle('')
    setTitleSubmitBlocked(false)
  }, [resetError])

  const chosenProjectId = pickedProjectId !== undefined ? pickedProjectId : (intentProjectId ?? startingProjectId)
  // Only a successfully loaded tree can show the project is gone: a failed first
  // fetch leaves the tree empty. Otherwise the choice stands, and the server
  // files the transcript Unfiled if its project has disappeared.
  const projectsKnown = !projectsLoading && !projectError
  const projectId =
    chosenProjectId && projectsKnown && !isProjectAvailable(tree, chosenProjectId) ? null : chosenProjectId

  /**
   * Shared by both submit paths (upload and start recording). Returns true when the
   * title is over the limit: the submit stops and focus goes to the title field.
   */
  const blockOverLongTitle = useCallback(() => {
    if (!transcriptTitleTooLong(title)) return false
    setTitleSubmitBlocked(true)
    document.getElementById(captureTitleInputId)?.focus()
    return true
  }, [title])

  const handleSubmit = useCallback(async () => {
    if (!selectedFile || !keyTermsReady || isUploading) return
    if (blockOverLongTitle()) return

    // A cleared title is sent empty so the upload's filename fallback, which fits
    // the name under the limit, names the transcript instead.
    const result = await upload(selectedFile, title.trim(), keyTerms, projectId, transcriptionOptions)
    if (!result || result.isCurrent?.() === false) return
    // The transcript exists, made with these options: offer them next time.
    saveTranscriptionPreferences(transcriptionOptions)

    closeCaptureModal()
    showCaptureWarning(result.warning)

    if (result.outcome !== 'started') {
      const params = new URLSearchParams({
        capture: result.outcome,
        transcriptId: result.transcriptId
      })
      if (result.message) {
        params.set('captureMessage', result.message)
      }
      guardedNav.push(`/transcripts?${params.toString()}`)
    }
  }, [selectedFile, title, keyTerms, keyTermsReady, projectId, transcriptionOptions, isUploading, upload, closeCaptureModal, guardedNav, blockOverLongTitle])

  // Clears itself once the title fits again.
  const titleError = titleSubmitBlocked && transcriptTitleTooLong(title) ? TRANSCRIPT_TITLE_TOO_LONG : null

  const canSubmit = Boolean(selectedFile && keyTermsReady && !isUploading && !fileError && online !== false)
  const displayError = fileError ?? error ?? null
  const maxFileSizeLabel = formatFileSize(MAX_FILE_SIZE_BYTES)

  let buttonText: string
  switch (progress) {
    case 'creating': buttonText = 'Creating transcript...'; break
    case 'uploading': buttonText = 'Uploading file...'; break
    case 'starting': buttonText = 'Starting transcription...'; break
    case 'done':     buttonText = 'Done!'; break
    default:         buttonText = hasRetry ? 'Retry upload' : 'Begin Transcription'
  }

  return {
    selectedFile,
    fileError,
    handleFileSelect,
    clearFile,
    projectId,
    setProjectId: setPickedProjectId,
    title,
    setTitle,
    titleError,
    blockOverLongTitle,
    keyTerms,
    keyTermsReady,
    keyTermInput,
    setKeyTermInput,
    keyTermsError,
    handleKeyTermKeyDown,
    handleAddTermClick,
    removeTerm,
    transcriptionOptions,
    setTranscriptionOptions: setUploadOptions,
    recordingOptions,
    setRecordingOptions,
    isUploading,
    fieldsLocked, hasSubmission, hasRetry, online, phaseMessage, canCancel, cancel,
    uploadBytes,
    handleSubmit,
    canSubmit,
    displayError,
    maxFileSizeLabel,
    buttonText,
  }
}
