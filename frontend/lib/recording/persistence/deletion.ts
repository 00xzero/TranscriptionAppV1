import type { SessionPersistence } from './types'

/** Keep foreground safety progress separate from full background completion. */
export function startSessionDeletion(
  persistence: SessionPersistence,
  sessionId: string,
  canDelete?: () => boolean,
  signal?: AbortSignal
) {
  const completion = persistence.deleteSession(sessionId, canDelete, signal)
  const ready = persistence.deletionReady?.(sessionId) ?? completion
  // Callers may intentionally await only readiness. Observe later failures while
  // preserving rejection for callers that also need full completion.
  void completion.catch(() => {})
  return { ready, completion }
}
