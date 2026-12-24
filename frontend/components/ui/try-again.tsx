import { BusyLabel } from '@/components/ui/busy-label'
import { Button } from '@/components/ui/button'
import { useBusyAction } from '@/lib/hooks/useBusyAction'

/** Try again, within a line saying what couldn't be loaded. Spins until `onRetry` settles. */
export function TryAgainLink({ onRetry }: { onRetry: () => Promise<unknown> }) {
  const { busy, run } = useBusyAction(onRetry)
  return (
    <button
      type="button"
      aria-disabled={busy || undefined}
      className="text-trust-blue hover:underline aria-disabled:cursor-default"
      onClick={run}
    >
      <BusyLabel busy={busy}>Try again</BusyLabel>
    </button>
  )
}

/** The same, as a small button. */
export function TryAgainButton({ onRetry }: { onRetry: () => Promise<unknown> }) {
  const { busy, run } = useBusyAction(onRetry)
  return (
    <Button size="sm" variant="primary" aria-disabled={busy || undefined} className="aria-disabled:cursor-default" onClick={run}>
      <BusyLabel busy={busy}>Try again</BusyLabel>
    </Button>
  )
}
