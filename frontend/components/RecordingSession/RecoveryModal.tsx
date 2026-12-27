"use client"

import { useEffect, useId, useRef, useState } from 'react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { DiscardRecordingDialog } from '@/components/DiscardRecordingDialog'
import RecordingUploadStatus from '@/components/RecordingSession/RecordingUploadStatus'
import { CharacterCount } from '@/components/ui/character-count'
import { TEXT_LIMITS } from '@/contracts/limits'
import { TRANSCRIPT_TITLE_TOO_LONG, transcriptTitleTooLong } from '@/core/transcripts/title'
import { PROJECT_MISSING_WARNING_MESSAGE } from '@/lib/capture/warnings'
import { captureOutcomeNextStep } from '@/lib/capture/outcomeMessages'
import { isValidRecordingIntent, isKnownRecordingCodec } from '@/lib/recording/recordingIntent'
import { canCancelRecordingUpload } from '@/lib/recording/uploadProgress'
import {
  discardRecovered,
  cancelRecordingUpload,
  exportRecovered,
  saveRecovered,
  type RecoverableInfo,
  type SessionSnapshot,
} from '@/lib/recording/session'

function formatApproxSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `~${(bytes / (1024 * 1024)).toFixed(1)} MB`
  }
  return `~${Math.max(1, Math.round(bytes / 1024))} KB`
}

/**
 * Blocking, global recovery modal. Surfaced by RecordingSessionProvider whenever
 * a recoverable orphan is found. Built on the shared Radix dialog so focus,
 * escape, and dismissal behave like ExportModal/FindReplaceModal — but made
 * non-dismissable: the recovery must be resolved via Save or Discard.
 */
