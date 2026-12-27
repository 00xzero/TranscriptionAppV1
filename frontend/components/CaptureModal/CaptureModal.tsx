"use client"

import { CAPTURE_OFFLINE_MESSAGE } from '@/lib/capture/connection'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useGuardedNavigate } from '@/lib/recording/guardedNavigation'
import { holdLeave } from '@/lib/editor/leaveGuard'
import { Dialog, DialogCloseButton, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useDialogFocusRestore } from '@/components/ui/use-dialog-focus-restore'
import { useModal } from '@/lib/ModalContext'
import { selectCodec } from '@/lib/recording/codecs'
import { isRecordingPageStopped } from '@/lib/recording/sessionIdentity'
import {
  useRecordingActions,
  useRecordingActive,
  useRecordingRecoveryPending,
} from '@/lib/recording/RecordingSessionContext'
import {
  isRemoteRecordingBlocking,
  useRemotePresenceStatus,
} from '@/lib/recording/RemotePresenceContext'
import { useMicTest } from '@/lib/recording/useMicTest'
import { MAX_FILE_SIZE_BYTES } from '@/infra/supabase/storage-files'
import { useAuth } from '@/lib/auth/AuthProvider'
import { isPrewarmAbortError } from '@/lib/recording/safariPrewarm'
import { saveRecordingPreferences } from '@/lib/capture/transcriptionPreferences'
import { usePreferences } from '@/lib/settings/usePreferences'
import { defaultTranscriptionOptions } from '@/core/transcription/default-options'
import { canRecordWith } from '@/core/transcription/engines/capabilities'
import { useCaptureForm } from './useCaptureForm'
import UploadAudioPanel from './UploadAudioPanel'
import RecordAudioPanel from './RecordAudioPanel'
import CaptureFooter from './CaptureFooter'

type CaptureTab = 'upload' | 'record'

const CODEC_UNSUPPORTED_TOOLTIP = "Audio recording isn't supported in this browser."
const RECORDING_ACTIVE_TOOLTIP =
  'A recording is already in progress or waiting to upload. Return to it before starting another.'
const REMOTE_RECORDING_TOOLTIP =
  'A recording is already in progress in another tab. Return to that tab to continue.'

function getRecordDisabledTooltip(input: {
  codecSupported: boolean | null
  recordingActive: boolean
  remoteRecordingActive: boolean
  recordingIdentityReady: boolean
  signedIn: boolean
  requesting: boolean
  startingRecording: boolean
  preparingMicrophone: boolean
}): string | undefined {
  if (input.codecSupported === false) return CODEC_UNSUPPORTED_TOOLTIP
  if (input.recordingActive) return RECORDING_ACTIVE_TOOLTIP
  if (input.remoteRecordingActive) return REMOTE_RECORDING_TOOLTIP
  if (!input.recordingIdentityReady) return 'Checking account…'
  if (!input.signedIn) return 'Sign in to record.'
  if (input.requesting) return 'Requesting microphone…'
  if (input.preparingMicrophone) return 'Preparing microphone…'
  if (input.startingRecording) return 'Starting…'
  return undefined
}

