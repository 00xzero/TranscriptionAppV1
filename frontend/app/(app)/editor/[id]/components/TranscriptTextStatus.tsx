import { Button } from '@/components/ui/button'
import { LoadingStatus } from '@/components/ui/loading-status'

/** Stands where the transcript goes until its text has loaded, or offers Retry if it could not. */
export function TranscriptTextStatus({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
  if (failed) {
    return (
      <div role="alert" className="flex items-center justify-center gap-3 px-6 py-10 text-sm text-muted">
        <span>Couldn&apos;t load the transcript</span>
        <Button size="sm" variant="secondary" onClick={onRetry}>Retry</Button>
      </div>
    )
  }
  return (
    <LoadingStatus message="Loading transcript..." className="px-6 py-10 text-center text-sm text-muted">
      <span aria-hidden="true">Loading transcript...</span>
    </LoadingStatus>
  )
}