export default function RecoveryModal({
  info,
  previousSave,
  uploadPhase = null,
  uploadBytes = null,
}: {
  info: RecoverableInfo
  previousSave?: SessionSnapshot['submissionResult']
  uploadPhase?: SessionSnapshot['uploadPhase']
  uploadBytes?: SessionSnapshot['uploadBytes']
}) {
  const [title, setTitle] = useState(info.title ?? info.generatedTitle ?? '')
  const titleCountId = useId()
  const titleInputRef = useRef<HTMLInputElement>(null)
  const discardButtonRef = useRef<HTMLButtonElement>(null)
  const [titleSaveBlocked, setTitleSaveBlocked] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [online, setOnline] = useState(true)
  const [discardOpen, setDiscardOpen] = useState(false)

  // Reset editable fields when a different orphan is surfaced (multi-orphan chain).
  useEffect(() => {
    setTitle(info.title ?? info.generatedTitle ?? '')
    setError(null)
    setTitleSaveBlocked(false)
    setSaving(false)
  }, [info.sessionId, info.title, info.generatedTitle])

  useEffect(() => {
    const update = () => setOnline(navigator.onLine !== false)
    update()
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])

  const total = info.remainingCount + 1

  const titleTooLong = transcriptTitleTooLong(title)
  const exportOnly = info.exportOnly || !isValidRecordingIntent(info.uploadIntentId)
  const busy = saving || uploadPhase !== null

  const handleSave = async () => {
    if (titleTooLong) {
      setTitleSaveBlocked(true)
      titleInputRef.current?.focus()
      return
    }
    setSaving(true)
    setError(null)
    const savedTitle =
      title.trim() || info.title || info.generatedTitle || 'Recording'
    const result = await saveRecovered(savedTitle, info.sessionId, title.trim() !== (info.title ?? info.generatedTitle ?? '').trim())
    if (!result.ok) {
      setError(result.message ?? 'Could not save the recording.')
      setSaving(false)
      return
    }
    setSaving(false)
  }

  const handleDiscard = async () => {
    setSaving(true)
    setError(null)
    try {
      await discardRecovered(info.sessionId)
    } finally {
      setSaving(false)
    }
  }

  const handleDownload = async () => {
    setSaving(true)
    setError(null)
    try {
      await exportRecovered(info.sessionId)
    } catch (err) {
      setError((err as Error)?.message ?? 'Could not download the recording.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
    <Dialog open={true} onOpenChange={() => { /* blocking: resolve via Save/Discard */ }}>
      <DialogContent
        className="w-[480px] overflow-hidden p-0"
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => event.preventDefault()}
        onPointerDownOutside={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
        data-testid="recovery-modal"
      >
        <div className="px-6 pt-6 pb-4">
          <DialogTitle>Recovered recording</DialogTitle>
          <p className="mt-1 text-[11px] font-mono text-muted dark:text-foreground/50">
            Your audio is still on this device.
            {info.remainingCount > 0 ? ` (1 of ${total})` : ''}
          </p>
        </div>

        <div className="space-y-4 px-6 pb-5">
          {previousSave && (
            <div role="status" className="text-xs text-muted">
              Previous recording saved. {captureOutcomeNextStep(previousSave.outcome)}
              {previousSave.warning === 'project_missing' && <p>{PROJECT_MISSING_WARNING_MESSAGE}</p>}
            </div>
          )}

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-ink/70 dark:text-paper/70">
              Title
            </span>
            <input
              ref={titleInputRef}
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              disabled={busy || exportOnly}
              placeholder="Untitled recording"
              aria-describedby={titleCountId}
              aria-invalid={titleTooLong ? true : undefined}
              aria-label="Recovered recording title"
              className="w-full rounded-lg border border-border [background:color-mix(in_oklab,var(--surface)_60%,transparent)] px-3 py-2 text-sm pointer-coarse:text-base text-ink outline-none transition-colors focus:border-trust-blue focus:bg-surface disabled:opacity-50 aria-invalid:border-ember-red dark:text-paper"
            />
          </label>
          <div className="-mt-3 flex items-start justify-between gap-3">
            {titleSaveBlocked && titleTooLong ? (
              <p role="alert" className="text-xs text-ember-red">{TRANSCRIPT_TITLE_TOO_LONG}</p>
            ) : (
              <span className="text-xs text-muted">{formatApproxSize(info.bytesSoFar)}</span>
            )}
            <CharacterCount id={titleCountId} length={title.trim().length} max={TEXT_LIMITS.transcriptTitle} />
          </div>

          {info.mayBeTruncated && (
            <div
              role="status"
              className="rounded-lg border border-ink/15 bg-warm-highlight px-3 py-2 text-xs text-ink dark:border-night-border dark:bg-night-surface/60 dark:text-paper"
            >
              The end of this recording may be missing.
            </div>
          )}

          {exportOnly && (
            <p role="status" className="text-xs text-muted">
              This recording can only be downloaded or discarded.
              {!isKnownRecordingCodec(info.codecMime)
                ? ' The audio format is unknown. The download contains the original bytes.'
                : ' Its saved settings or upload reference may no longer be supported.'}
            </p>
          )}

          {!online && (
            <div
              role="status"
              className="rounded-lg border border-ink/15 bg-warm-highlight px-3 py-2 text-xs text-ink dark:border-night-border dark:bg-night-surface/60 dark:text-paper"
            >
              You&apos;re offline. Download is still available.
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-ember-red/20 bg-ember-red/5 px-3 py-2 text-xs text-ember-red dark:bg-ember-red/10"
            >
              {error}
            </div>
          )}
          {uploadPhase && <RecordingUploadStatus phase={uploadPhase} bytes={uploadBytes} />}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border [background:color-mix(in_oklab,var(--text)_5%,transparent)] px-5 py-4">
          <button
            ref={discardButtonRef}
            type="button"
            onClick={() => setDiscardOpen(true)}
            disabled={busy}
            className="rounded-lg px-3 py-2 text-sm font-medium text-muted transition-colors hover:text-ink disabled:opacity-40 dark:text-paper/50 dark:hover:text-paper"
          >
            Discard
          </button>
          <Button type="button" variant="ghost" onClick={handleDownload} disabled={busy} className="px-3">
            Download recording
          </Button>
          {!exportOnly && (
            <Button
              type="button"
              variant="destructive"
              onClick={handleSave}
              disabled={busy || !online}
              title={!online ? 'You are offline' : 'Save and transcribe'}
              className="rounded-lg focus-visible:ring-destructive/40 disabled:opacity-40"
            >
              Save &amp; transcribe
            </Button>
          )}
          {uploadPhase && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => cancelRecordingUpload(info.sessionId)}
              disabled={!canCancelRecordingUpload(uploadPhase)}
            >
              Cancel upload
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
    <DiscardRecordingDialog
      open={discardOpen}
      onOpenChange={setDiscardOpen}
      onConfirm={handleDiscard}
      onCloseAutoFocus={(event) => {
        event.preventDefault()
        discardButtonRef.current?.focus()
      }}
    />
    </>
  )
}
