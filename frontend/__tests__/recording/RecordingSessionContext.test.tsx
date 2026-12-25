import { beforeEach, describe, expect, test, vi } from 'vitest'
import React, { useLayoutEffect } from 'react'
import { renderToString } from 'react-dom/server'
import { act, render, screen } from '@testing-library/react'
import {
  RecordingSessionProvider,
  useRecordingActions,
  useRecordingState,
  useRecordingActive,
  useRecordingRecoveryPending,
} from '@/lib/recording/RecordingSessionContext'
import { __resetForTesting, __setSnapshotForTesting } from '@/lib/recording/session'
import { mockRecordingSession } from '@/__mocks__/recording-session'
import { resetTestAuth, setTestAuth } from '@/__tests__/helpers/auth'
import { useRemotePresence } from '@/lib/recording/useRemotePresence'
import { DEFAULT_TRANSCRIPTION_OPTIONS } from '@/contracts/transcription-options'

const toastMock = vi.fn()
const dismissToastMock = vi.fn()
let mockPathname = '/transcripts'

vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
}))

vi.mock('@/lib/auth/AuthProvider', async () => (await import('@/__tests__/helpers/auth')).authProviderMock)

vi.mock('@/lib/recording/useRemotePresence', () => ({
  useRemotePresence: vi.fn(() => ({ kind: 'none' })),
}))

vi.mock('@/components/ui/toaster', () => ({
  toast: (...args: unknown[]) => toastMock(...args),
}))

function ActionKeysProbe() {
  const actions = useRecordingActions()
  return (
    <output data-testid="recording-actions">
      {Object.keys(actions).sort().join(',')}
    </output>
  )
}

