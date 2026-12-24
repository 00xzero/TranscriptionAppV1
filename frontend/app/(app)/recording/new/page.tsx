"use client"

import { CAPTURE_OFFLINE_MESSAGE } from '@/lib/capture/connection'
import { useOnlineStatus } from '@/lib/capture/useOnlineStatus'

import { captureWarning } from '@/lib/recording/captureWarning'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  useRecordingActions,
  useRecordingSession,
  useRecoveryChecked,
} from '@/lib/recording/RecordingSessionContext'
import {
  isRemoteRecordingBlocking,
  useRemotePresenceStatus,
} from '@/lib/recording/RemotePresenceContext'
import { cancelRecordingUpload, exportFinalizedRecording, getSnapshot, type SessionSnapshot } from '@/lib/recording/session'
import { isRecordingPageStopped } from '@/lib/recording/sessionIdentity'
import { shouldRedirectMissingRecordingSession } from '@/lib/recording/recordingRoute'
import { AUTO_STOP_MESSAGES, DURATION_WARNING_MESSAGE } from '@/lib/recording/durationBudget'
import { RECORDING_DEV_CONTROLS_ENABLED } from '@/lib/recording/devMode'
import { MAX_FILE_SIZE_BYTES } from '@/infra/supabase/storage-files'
import RecordingControls from '@/components/RecordingSession/RecordingControls'
import RecordingDevControls from '@/components/RecordingSession/RecordingDevControls'
import RecordingKeyTerms from '@/components/RecordingSession/RecordingKeyTerms'
import RecordingStateLabel from '@/components/RecordingSession/RecordingStateLabel'
import RecordingTitle from '@/components/RecordingSession/RecordingTitle'
import RecordingTimer from '@/components/RecordingSession/RecordingTimer'
import RecordingWaveform from '@/components/RecordingSession/RecordingWaveform'
import SizeBudgetBanner from '@/components/RecordingSession/SizeBudgetBanner'
import { DiscardRecordingDialog } from '@/components/DiscardRecordingDialog'
import { Button } from '@/components/ui/button'
import RecordingUploadStatus from '@/components/RecordingSession/RecordingUploadStatus'
import { canCancelRecordingUpload } from '@/lib/recording/uploadProgress'

const COMPLETION_REDIRECT_DELAY_MS = 600
const COMPLETION_REDIRECT_RETRY_MS = 1_500
const COMPLETION_HARD_FALLBACK_MS = 3_000

function getCompletionRedirectTarget(
  snapshot: Pick<SessionSnapshot, 'state' | 'submissionResult'>
): string | null {
  if (snapshot.state === 'submitted') {
    const result = snapshot.submissionResult
    return result && result.outcome !== 'started'
      ? `/transcripts?capture=${result.outcome}&transcriptId=${result.transcriptId}`
      : '/transcripts'
  }

  if (snapshot.state === 'discarded') {
    return '/transcripts'
  }

  return null
}

interface RecordingStatusLayoutProps {
  title: string
  labelClassName?: string
  children: ReactNode
}

function RecordingStatusLayout({
  title,
  labelClassName = 'mt-2 text-sm text-ember-red',
  children,
}: RecordingStatusLayoutProps) {
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6 px-8 pt-24">
      <header>
        <h1 className="font-serif text-3xl text-ink dark:text-paper">
          {title}
        </h1>
        <RecordingStateLabel className={labelClassName} />
      </header>
      {children}
    </div>
  )
}

