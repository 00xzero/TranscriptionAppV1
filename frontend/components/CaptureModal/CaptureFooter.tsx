import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { Spinner } from '@/components/ui/spinner'
import type { UploadBytes } from '@/lib/capture/upload'
import { formatUploadedBytes } from '@/lib/utils'

interface CaptureFooterProps {
  isUploading: boolean
  isActionInProgress?: boolean
  isRecordMode?: boolean
  canSubmit: boolean
  onClose: () => void
  onCancelUpload?: () => void
  canCancelUpload?: boolean
  hasRetry?: boolean
  onSubmit: () => void
  buttonText: string
  disabledTooltip?: string
  /** Set while a file uploads: a bar on the footer's top edge and the count in the hint. */
  uploadBytes?: UploadBytes | null
}

export default function CaptureFooter({
  isUploading,
  isActionInProgress = isUploading,
  isRecordMode = false,
  canSubmit,
  onClose,
  onCancelUpload, canCancelUpload, hasRetry,
  onSubmit,
  buttonText,
  disabledTooltip,
  uploadBytes,
}: CaptureFooterProps) {
  const nativeTitle = disabledTooltip ?? (canSubmit
    ? isRecordMode ? 'Start Recording' : 'Begin transcription'
    : 'Select a file to continue')
  const isDisabled = !canSubmit || isActionInProgress

  const submitButton = (
    <Button
      variant="transcribe"
      size="sm"
      onClick={onSubmit}
      disabled={isDisabled}
      title={nativeTitle}
      className="min-w-[180px] rounded px-4 py-2"
    >
      {isUploading && <Spinner className="-ml-1 mr-2 inline h-3 w-3 text-solid-foreground" />}
      {buttonText}
    </Button>
  )

  const submitSlot = disabledTooltip && isDisabled ? (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className="inline-flex">
          {submitButton}
        </span>
      </TooltipTrigger>
      <TooltipContent>{disabledTooltip}</TooltipContent>
    </Tooltip>
  ) : (
    submitButton
  )

  // A phone-width dialog has no room for the hint beside the actions, so it
  // sits above them until the dialog reaches its full width.
  const uploadedLabel = uploadBytes ? formatUploadedBytes(uploadBytes.sent, uploadBytes.total) : null

  return (
    <div className="relative flex flex-col gap-3 border-t border-border bg-subtle p-6 sm:flex-row sm:items-center sm:justify-between dark:bg-surface-alt">
      {uploadBytes && (
        <Progress
          value={uploadBytes.sent}
          max={Math.max(1, uploadBytes.total)}
          getValueLabel={() => `${uploadedLabel} uploaded`}
          aria-label="Upload progress"
          className="absolute inset-x-0 -top-px"
        />
      )}
      <div className="flex items-center gap-2 text-muted dark:text-foreground/50">
        <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
        </svg>
        <span className="text-[11px] leading-tight tabular-nums sm:w-32 md:w-auto">
          {uploadedLabel ?? '60-min file ≈ 5 min process'}
        </span>
      </div>
      <div className="flex items-center justify-end gap-3">
        <button
          onClick={onCancelUpload ?? onClose}
          disabled={onCancelUpload ? !canCancelUpload : isActionInProgress}
          title="Cancel capture"
          className="text-xs font-medium transition-colors hover:text-foreground/70 disabled:opacity-50"
        >
          {onCancelUpload || hasRetry ? 'Cancel upload' : 'Cancel'}
        </button>
        {submitSlot}
      </div>
    </div>
  )
}