describe('RecordingSessionContext', () => {
  beforeEach(() => {
    __resetForTesting()
    resetTestAuth()
    toastMock.mockReset()
    dismissToastMock.mockReset()
    toastMock.mockReturnValue(dismissToastMock)
    mockPathname = '/transcripts'
  })

  // The browser asks before closing only if a listener cancels the event.
  test.each([
    ['idle', false],
    ['recording', true],
    ['paused', true],
    ['finalizing', true],
    ['uploading', true],
    ['submitted', false],
  ] as const)('closing the tab while %s: warns = %s', (state, warns) => {
    render(<RecordingSessionProvider><div>Child</div></RecordingSessionProvider>)
    act(() => { mockRecordingSession({ state }) })

    const closing = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(closing)

    expect(closing.defaultPrevented).toBe(warns)
  })

  test('SSR uses the idle snapshot without reading browser account markers', async () => {
    const stopped = vi.fn(() => { throw new Error('browser-only account marker read') })
    const authModule = (await import('@/lib/auth/AuthProvider')) as typeof import('@/lib/auth/AuthProvider')
    const identity = { ...authModule.useAuth(), hasStopped: stopped }
    const auth = vi.spyOn(authModule, 'useAuth').mockReturnValue(identity)
    try {
      __setSnapshotForTesting({ state: 'recording', microphoneMuted: true })
      expect(renderToString(<RecordingSessionProvider><span>SSR child</span></RecordingSessionProvider>)).toContain('SSR child')
      expect(auth).toHaveBeenCalled()
      expect(stopped).not.toHaveBeenCalled()
      expect(toastMock).not.toHaveBeenCalled()
    } finally {
      auth.mockRestore()
    }
  })

  test('state and active/recovery subscriptions ignore bytes and ticks; provider ignores live byte counters', () => {
    const counts = { state: 0, active: 0, recovery: 0 }
    function State() { const value = useRecordingState(); useLayoutEffect(() => { counts.state++ }); return <output>{value}</output> }
    function Active() { const value = useRecordingActive(); useLayoutEffect(() => { counts.active++ }); return <output>{String(value)}</output> }
    function Recovery() { const value = useRecordingRecoveryPending(); useLayoutEffect(() => { counts.recovery++ }); return <output>{String(value)}</output> }
    render(<RecordingSessionProvider><State /><Active /><Recovery /></RecordingSessionProvider>)
    act(() => { __setSnapshotForTesting({ state: 'recording', startedAt: 1000 }) })
    const before = { ...counts }
    const providerRenders = vi.mocked(useRemotePresence).mock.calls.length
    act(() => { __setSnapshotForTesting({ bytesSoFar: 8192 }) })
    act(() => { __setSnapshotForTesting({ bytesSoFar: 16384 }) })
    expect(counts).toEqual(before)
    expect(vi.mocked(useRemotePresence).mock.calls.length).toBe(providerRenders)
    act(() => { __setSnapshotForTesting({ state: 'paused' }) })
    expect(counts).toEqual({ ...before, state: before.state + 1 })
    act(() => { __setSnapshotForTesting({ state: 'recoverable' }) })
    expect(counts).toEqual({ state: before.state + 2, active: before.active + 1, recovery: before.recovery + 1 })
  })

  test('useRecordingActions exposes only production recording actions', () => {
    render(<ActionKeysProbe />)

    const keys = screen.getByTestId('recording-actions').textContent ?? ''
    expect(keys.split(',')).toEqual([
      'attachAndStart',
      'discard',
      'discardRecovered',
      'pause',
      'resetRecordingSession',
      'resume',
      'retryFinalizedUpload',
      'saveRecovered',
      'stopAndFinalize',
      'updateSessionKeyTerms',
      'updateSessionTitle',
    ])
    expect(keys).not.toContain('startMock')
    expect(keys).not.toContain('forceState')
    expect(keys).not.toContain('markError')
    expect(keys).not.toContain('markInterrupted')
  })

  test.each(['/transcripts', '/recording/new'])('shows each submitted project-missing warning once on %s', (pathname) => {
    mockPathname = pathname
    render(
      <RecordingSessionProvider>
        <div>Child</div>
      </RecordingSessionProvider>
    )

    act(() => {
      mockRecordingSession({
        state: 'submitted',
        submissionResult: {
          transcriptId: 'transcript-1',
          outcome: 'started',
          warning: 'project_missing',
        },
      })
    })
    act(() => {
      mockRecordingSession({
        state: 'submitted',
        submissionResult: {
          transcriptId: 'transcript-1',
          outcome: 'started',
          warning: 'project_missing',
        },
      })
    })

    expect(toastMock).toHaveBeenCalledTimes(1)
    expect(toastMock).toHaveBeenCalledWith({
      title: 'Saved to Unfiled: the project is no longer available',
    })
  })

  test('shows one off-route warning through chunks and stale ticks, then dismisses on navigation/unmute', () => {
    const { rerender, unmount } = render(<RecordingSessionProvider><div>Child</div></RecordingSessionProvider>)
    act(() => { __setSnapshotForTesting({ state: 'recording', startedAt: 1000, microphoneMuted: true }) })
    expect(toastMock).toHaveBeenCalledTimes(1)
    expect(toastMock.mock.calls[0][0]).toMatchObject({ durationMs: Infinity, title: expect.stringContaining('microphone') })
    act(() => { __setSnapshotForTesting({ bytesSoFar: 9000, captureHealthWarning: 'Stale audio' }) })
    expect(toastMock).toHaveBeenCalledTimes(1)
    expect(dismissToastMock).not.toHaveBeenCalled()
    mockPathname = '/recording/new'
    rerender(<RecordingSessionProvider><div>Child</div></RecordingSessionProvider>)
    expect(dismissToastMock).toHaveBeenCalledTimes(1)
    mockPathname = '/projects'
    rerender(<RecordingSessionProvider><div>Child</div></RecordingSessionProvider>)
    expect(toastMock).toHaveBeenCalledTimes(2)
    act(() => { __setSnapshotForTesting({ microphoneMuted: false }) })
    expect(dismissToastMock).toHaveBeenCalledTimes(2)
    expect(toastMock).toHaveBeenCalledTimes(3)
    expect(toastMock.mock.calls[2][0].title).toBe('Stale audio')
    act(() => { __setSnapshotForTesting({ captureHealthWarning: null }) })
    expect(dismissToastMock).toHaveBeenCalledTimes(3)
    unmount()
  })

  test.each(['accountChange', 'hasStopped'] as const)('dismisses the active capture toast on %s independently', async (boundary) => {
    const authModule = (await import('@/lib/auth/AuthProvider')) as typeof import('@/lib/auth/AuthProvider')
    const identity = { ...authModule.useAuth(), hasStopped: vi.fn(() => false) }
    const auth = vi.spyOn(authModule, 'useAuth').mockReturnValue(identity)
    try {
      const { rerender } = render(<RecordingSessionProvider><div>Child</div></RecordingSessionProvider>)
      expect(auth).toHaveBeenCalled()
      act(() => { __setSnapshotForTesting({ state: 'recording', startedAt: 1000, microphoneMuted: true }) })
      expect(toastMock).toHaveBeenCalledTimes(1)
      expect(dismissToastMock).not.toHaveBeenCalled()
      if (boundary === 'accountChange') {
        // Keep hasStopped false so accountChange must guard the notice itself.
        auth.mockReturnValue({ ...identity, accountChange: 'switched' })
      } else {
        auth.mockReturnValue({ ...identity, hasStopped: vi.fn(() => true) })
      }
      rerender(<RecordingSessionProvider><div>Child</div></RecordingSessionProvider>)
      expect(dismissToastMock).toHaveBeenCalledTimes(1)
      expect(toastMock).toHaveBeenCalledTimes(1)
    } finally {
      auth.mockRestore()
    }
  })

  test('dismisses an active capture toast on provider unmount', () => {
    const { unmount } = render(<RecordingSessionProvider><div>Child</div></RecordingSessionProvider>)
    act(() => { __setSnapshotForTesting({ state: 'recording', startedAt: 1000, microphoneMuted: true }) })
    expect(toastMock).toHaveBeenCalledTimes(1)
    expect(dismissToastMock).not.toHaveBeenCalled()
    unmount()
    expect(dismissToastMock).toHaveBeenCalledTimes(1)
  })

  test('replaces the capture toast when startedAt changes and cleans up the replacement', () => {
    const first = vi.fn()
    const replacement = vi.fn()
    toastMock.mockReturnValueOnce(first).mockReturnValueOnce(replacement)
    const { unmount } = render(<RecordingSessionProvider><div>Child</div></RecordingSessionProvider>)
    act(() => { __setSnapshotForTesting({ state: 'recording', startedAt: 1000, microphoneMuted: true }) })
    expect(toastMock).toHaveBeenCalledTimes(1)
    act(() => { __setSnapshotForTesting({ startedAt: 2000 }) })
    expect(first).toHaveBeenCalledTimes(1)
    expect(toastMock).toHaveBeenCalledTimes(2)
    expect(replacement).not.toHaveBeenCalled()
    unmount()
    expect(first).toHaveBeenCalledTimes(1)
    expect(replacement).toHaveBeenCalledTimes(1)
  })

  test('announces the time limit and automatic stop once per recording off the recording page', () => {
    mockPathname = '/recording/new'
    const { rerender } = render(<RecordingSessionProvider><div>Child</div></RecordingSessionProvider>)

    act(() => {
      __setSnapshotForTesting({ state: 'recording', startedAt: 1000, durationWarning: true })
    })
    expect(toastMock).not.toHaveBeenCalled()

    mockPathname = '/transcripts'
    rerender(<RecordingSessionProvider><div>Child</div></RecordingSessionProvider>)
    act(() => {
      __setSnapshotForTesting({ state: 'paused', startedAt: 1000, durationWarning: true })
    })
    expect(toastMock).toHaveBeenCalledTimes(1)
    expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Recording is nearing the time limit',
    }))

    act(() => {
      __setSnapshotForTesting({ state: 'finalizing', startedAt: 1000, autoStopReason: 'duration' })
    })
    act(() => {
      __setSnapshotForTesting({ state: 'uploading', startedAt: 1000, autoStopReason: 'duration' })
    })
    expect(toastMock).toHaveBeenCalledTimes(2)
    expect(toastMock).toHaveBeenLastCalledWith({
      title: 'Recording stopped automatically near the transcription time limit.',
    })
  })

  test('suppresses both recording limit toasts after an account change', () => {
    setTestAuth({ userId: 'original-user', ready: true, accountChange: 'switched' })
    render(<RecordingSessionProvider><div>Child</div></RecordingSessionProvider>)

    act(() => {
      __setSnapshotForTesting({ state: 'recording', startedAt: 1000, durationWarning: true })
    })
    expect(toastMock).not.toHaveBeenCalled()

    act(() => {
      __setSnapshotForTesting({ state: 'finalizing', durationWarning: false, autoStopReason: 'duration' })
    })
    expect(toastMock).not.toHaveBeenCalled()
  })

  test.each([
    ['saved_needs_retry', true, 'Select Transcribe in Library'],
    ['saved_status_unknown', true, 'Check Library to see if transcription started'],
    ['saved_needs_retry', false, 'Select Transcribe in Library'],
    ['saved_status_unknown', false, 'Check Library to see if transcription started'],
  ] as const)('shows the %s notice outside the recording page (recovered: %s)', (outcome, recovered, message) => {
    mockPathname = '/projects'
    render(<RecordingSessionProvider><div>Child</div></RecordingSessionProvider>)
    act(() => {
      __setSnapshotForTesting({
        state: 'submitted',
        submissionResult: { transcriptId: 't1', outcome, recovered: recovered ? true : undefined },
      })
    })
    expect(toastMock).toHaveBeenCalledWith({
      title: 'Recording saved',
      description: expect.stringContaining(message),
    })
  })

  test.each([false, true])('uses only the next recovery dialog for a previous save (delayed: %s)', (delayed) => {
    setTestAuth({ userId: 'original-user', ready: true })
    render(<RecordingSessionProvider><div>Child</div></RecordingSessionProvider>)
    const submissionResult = {
      transcriptId: 'previous', outcome: 'saved_status_unknown', recovered: true,
    } as const
    if (delayed) {
      act(() => {
        __setSnapshotForTesting({ state: 'submitted', submissionResult })
      })
      expect(toastMock).toHaveBeenCalledTimes(1)
    }

    act(() => {
      __setSnapshotForTesting({
        state: 'recoverable',
        submissionResult,
        recoverable: {
          sessionId: 'next', uploadIntentId: 'next-intent', projectId: null,
          title: 'Next recording', generatedTitle: null, keyTerms: [],
          transcriptionOptions: DEFAULT_TRANSCRIPTION_OPTIONS,
          codecMime: 'audio/webm', codecExtension: 'webm', bytesSoFar: 8192,
          createdAt: 1000, startedAt: 1000, remainingCount: 0, mayBeTruncated: false,
        },
      })
    })

    expect(screen.getByRole('dialog', { name: 'Recovered recording' })).toBeInTheDocument()
    expect(screen.getByText(/Previous recording saved\. Check Library to see if transcription started/)).toBeInTheDocument()
    expect(toastMock).toHaveBeenCalledTimes(delayed ? 1 : 0)
    expect(dismissToastMock).toHaveBeenCalledTimes(delayed ? 1 : 0)
  })

  test('keeps the unload guard on during recovered settlement', () => {
    render(<RecordingSessionProvider><div>Child</div></RecordingSessionProvider>)
    act(() => {
      __setSnapshotForTesting({ state: 'recoverable', uploadPhase: 'settling' })
    })
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(false)

    act(() => {
      __setSnapshotForTesting({ state: 'recoverable', uploadPhase: null })
    })
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true)
  })
})