export default function RecordingNewPage() {
  const online = useOnlineStatus()
  const router = useRouter()
  const routerRef = useRef(router)
  // Set when the user intentionally leaves via "Return to library". The reset
  // below flips state to idle, which would otherwise trip the missing-session
  // redirect and bounce them into the "recording session not found" capture flow.
  const intentionalReturnRef = useRef(false)
  const hadRecordingRef = useRef(false)
  const snapshot = useRecordingSession()
  const remote = useRemotePresenceStatus()
  const recoveryChecked = useRecoveryChecked()
  const actions = useRecordingActions()
  const [retryingUpload, setRetryingUpload] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [returnConfirmOpen, setReturnConfirmOpen] = useState(false)
  const [downloadError, setDownloadError] = useState<string | null>(null)
  const completionRedirectTarget = getCompletionRedirectTarget({
    state: snapshot.state,
    submissionResult: snapshot.submissionResult,
  })

  useEffect(() => {
    routerRef.current = router
  }, [router])

  // Phase 4: a direct visit here from a non-owner tab (local idle, but another
  // same-browser tab is recording) shows a passive remote state instead of the
  // "no active recording" redirect.
  const isRemoteOnly =
    snapshot.state === 'idle' && isRemoteRecordingBlocking(remote)

  // Phase 3: the unload guard is installed app-level in RecordingSessionProvider so
  // it survives navigation away from this route. In-app navigation (incl. browser
  // back) is always allowed while recording, so there is no route-bound popstate
  // guard here anymore.

  useEffect(() => {
    if (!completionRedirectTarget) return

    const navigate = () => {
      if (isRecordingPageStopped()) return
      routerRef.current.replace(completionRedirectTarget)
    }
    const primaryId = window.setTimeout(navigate, COMPLETION_REDIRECT_DELAY_MS)
    const retryId = window.setTimeout(navigate, COMPLETION_REDIRECT_RETRY_MS)
    const fallbackId = window.setTimeout(() => {
      if (isRecordingPageStopped()) return
      try {
        window.location.replace(completionRedirectTarget)
      } catch {
        window.location.href = completionRedirectTarget
      }
    }, COMPLETION_HARD_FALLBACK_MS)

    return () => {
      window.clearTimeout(primaryId)
      window.clearTimeout(retryId)
      window.clearTimeout(fallbackId)
    }
  }, [completionRedirectTarget])

  // Idle here means there's no active session to expand, once this device has
  // been checked for one to recover. Recovery is handled by the global modal
  // (RecordingSessionProvider), not this route; leaving before that check ended
  // opened the capture window on top of it. A recording this page did have was
  // discarded, not missing.
  useEffect(() => {
    if (snapshot.state !== 'idle') hadRecordingRef.current = true
    if (intentionalReturnRef.current || isRecordingPageStopped()) return
    if (
      shouldRedirectMissingRecordingSession({
        state: snapshot.state,
        remoteKind: remote.kind,
        recoveryChecked,
        devControlsEnabled: RECORDING_DEV_CONTROLS_ENABLED,
      })
    ) {
      router.replace(hadRecordingRef.current ? '/transcripts' : '/transcripts?capture=recording_session_not_found')
    }
  }, [router, snapshot.state, remote.kind, recoveryChecked])

  const title =
    snapshot.title ?? snapshot.generatedTitle ?? 'Untitled recording'

  const autoStopMessage = snapshot.autoStopReason && AUTO_STOP_MESSAGES[snapshot.autoStopReason]
  const stopBanner = autoStopMessage || snapshot.salvageMessage ? (
    <div
      role="status"
      aria-live="polite"
      className="rounded-md border border-ink/15 bg-warm-highlight px-4 py-2 text-sm text-ink dark:border-night-border dark:bg-night-surface/60 dark:text-paper"
    >
      {autoStopMessage}
      {autoStopMessage && snapshot.salvageMessage && ' '}
      {snapshot.salvageMessage}
    </div>
  ) : null

  // Passive, persistent durability warning. Recording and roaming stay allowed; this
  // only tells the user a crash/close could lose the recording. Never says "armed".
  const durabilityBanner = !snapshot.durable ? (
    <div
      role="status"
      aria-live="polite"
      data-testid="durability-warning"
      className="rounded-md border border-ink/15 bg-warm-highlight px-4 py-2 text-sm text-ink dark:border-night-border dark:bg-night-surface/60 dark:text-paper"
    >
      If this tab refreshes, closes, or crashes, this recording may be lost.
    </div>
  ) : null

  // Passive capture-health warning when audio stops flowing while still recording.
  const healthWarning = captureWarning(snapshot)
  const captureHealthBanner = healthWarning ? (
    <div
      role="status"
      aria-live="polite"
      data-testid="capture-health-warning"
      className="rounded-md border border-ember-red/40 bg-ember-red/10 px-4 py-2 text-sm text-ink dark:text-paper"
    >
      {healthWarning}
    </div>
  ) : null

  const handleRetryUpload = async () => {
    setDownloadError(null)
    setRetryingUpload(true)
    try {
      await actions.retryFinalizedUpload()
    } finally {
      setRetryingUpload(false)
    }
  }

  const returnToLibrary = () => {
    if (isRecordingPageStopped() || getSnapshot().uploadPhase !== null) return
    intentionalReturnRef.current = true
    actions.resetRecordingSession()
    if (!isRecordingPageStopped()) router.push('/transcripts')
  }

  const handleDownload = async () => {
    setDownloadError(null)
    // Rebuilding the file from this device can take seconds; leaving meanwhile
    // would discard the recording being downloaded.
    setDownloading(true)
    try {
      await exportFinalizedRecording()
    } catch (error) {
      setDownloadError((error as Error)?.message ?? 'Could not download the recording.')
    } finally {
      setDownloading(false)
    }
  }

  const handleReturnToLibrary = () => {
    if (snapshot.canRetryUpload) {
      setReturnConfirmOpen(true)
      return
    }

    returnToLibrary()
  }

  const returnConfirmDialog = (
    <DiscardRecordingDialog
      open={returnConfirmOpen}
      onOpenChange={setReturnConfirmOpen}
      onConfirm={returnToLibrary}
    />
  )

  if (isRemoteOnly) {
    const remoteTitle =
      remote.kind === 'active' && remote.title ? remote.title : null
    return (
      <div
        className="mx-auto flex max-w-2xl flex-col gap-6 px-8 pt-24"
        data-testid="recording-remote-active"
      >
        <header>
          <h1 className="font-serif text-3xl text-ink dark:text-paper">
            {remoteTitle ?? 'Recording in another tab'}
          </h1>
          <p className="mt-2 text-sm text-muted dark:text-paper/60">
            A recording is in progress in another browser tab.
          </p>
        </header>
        <p className="text-sm text-ink/70 dark:text-paper/70">
          Return to the original tab to pause, stop, or save it. You can&apos;t
          control or start a recording from here while one is active.
        </p>
        <button
          type="button"
          onClick={() => router.push('/transcripts')}
          className="self-start rounded-sm bg-ink px-4 py-2 text-sm font-medium text-paper transition-all hover:shadow-md active:scale-95 dark:bg-paper dark:text-ink"
        >
          Return to library
        </button>
      </div>
    )
  }

  if (snapshot.state === 'idle') {
    return (
      <div className="mx-auto flex max-w-4xl flex-col gap-8 px-8 pt-24 pb-12">
        <header>
          <h1 className="font-serif text-3xl text-ink dark:text-paper">
            Recording session
          </h1>
          <p className="mt-2 text-sm text-muted dark:text-paper/60">
            {recoveryChecked ? 'No active recording.' : 'Checking for a saved recording…'}
          </p>
        </header>

        {RECORDING_DEV_CONTROLS_ENABLED && <RecordingDevControls />}
      </div>
    )
  }

  if (snapshot.state === 'error') {
    return (
      <>
        <RecordingStatusLayout title={title}>
          {stopBanner}
          <div className="rounded-md border border-ember-red/40 bg-ember-red/10 p-4 text-sm text-ink dark:text-paper">
            {snapshot.errorMessage ?? 'Something went wrong with the recording.'}
          </div>
          {!online && snapshot.canRetryUpload && snapshot.errorMessage !== CAPTURE_OFFLINE_MESSAGE && <p role="status" className="text-sm text-muted">You’re offline. Reconnect to retry the upload.</p>}
          {downloadError && <p role="alert" className="text-sm text-ember-red">{downloadError}</p>}
          <div className="flex flex-wrap gap-3">
            {snapshot.canRetryUpload && (
              <Button
                type="button"
                variant="destructive"
                onClick={handleRetryUpload}
                disabled={retryingUpload || downloading || !online}
                className="hover:shadow-md disabled:opacity-60"
              >
                {retryingUpload ? 'Retrying…' : 'Retry upload'}
              </Button>
            )}
            {snapshot.canRetryUpload && (
              <Button type="button" variant="ghost" onClick={handleDownload} disabled={retryingUpload || downloading}>
                {downloading ? 'Preparing…' : 'Download recording'}
              </Button>
            )}
            <button
              type="button"
              onClick={handleReturnToLibrary}
              disabled={downloading}
              className="rounded-sm bg-ink px-4 py-2 text-sm font-medium text-paper transition-all hover:shadow-md active:scale-95 disabled:pointer-events-none disabled:opacity-60 dark:bg-paper dark:text-ink"
            >
              Return to library
            </button>
          </div>
        </RecordingStatusLayout>
        {returnConfirmDialog}
      </>
    )
  }

  if (snapshot.state === 'recoverable') {
    // The blocking recovery modal (RecordingSessionProvider) owns the actions;
    // this route just shows a neutral status beneath it.
    return (
      <RecordingStatusLayout
        title={title}
        labelClassName="mt-2 text-sm text-muted dark:text-paper/60"
      >
        <p className="text-sm text-muted dark:text-paper/60">
          Recovering a previous recording…
        </p>
      </RecordingStatusLayout>
    )
  }

  if (snapshot.state === 'interrupted') {
    return (
      <>
        <RecordingStatusLayout title={title}>
          {stopBanner}
          <p className="text-sm text-ink/70 dark:text-paper/70">
            Your recording was interrupted and couldn&apos;t be recovered.
          </p>
          <button
            type="button"
            onClick={handleReturnToLibrary}
            className="self-start rounded-sm bg-ink px-4 py-2 text-sm font-medium text-paper transition-all hover:shadow-md active:scale-95 dark:bg-paper dark:text-ink"
          >
            Return to library
          </button>
        </RecordingStatusLayout>
        {returnConfirmDialog}
      </>
    )
  }

  if (snapshot.state === 'submitted' || snapshot.state === 'discarded') {
    const target = completionRedirectTarget ?? '/transcripts'
    return (
      <RecordingStatusLayout
        title={title}
        labelClassName="mt-2 text-sm text-muted dark:text-paper/60"
      >
        {stopBanner}
        <p className="text-sm text-muted dark:text-paper/60">
          Returning to library…
        </p>
        <a
          href={target}
          className="self-start rounded-sm bg-ink px-4 py-2 text-sm font-medium text-paper transition-all hover:shadow-md active:scale-95 dark:bg-paper dark:text-ink"
        >
          Return to library
        </a>
      </RecordingStatusLayout>
    )
  }

  // recording / paused / finalizing / uploading
  const isInFlight =
    snapshot.state === 'finalizing' || snapshot.state === 'uploading'
  const uploadBytes = snapshot.state === 'uploading' ? snapshot.uploadBytes : null

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-8 px-8 pt-24 pb-12">
      <header className="flex items-baseline justify-between gap-4">
        <div>
          <RecordingTitle />
          <RecordingStateLabel className="mt-2 text-sm text-ember-red" />
        </div>
        <RecordingTimer className="font-mono text-3xl tabular-nums text-ink dark:text-paper" />
      </header>

      <RecordingWaveform />

      <SizeBudgetBanner snapshot={snapshot} maxBytes={MAX_FILE_SIZE_BYTES} />

      {!isInFlight && snapshot.durationWarning && (
        <div
          role="status"
          className="rounded-md border border-ink/15 bg-warm-highlight px-4 py-2 text-sm text-ink dark:border-night-border dark:bg-night-surface/60 dark:text-paper"
        >
          {DURATION_WARNING_MESSAGE}
        </div>
      )}

      {durabilityBanner}

      {captureHealthBanner}

      {stopBanner}

      {!isInFlight && <RecordingKeyTerms />}

      {isInFlight ? (
        <div className="flex flex-col items-start gap-3">
          <RecordingUploadStatus
            phase={snapshot.uploadPhase}
            bytes={uploadBytes}
            fallback={snapshot.state === 'finalizing' ? 'Saving recording…' : 'Uploading…'}
          />
          {snapshot.state === 'uploading' && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => cancelRecordingUpload()}
              disabled={!canCancelRecordingUpload(snapshot.uploadPhase)}
            >
              Cancel upload
            </Button>
          )}
        </div>
      ) : (
        <RecordingControls />
      )}
    </div>
  )
}
