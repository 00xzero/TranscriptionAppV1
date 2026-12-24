import { beforeEach, describe, expect, test, vi } from 'vitest'
import React from 'react'
import { act, render, screen } from '@testing-library/react'
import { resetTestAuth, setTestAuth } from '@/__tests__/helpers/auth'
import RecordingNewPage from '@/app/(app)/recording/new/page'
import { RecordingSessionProvider } from '@/lib/recording/RecordingSessionContext'
import { __resetForTesting, __setSnapshotForTesting, runRecoveryProbe } from '@/lib/recording/session'

const replaceMock = vi.fn()

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: replaceMock, push: vi.fn(), back: vi.fn() }),
  usePathname: () => '/recording/new',
}))
vi.mock('@/lib/auth/AuthProvider', async () => (await import('@/__tests__/helpers/auth')).authProviderMock)
vi.mock('@/lib/recording/useRemotePresence', async () => ({
  ...(await vi.importActual('@/lib/recording/useRemotePresence')),
  useRemotePresence: () => ({ kind: 'none' }),
}))
vi.mock('@/components/RecordingSession/RecoveryModal', () => ({
  __esModule: true,
  default: () => <div role="dialog">Recovered recording</div>,
}))
vi.mock('@/lib/recording/session', async () => ({
  ...(await vi.importActual('@/lib/recording/session')),
  runRecoveryProbe: vi.fn(),
}))
// Off, as in production, where the page leaves when there is no recording.
vi.mock('@/lib/recording/devMode', () => ({ RECORDING_DEV_CONTROLS_ENABLED: false }))

const NOT_FOUND = '/transcripts?capture=recording_session_not_found'
const CHECKING = 'Checking for a saved recording…'
const page = () => <RecordingSessionProvider><RecordingNewPage /></RecordingSessionProvider>

describe('loading the recording page, as after signing in again from it', () => {
  let endCheck: (found: boolean) => void
  let failCheck: (error: Error) => void

  beforeEach(() => {
    __resetForTesting()
    resetTestAuth()
    replaceMock.mockReset()
    vi.mocked(runRecoveryProbe).mockReset().mockImplementation(
      () => new Promise((resolve, reject) => { endCheck = resolve; failCheck = reject })
    )
  })

  test('a saved recording is offered, and the page never leaves for the capture window', async () => {
    const view = render(page())
    expect(screen.getByText(CHECKING)).toBeInTheDocument()

    setTestAuth({ userId: 'user-a', ready: true })
    view.rerender(page())
    expect(runRecoveryProbe).toHaveBeenCalledTimes(1)
    expect(replaceMock).not.toHaveBeenCalled()

    await act(async () => {
      __setSnapshotForTesting({
        state: 'recoverable',
        recoverable: { sessionId: 's1' } as never,
      })
      endCheck(true)
    })

    expect(screen.getByRole('dialog')).toHaveTextContent('Recovered recording')
    expect(replaceMock).not.toHaveBeenCalled()

    // Discarding it leaves the page idle: it goes back, and nothing is "not found".
    act(() => __setSnapshotForTesting({ state: 'idle', recoverable: null }))
    expect(replaceMock.mock.calls).toEqual([['/transcripts']])
  })

  test.each([
    ['finds none', () => endCheck(false)],
    ['fails', () => failCheck(new Error('storage unavailable'))],
  ])('leaves once the check %s', async (_, end) => {
    setTestAuth({ userId: 'user-a', ready: true })
    render(page())
    expect(replaceMock).not.toHaveBeenCalled()

    await act(async () => end())

    expect(screen.queryByText(CHECKING)).not.toBeInTheDocument()
    expect(replaceMock).toHaveBeenCalledWith(NOT_FOUND)
  })
})