export default function CaptureModal() {
  const guardedNav = useGuardedNavigate()
  const { isCaptureModalOpen, captureModalIntent, closeCaptureModal } = useModal()
  const recordingActions = useRecordingActions()
  const recordingActive = useRecordingActive()
  const recoveryPending = useRecordingRecoveryPending()
  const remoteStatus = useRemotePresenceStatus()
  const remoteRecordingActive = isRemoteRecordingBlocking(remoteStatus)
  const anyRecordingActive = recordingActive || remoteRecordingActive
  const authIdentity = useAuth()
  const canScopeRecordingToUser = authIdentity.ready && Boolean(authIdentity.userId)
  const { preferences, ready: preferencesReady } = usePreferences()
  const micTest = useMicTest()
  const { captureFocus, restoreFocus } = useDialogFocusRestore()
  const wasOpenRef = useRef(false)
  const restoreOnExternalCloseRef = useRef(true)
  const bodyScrollRef = useRef<HTMLDivElement>(null)
  const recordingStartAbortRef = useRef<AbortController | null>(null)
  const [activeTab, setActiveTab] = useState<CaptureTab>('upload')
  const [codecSupported, setCodecSupported] = useState<boolean | null>(null)
  const [recordSubmitError, setRecordSubmitError] = useState<string | null>(null)
  const [startingRecording, setStartingRecording] = useState(false)
  const [preparingMicrophone, setPreparingMicrophone] = useState(false)

  useEffect(() => {
    setCodecSupported(selectCodec() != null)
  }, [])

  useEffect(() => {
    if (bodyScrollRef.current) {
      bodyScrollRef.current.scrollTop = 0
    }
  }, [activeTab])

  useLayoutEffect(() => {
    if (isCaptureModalOpen && !wasOpenRef.current) {
      restoreOnExternalCloseRef.current = true
      if (captureModalIntent?.initialTab) {
        setActiveTab(captureModalIntent.initialTab)
      }
      captureFocus()
    }
  }, [captureModalIntent, isCaptureModalOpen, captureFocus])

  useEffect(() => {
    if (!isCaptureModalOpen && wasOpenRef.current && restoreOnExternalCloseRef.current) {
      restoreFocus()
    }

    wasOpenRef.current = isCaptureModalOpen
  }, [isCaptureModalOpen, restoreFocus])

  // Release the mic stream when the modal closes without starting a recording.
  useEffect(() => {
    if (!isCaptureModalOpen) {
      recordingStartAbortRef.current?.abort()
      recordingStartAbortRef.current = null
      micTest.release()
      setRecordSubmitError(null)
      setStartingRecording(false)
      setPreparingMicrophone(false)
    }
    // micTest.release identity is stable enough — release() reads refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCaptureModalOpen])

  const handleClose = () => {
    restoreOnExternalCloseRef.current = false
    closeCaptureModal()
    restoreFocus()
  }

  const {
    selectedFile,
    handleFileSelect,
    clearFile,
    projectId,
    setProjectId,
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
    setTranscriptionOptions,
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
  } = useCaptureForm({
    isCaptureModalOpen,
    closeCaptureModal: handleClose,
    intentProjectId: captureModalIntent?.projectId ?? null,
    savedKeyTerms: preferencesReady ? preferences.keyTerms : null,
    defaultOptions: preferences.rememberLastOptions ? null : defaultTranscriptionOptions(preferences),
    defaultProjectId: preferences.defaultProjectId,
  })

  const isRecordTab = activeTab === 'record' && !isUploading

  const handleStartRecording = async () => {
    setRecordSubmitError(null)
    if (blockOverLongTitle()) return
    if (codecSupported === false) {
      setRecordSubmitError(CODEC_UNSUPPORTED_TOOLTIP)
      return
    }
    if (recordingActive || recoveryPending) {
      setRecordSubmitError(RECORDING_ACTIVE_TOOLTIP)
      return
    }
    if (remoteRecordingActive) {
      setRecordSubmitError(REMOTE_RECORDING_TOOLTIP)
      return
    }
    if (!authIdentity.ready) {
      setRecordSubmitError('Checking account. Try again in a moment.')
      return
    }
    if (!authIdentity.userId) {
      setRecordSubmitError('Sign in before starting a recording.')
      return
    }
    // An editor with changes not saved yet saves them before anything
    // starts: if the user stays in it instead, nothing is recording.
    if (holdLeave(() => { void handleStartRecording() })) return
    setStartingRecording(true)
    const abortController = new AbortController()
    recordingStartAbortRef.current?.abort()
    recordingStartAbortRef.current = abortController

    try {
      let stream = micTest.stream
      let deviceId = micTest.selectedDeviceId

      if (!stream) {
        const requestResult = await micTest.request()
        if (!requestResult.ok) {
          setRecordSubmitError(requestResult.error.message)
          return
        }
        const acquired = requestResult.acquired
        stream = acquired.stream
        deviceId = acquired.deviceId
      }

      if (micTest.getPrewarmRemainingMs() > 0) {
        setPreparingMicrophone(true)
        try {
          await micTest.waitForPrewarm(abortController.signal)
        } catch (err) {
          micTest.release()
          if (!isPrewarmAbortError(err)) {
            setRecordSubmitError('Could not prepare the microphone. Try again.')
          }
          return
        } finally {
          setPreparingMicrophone(false)
        }
      }

      const codec = selectCodec()
      if (!codec) {
        setRecordSubmitError(CODEC_UNSUPPORTED_TOOLTIP)
        return
      }

      // Attach BEFORE transferring ownership: if MediaRecorder construction
      // or start throws, micTest still owns the stream and its normal
      // release() (on modal close) will stop the tracks. Transferring up
      // front would leave the stream live with no controller after a failure.
      try {
        await recordingActions.attachAndStart({
          stream,
          codec,
          title: title.trim() ? title.trim() : null,
          keyTerms,
          transcriptionOptions: recordingOptions,
          projectId,
          deviceId: deviceId ?? null,
          maxBytes: MAX_FILE_SIZE_BYTES,
        })
      } catch (err) {
        // attachAndStart only owns the stream after it succeeds. Any failure
        // here leaves micTest as the owner, so release immediately to avoid a
        // live microphone while the modal remains open.
        micTest.release()
        setRecordSubmitError(
          (err as Error)?.message ?? 'Failed to start recording. Try again.'
        )
        return
      }

      // Attach succeeded — the controller now owns the stream. Flip the
      // ownership flag so closing the modal doesn't stop the live tracks.
      micTest.transferStream()
      if (isRecordingPageStopped()) return
      try {
        guardedNav.push('/recording/new')
      } catch (err) {
        recordingActions.discard()
        micTest.release()
        setRecordSubmitError(
          (err as Error)?.message ?? 'Failed to open the recording page. Try again.'
        )
        return
      }
      // Recording has begun with these options: offer them next time.
      saveRecordingPreferences(recordingOptions, transcriptionOptions)
      handleClose()
    } finally {
      if (recordingStartAbortRef.current === abortController) {
        recordingStartAbortRef.current = null
      }
      setPreparingMicrophone(false)
      setStartingRecording(false)
    }
  }

  const recordCanSubmit =
    codecSupported === true &&
    !isUploading &&
    !startingRecording &&
    !preparingMicrophone &&
    !micTest.requesting &&
    !anyRecordingActive &&
    !recoveryPending &&
    canScopeRecordingToUser
  const recordDisabledTooltip = getRecordDisabledTooltip({
    codecSupported,
    recordingActive,
    remoteRecordingActive,
    recordingIdentityReady: authIdentity.ready,
    signedIn: Boolean(authIdentity.userId),
    requesting: micTest.requesting,
    startingRecording,
    preparingMicrophone,
  })

  const footerButtonText = isRecordTab
    ? preparingMicrophone
      ? 'Preparing microphone…'
      : startingRecording
        ? 'Starting…'
        : 'Start Recording'
    : buttonText
  const footerCanSubmit = isRecordTab ? recordCanSubmit : canSubmit
  const footerDisabledTooltip = isRecordTab
    ? recordDisabledTooltip
    : selectedFile && !keyTermsReady
      ? authIdentity.ready ? 'Sign in to upload.' : 'Checking account…'
      : undefined
  const footerOnSubmit = isRecordTab ? handleStartRecording : handleSubmit
  const actionInProgress = isUploading || startingRecording || preparingMicrophone

  return (
    <Dialog
      open={isCaptureModalOpen}
      onOpenChange={(open) => {
        if (!open && !actionInProgress) {
          handleClose()
        }
      }}
    >
      <DialogContent
        className="top-[7vh] flex max-h-[86vh] w-[500px] flex-col overflow-hidden p-0 text-ink dark:text-paper"
        aria-describedby={undefined}
        focusSelfOnOpen
        onEscapeKeyDown={(event) => {
          if (actionInProgress || hasSubmission) {
            event.preventDefault()
          }
        }}
        onPointerDownOutside={(event) => {
          if (actionInProgress || hasSubmission) {
            event.preventDefault()
          }
        }}
      >
        <div className="flex items-center justify-between border-b border-(--border) px-6 py-4">
          <div className="flex items-center gap-2">
            <span className="text-ember-red">
              <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
              </svg>
            </span>
            <DialogTitle className="font-sans text-sm font-medium not-italic">Capture</DialogTitle>
          </div>
          {/* Closes through onOpenChange above, which waits while an action is in progress. */}
          <DialogCloseButton className="-mr-2" disabled={actionInProgress} />
        </div>

        <Tabs
          value={activeTab}
          onValueChange={(value) => setActiveTab(value as CaptureTab)}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="relative pt-3">
            <TabsList className="gap-0">
              <TabsTrigger
                value="upload"
                disabled={actionInProgress}
                className="flex-1 justify-center data-[state=active]:border-transparent dark:data-[state=active]:border-transparent"
              >
                Upload Audio
              </TabsTrigger>
              <TabsTrigger
                value="record"
                disabled={actionInProgress || hasSubmission}
                className="flex-1 justify-center data-[state=active]:border-transparent dark:data-[state=active]:border-transparent"
              >
                Record Audio
              </TabsTrigger>
            </TabsList>
            <span
              aria-hidden="true"
              className={`pointer-events-none absolute bottom-0 left-0 h-0.5 w-1/2 bg-ink transition-transform duration-200 ease-out motion-reduce:transition-none dark:bg-paper ${activeTab === 'record' ? 'translate-x-full' : 'translate-x-0'}`}
            />
          </div>

          <div ref={bodyScrollRef} className="scrollbar-thin min-h-0 flex-1 overflow-y-auto p-6">
            {captureModalIntent?.message && (
              <div
                role="status"
                aria-live="polite"
                className="mb-4 rounded-sm border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800"
              >
                {captureModalIntent.message}
              </div>
            )}
            {recordSubmitError && activeTab === 'record' && (
              <div
                role="alert"
                className="mb-4 rounded-sm border border-ember-red/40 bg-ember-red/10 px-3 py-2 text-sm text-ink dark:text-paper"
              >
                {recordSubmitError}
              </div>
            )}
            {!recordSubmitError && anyRecordingActive && activeTab === 'record' && (
              <div
                role="status"
                aria-live="polite"
                className="mb-4 rounded-sm border border-amber-300/60 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-400/30 dark:bg-amber-500/10 dark:text-amber-200"
              >
                {recordingActive ? RECORDING_ACTIVE_TOOLTIP : REMOTE_RECORDING_TOOLTIP}
              </div>
            )}
            <TabsContent value="upload">
              {online === false && displayError !== CAPTURE_OFFLINE_MESSAGE && <p role="status" className="mb-3 text-xs text-muted">{CAPTURE_OFFLINE_MESSAGE}</p>}
              {phaseMessage && <p role="status" className="mb-3 text-xs text-muted">{phaseMessage}</p>}
              <UploadAudioPanel
                selectedFile={selectedFile}
                handleFileSelect={handleFileSelect}
                clearFile={clearFile}
                projectId={projectId}
                onProjectChange={setProjectId}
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
                onTranscriptionOptionsChange={setTranscriptionOptions}
                isUploading={isUploading}
                fieldsDisabled={actionInProgress || fieldsLocked}
                displayError={displayError}
                maxFileSizeLabel={maxFileSizeLabel}
              />
            </TabsContent>
            <TabsContent value="record">
              <RecordAudioPanel
                projectId={projectId}
                onProjectChange={setProjectId}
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
                transcriptionOptions={recordingOptions}
                onTranscriptionOptionsChange={setRecordingOptions}
                engineReplaced={!canRecordWith(transcriptionOptions)}
                isUploading={isUploading}
                fieldsDisabled={actionInProgress}
                micTest={micTest}
                codecSupported={codecSupported}
                recordingActive={anyRecordingActive}
              />
            </TabsContent>
          </div>
        </Tabs>

        <CaptureFooter
          isUploading={isUploading}
          isActionInProgress={actionInProgress}
          isRecordMode={isRecordTab}
          onCancelUpload={isUploading ? cancel : undefined}
          canCancelUpload={canCancel}
          hasRetry={hasRetry}
          canSubmit={footerCanSubmit}
          onClose={handleClose}
          onSubmit={footerOnSubmit}
          buttonText={footerButtonText}
          disabledTooltip={footerDisabledTooltip}
          uploadBytes={uploadBytes}
        />
      </DialogContent>
    </Dialog>
  )
}
