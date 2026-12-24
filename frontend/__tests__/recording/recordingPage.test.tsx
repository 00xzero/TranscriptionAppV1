import { beforeEach, describe, expect, test, vi } from 'vitest'
import { CAPTURE_OFFLINE_MESSAGE } from '@/lib/capture/connection'
import React from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEventLib from '@testing-library/user-event'
import RecordingNewPage from '@/app/(app)/recording/new/page'
import { shouldRedirectMissingRecordingSession } from '@/lib/recording/recordingRoute'
import { __resetForTesting, __setSnapshotForTesting, getSnapshot } from '@/lib/recording/session'
import { startMock } from '@/lib/recording/sessionDev'
import { RemotePresenceProvider } from '@/lib/recording/RemotePresenceContext'
import { mockRecordingSession } from '@/__mocks__/recording-session'
import { store } from '@/lib/recording/sessionStore'
import { setIdentity } from '@/lib/recording/sessionIdentity'
import type { SessionWriteQueue } from '@/lib/recording/persistence'

const replaceMock = vi.fn()
const pushMock = vi.fn()

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: replaceMock, push: pushMock, back: vi.fn() }),
  usePathname: () => '/recording/new',
}))

describe('Recording page', () => {
  beforeEach(() => {
    __resetForTesting()
    replaceMock.mockReset()
    pushMock.mockReset()
  })

  test('idle state renders dev controls when the test flag is enabled', () => {
    render(<RecordingNewPage />)
    expect(screen.getByText(/No active recording/i)).toBeInTheDocument()
    expect(screen.getByTestId('recording-dev-controls')).toBeInTheDocument()
  })

  // Phase 4: a non-owner tab visiting /recording/new sees a passive remote state
  // instead of the idle "no active recording" view (and is not redirected).
  test('remote-active state renders when another tab is recording', () => {
    render(
      <RemotePresenceProvider
        value={{
          kind: 'active',
          sessionId: 's1',
          title: 'Remote rec',
          state: 'recording',
          startedAt: 0,
          lastResumeAt: 0,
          pausedAccumulatedMs: 0,
        }}
      >
        <RecordingNewPage />
      </RemotePresenceProvider>
    )
    expect(screen.getByTestId('recording-remote-active')).toBeInTheDocument()
    expect(screen.getByText('Remote rec')).toBeInTheDocument()
    expect(screen.queryByText(/No active recording/i)).not.toBeInTheDocument()
  })

  test('lock-only remote state renders the generic remote panel', () => {
    render(
      <RemotePresenceProvider value={{ kind: 'lock-only' }}>
        <RecordingNewPage />
      </RemotePresenceProvider>
    )
    expect(screen.getByTestId('recording-remote-active')).toBeInTheDocument()
    expect(screen.getByText(/Recording in another tab/i)).toBeInTheDocument()
  })

  test('production idle redirect waits for the first remote-presence read', () => {
    expect(
      shouldRedirectMissingRecordingSession({
        state: 'idle',
        remoteKind: 'checking',
        recoveryChecked: true,
        devControlsEnabled: false,
      })
    ).toBe(false)
    expect(
      shouldRedirectMissingRecordingSession({
        state: 'idle',
        remoteKind: 'active',
        recoveryChecked: true,
        devControlsEnabled: false,
      })
    ).toBe(false)
    expect(
      shouldRedirectMissingRecordingSession({
        state: 'idle',
        remoteKind: 'none',
        recoveryChecked: true,
        devControlsEnabled: false,
      })
    ).toBe(true)
  })

  test('production idle redirect waits until saved recordings have been checked for', () => {
    expect(
      shouldRedirectMissingRecordingSession({
        state: 'idle',
        remoteKind: 'none',
        recoveryChecked: false,
        devControlsEnabled: false,
      })
    ).toBe(false)
  })

  test('recording state renders timer, label, waveform, and controls', () => {
    act(() => {
      startMock({ title: 'Standup notes' })
    })
    render(<RecordingNewPage />)
    expect(screen.getByText('Standup notes')).toBeInTheDocument()
    expect(screen.getByTestId('recording-state-label')).toHaveTextContent(
      'Recording'
    )
    expect(screen.getByTestId('recording-timer')).toBeInTheDocument()
    expect(screen.getByTestId('recording-waveform-mock')).toHaveAttribute(
      'data-state',
      'recording'
    )
    expect(screen.getByTestId('recording-controls')).toBeInTheDocument()
  })

  test('paused state freezes waveform and exposes Resume', () => {
    act(() => {
      mockRecordingSession({
        state: 'paused',
        title: 'Standup notes',
        pausedAccumulatedMs: 12_000,
      })
    })
    render(<RecordingNewPage />)
    expect(screen.getByTestId('recording-waveform-mock')).toHaveAttribute(
      'data-state',
      'paused'
    )
    expect(screen.getByRole('button', { name: /resume/i })).toBeInTheDocument()
    expect(screen.getByTestId('recording-timer')).toHaveTextContent('00:00:12')
  })

  test('finalizing state shows the spinner and hides controls', () => {
    act(() => {
      mockRecordingSession({ state: 'finalizing', title: 't' })
    })
    render(<RecordingNewPage />)
    expect(screen.getByTestId('recording-spinner')).toBeInTheDocument()
    expect(screen.queryByTestId('recording-controls')).not.toBeInTheDocument()
    expect(
      screen.getByTestId('recording-waveform-mock').firstElementChild
    ).toHaveStyle({ animationPlayState: 'paused' })
  })

  test('shows the duration warning while capturing and the stop reason while saving', () => {
    act(() => {
      __setSnapshotForTesting({ state: 'recording', durationWarning: true })
    })
    render(<RecordingNewPage />)
    const warning = 'Less than 5 minutes until recording stops and transcription starts.'
    expect(screen.getByText(warning)).toBeInTheDocument()

    act(() => {
      __setSnapshotForTesting({ state: 'uploading', autoStopReason: 'duration', durationWarning: false })
    })
    expect(screen.getByText(/stopped automatically near the transcription time limit/)).toBeInTheDocument()
    expect(screen.queryByText(warning)).not.toBeInTheDocument()
  })

  test('uploading state keeps the waveform frozen', () => {
    act(() => {
      mockRecordingSession({ state: 'uploading', title: 't' })
    })
    render(<RecordingNewPage />)
    expect(
      screen.getByTestId('recording-waveform-mock').firstElementChild
    ).toHaveStyle({ animationPlayState: 'paused' })
  })

  test('uploading shows a bar and the count in place of the spinner', () => {
    act(() => {
      mockRecordingSession({
        state: 'uploading',
        title: 't',
        uploadBytes: { sent: 12 * 1024 * 1024, total: 29 * 1024 * 1024 },
      })
    })
    render(<RecordingNewPage />)

    expect(screen.queryByTestId('recording-spinner')).not.toBeInTheDocument()
    const bar = screen.getByRole('progressbar', { name: 'Upload progress' })
    expect(bar).toHaveAttribute('aria-valuetext', '12 of 29 MB uploaded')
    expect(screen.getByText('Uploading… 12 of 29 MB')).toBeInTheDocument()
  })

  test('uploading says it is starting transcription once the recording is in', () => {
    act(() => {
      mockRecordingSession({ state: 'uploading', title: 't', uploadBytes: { sent: 500, total: 500 } })
    })
    render(<RecordingNewPage />)
    expect(screen.getByText('Starting transcription…')).toBeInTheDocument()
  })

  test('uploading with nothing to count keeps the spinner', () => {
    act(() => {
      mockRecordingSession({ state: 'uploading', title: 't' })
    })
    render(<RecordingNewPage />)
    expect(screen.getByTestId('recording-spinner')).toHaveTextContent('Uploading…')
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
  })

  // Phase 3: the beforeunload guard moved to RecordingSessionProvider (app-level),
  // so the page itself no longer installs it. Covered in beforeUnloadGuard.test.tsx.
  test('page does not install its own beforeunload listener', () => {
    act(() => {
      mockRecordingSession({ state: 'recording', title: 't' })
    })
    const addSpy = vi.spyOn(window, 'addEventListener')

    render(<RecordingNewPage />)

    expect(addSpy).not.toHaveBeenCalledWith('beforeunload', expect.any(Function))
    addSpy.mockRestore()
  })

  test.each(['recording', 'paused', 'finalizing', 'uploading'] as const)(
    'shows the durability warning in %s state when not durable',
    (state) => {
      act(() => {
        mockRecordingSession({ state, title: 't', durable: false })
      })
      render(<RecordingNewPage />)
      expect(screen.getByTestId('durability-warning')).toBeInTheDocument()
    }
  )

  test('hides the durability warning while durable', () => {
    act(() => {
      mockRecordingSession({ state: 'recording', title: 't', durable: true })
    })
    render(<RecordingNewPage />)
    expect(screen.queryByTestId('durability-warning')).not.toBeInTheDocument()
  })

  test('shows the capture-health warning when one is present', () => {
    act(() => {
      mockRecordingSession({
        state: 'recording',
        title: 't',
        captureHealthWarning: 'No audio recently',
      })
    })
    render(<RecordingNewPage />)
    expect(screen.getByTestId('capture-health-warning')).toHaveTextContent(
      'No audio recently'
    )
  })

  test('offline empty recording keeps the actual error without Retry or Download guidance', () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
    try {
      mockRecordingSession({ state: 'error', errorMessage: 'No audio was captured.', canRetryUpload: false })
      render(<RecordingNewPage />)
      expect(screen.getByText('No audio was captured.')).toBeInTheDocument()
      expect(screen.queryByText(/Reconnect to retry/)).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Retry upload' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Download recording' })).not.toBeInTheDocument()
    } finally { Object.defineProperty(navigator, 'onLine', { configurable: true, value: true }) }
  })

  test('an offline upload failure shows one offline message', () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
    try {
      mockRecordingSession({ state: 'error', canRetryUpload: true, errorMessage: CAPTURE_OFFLINE_MESSAGE })
      render(<RecordingNewPage />)
      expect(screen.getAllByText(/offline/i)).toHaveLength(1)
      expect(screen.getByText(CAPTURE_OFFLINE_MESSAGE)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Retry upload' })).toBeDisabled()
    } finally { Object.defineProperty(navigator, 'onLine', { configurable: true, value: true }) }
  })

  test('offline keeps incomplete-recording recovery instructions and shows connectivity separately', () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
    try {
      mockRecordingSession({ state: 'error', canRetryUpload: true,
        errorMessage: "Part of this recording couldn't be read. Reload this page to recover what was saved on this device." })
      render(<RecordingNewPage />)
      expect(screen.getByText(/Reload this page to recover/)).toBeInTheDocument()
      expect(screen.getByText('You’re offline. Reconnect to retry the upload.')).toHaveAttribute('role', 'status')
      expect(screen.queryByText(/Download is still available/)).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Retry upload' })).toBeDisabled()
    } finally { Object.defineProperty(navigator, 'onLine', { configurable: true, value: true }) }
  })

  test('error state shows the message and Return to library CTA', () => {
    act(() => {
      mockRecordingSession({
        state: 'error',
        title: 't',
        errorMessage: 'Mic unplugged',
      })
    })
    render(<RecordingNewPage />)
    expect(screen.getByText('Mic unplugged')).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /return to library/i })
    ).toBeInTheDocument()
  })

  test('discard button discards without rendering the click event as a banner', () => {
    act(() => {
      startMock({ title: 'Discard me' })
    })
    render(<RecordingNewPage />)

    fireEvent.click(screen.getByRole('button', { name: /^discard$/i }))
    expect(screen.getByText('Discard this recording?')).toBeInTheDocument()
    expect(
      screen.getByText(
        'The recording will be permanently lost and cannot be recovered.'
      )
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))

    expect(getSnapshot().state).toBe('discarded')
    expect(getSnapshot().salvageMessage).toBeNull()
    expect(screen.getByText(/Returning to library/i)).toBeInTheDocument()
  })

  test('canceling the discard confirmation keeps the recording active', () => {
    act(() => {
      startMock({ title: 'Keep me' })
    })
    render(<RecordingNewPage />)

    fireEvent.click(screen.getByRole('button', { name: /^discard$/i }))
    expect(screen.getByText('Discard this recording?')).toBeInTheDocument()
    expect(
      screen.getByText(
        'The recording will be permanently lost and cannot be recovered.'
      )
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(getSnapshot().state).toBe('recording')
    expect(screen.getByText('Keep me')).toBeInTheDocument()
    expect(screen.getByTestId('recording-controls')).toBeInTheDocument()
  })

  test('returning from a retryable upload error requires discard confirmation', () => {
    act(() => {
      mockRecordingSession({
        state: 'error',
        title: 't',
        errorMessage: 'Upload failed',
        canRetryUpload: true,
      })
    })
    render(<RecordingNewPage />)

    fireEvent.click(screen.getByRole('button', { name: /return to library/i }))
    expect(
      screen.getByText(
        'The recording will be permanently lost and cannot be recovered.'
      )
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(pushMock).not.toHaveBeenCalled()
    expect(getSnapshot().state).toBe('error')
  })

  test('confirming discard on a retryable upload error returns to library', () => {
    act(() => {
      mockRecordingSession({
        state: 'error',
        title: 't',
        errorMessage: 'Upload failed',
        canRetryUpload: true,
      })
    })
    render(<RecordingNewPage />)

    fireEvent.click(screen.getByRole('button', { name: /return to library/i }))
    expect(
      screen.getByText(
        'The recording will be permanently lost and cannot be recovered.'
      )
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))

    expect(getSnapshot().state).toBe('idle')
    expect(pushMock).toHaveBeenCalledWith('/transcripts')
  })

  test('holds every action while a download is rebuilt from this device', async () => {
    const gate = Promise.withResolvers<void>()
    setIdentity({ userId: 'u', ready: true })
    act(() => {
      mockRecordingSession({ state: 'error', title: 't', errorMessage: 'Upload failed', canRetryUpload: true })
      Object.assign(store.runtime, {
        userId: 'u',
        sessionId: 's',
        sessionClaim: { sessionId: 's', release: async () => {} },
        // The browser lost the audio it held: fewer bytes than were recorded.
        finalizedRecording: {
          file: new File(['x'], 'r.webm', { type: 'audio/webm' }), expectedBytes: 9, title: 't', keyTerms: [], projectId: null,
        },
        writeQueue: { whenSettled: () => gate.promise } as unknown as SessionWriteQueue,
      })
    })
    render(<RecordingNewPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Download recording' }))

    expect(screen.getByRole('button', { name: 'Preparing…' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Retry upload' })).toBeDisabled()
    expect(screen.getByRole('button', { name: /return to library/i })).toBeDisabled()

    await act(async () => gate.resolve())
    expect(await screen.findByRole('button', { name: 'Download recording' })).toBeEnabled()
    expect(screen.getByRole('button', { name: /return to library/i })).toBeEnabled()
  })

  test('interrupted state shows the unrecoverable copy and Return to library CTA', () => {
    act(() => {
      mockRecordingSession({ state: 'interrupted', title: 'Lost one' })
    })
    render(<RecordingNewPage />)
    expect(screen.getByText('Lost one')).toBeInTheDocument()
    expect(
      screen.getByText(/Your recording was interrupted/i)
    ).toBeInTheDocument()
    // The old "Start a new recording" restart CTA is gone; sealed recovery is
    // offered by the global modal instead.
    expect(
      screen.queryByRole('button', { name: /start a new recording/i })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /return to library/i })
    ).toBeInTheDocument()
  })

  test('recoverable state shows the recovering status', () => {
    act(() => {
      mockRecordingSession({ state: 'recoverable', title: 'Recovered one' })
    })
    render(<RecordingNewPage />)
    expect(screen.getByText('Recovered one')).toBeInTheDocument()
    expect(
      screen.getByText(/Recovering a previous recording/i)
    ).toBeInTheDocument()
  })

  test('submitted state schedules navigation to /transcripts', () => {
    vi.useFakeTimers()
    try {
      act(() => {
        mockRecordingSession({ state: 'submitted', title: 't' })
      })
      render(<RecordingNewPage />)
      expect(
        screen.getByRole('link', { name: /return to library/i })
      ).toHaveAttribute('href', '/transcripts')
      act(() => {
        vi.advanceTimersByTime(700)
      })
      expect(replaceMock).toHaveBeenCalledWith('/transcripts')
    } finally {
      vi.useRealTimers()
    }
  })

  test('terminal navigation retries if the first replace does not leave the page', () => {
    vi.useFakeTimers()
    try {
      act(() => {
        mockRecordingSession({ state: 'discarded', title: 't' })
      })
      render(<RecordingNewPage />)

      act(() => {
        vi.advanceTimersByTime(1_600)
      })

      expect(replaceMock).toHaveBeenCalledTimes(2)
      expect(replaceMock).toHaveBeenNthCalledWith(1, '/transcripts')
      expect(replaceMock).toHaveBeenNthCalledWith(2, '/transcripts')
    } finally {
      vi.useRealTimers()
    }
  })

  test('stop without a live controller shows interrupted recovery state', async () => {
    act(() => {
      mockRecordingSession({
        state: 'recording',
        title: 't',
        pausedAccumulatedMs: 3000,
        bytesSoFar: 8192,
      })
    })
    render(<RecordingNewPage />)

    fireEvent.click(screen.getByRole('button', { name: /stop & transcribe/i }))

    expect(
      await screen.findByText(/Your recording was interrupted/i)
    ).toBeInTheDocument()
    expect(getSnapshot()).toMatchObject({
      state: 'interrupted',
      errorMessage: 'Recording session was lost before it could be saved.',
    })
  })

  describe('inline title editing', () => {
    test.each(['{Enter}', ' '])('keeps heading semantics and starts editing with %s', async (key) => {
      const user = userEventLib.setup()
      act(() => { startMock({ title: 'Standup notes' }) })
      render(<RecordingNewPage />)
      const heading = screen.getByRole('heading', { level: 1, name: 'Standup notes' })
      const button = screen.getByRole('button', { name: 'Standup notes' })
      expect(heading).toContainElement(button)
      expect(button).toHaveAccessibleDescription('Press Enter or Space to edit title')
      button.focus()
      await user.keyboard(key)
      expect(screen.getByRole('textbox', { name: 'Recording title' })).toBeInTheDocument()
      await user.keyboard('{Escape}')
      expect(screen.getByRole('heading', { level: 1, name: 'Standup notes' })).toBeInTheDocument()
      expect(getSnapshot().title).toBe('Standup notes')
    })

    test('clicking the title edits and Enter saves it to the session', () => {
      act(() => {
        startMock({ title: 'Standup notes' })
      })
      render(<RecordingNewPage />)

      fireEvent.click(screen.getByRole('button', { name: 'Standup notes' }))
      const input = screen.getByTestId('recording-title-input')
      expect(input).toHaveValue('Standup notes')

      fireEvent.change(input, { target: { value: 'Renamed session' } })
      fireEvent.keyDown(input, { key: 'Enter' })

      expect(getSnapshot().title).toBe('Renamed session')
      expect(
        screen.getByRole('button', { name: 'Renamed session' })
      ).toHaveTextContent('Renamed session')
    })

    test('Escape cancels without changing the title', () => {
      act(() => {
        startMock({ title: 'Standup notes' })
      })
      render(<RecordingNewPage />)

      fireEvent.click(screen.getByRole('button', { name: 'Standup notes' }))
      const input = screen.getByTestId('recording-title-input')
      fireEvent.change(input, { target: { value: 'Discarded edit' } })
      fireEvent.keyDown(input, { key: 'Escape' })

      expect(getSnapshot().title).toBe('Standup notes')
      expect(screen.getByText('Standup notes')).toBeInTheDocument()
    })

    test('clearing the title falls back to the generated recording title', () => {
      act(() => {
        startMock({ title: 'Standup notes' })
      })
      render(<RecordingNewPage />)

      fireEvent.click(screen.getByRole('button', { name: 'Standup notes' }))
      const input = screen.getByTestId('recording-title-input')
      fireEvent.change(input, { target: { value: '   ' } })
      fireEvent.keyDown(input, { key: 'Enter' })

      const snap = getSnapshot()
      expect(snap.title).toBeNull()
      expect(snap.generatedTitle).toMatch(/^Recording — /)
      expect(
        screen.getByRole('button', { name: /^Recording — / })
      ).toHaveTextContent(/^Recording — /)
    })

    test('exits edit mode when the session becomes non-editable', () => {
      act(() => {
        startMock({ title: 'Standup notes' })
      })
      render(<RecordingNewPage />)

      fireEvent.click(screen.getByRole('button', { name: 'Standup notes' }))
      expect(screen.getByTestId('recording-title-input')).toBeInTheDocument()

      act(() => {
        mockRecordingSession({ state: 'finalizing', title: 'Standup notes' })
      })

      expect(
        screen.queryByTestId('recording-title-input')
      ).not.toBeInTheDocument()
      expect(screen.getByTestId('recording-title')).toHaveTextContent(
        'Standup notes'
      )
      expect(screen.queryByRole('button')).not.toBeInTheDocument()
    })

    test('title is not editable while finalizing', () => {
      act(() => {
        mockRecordingSession({ state: 'finalizing', title: 'Standup notes' })
      })
      render(<RecordingNewPage />)

      expect(screen.queryByRole('button')).not.toBeInTheDocument()
      expect(screen.getByTestId('recording-title')).toHaveTextContent(
        'Standup notes'
      )
    })
  })

  describe('key terms', () => {
    test('expanding the disclosure and adding a term updates the session', () => {
      act(() => {
        startMock({ title: 'With terms' })
      })
      render(<RecordingNewPage />)

      fireEvent.click(
        screen.getByRole('button', { name: /add key terms/i })
      )
      const input = screen.getByLabelText(/add key terms for transcription/i)
      fireEvent.change(input, { target: { value: 'Helsingborg' } })
      fireEvent.keyDown(input, { key: 'Enter' })

      expect(getSnapshot().keyTerms).toEqual(['Helsingborg'])
      expect(screen.getByText('Helsingborg')).toBeInTheDocument()
    })

    test('the key-terms disclosure is hidden while finalizing', () => {
      act(() => {
        mockRecordingSession({ state: 'finalizing', title: 't' })
      })
      render(<RecordingNewPage />)

      expect(
        screen.queryByTestId('recording-key-terms-toggle')
      ).not.toBeInTheDocument()
    })
  })
})
