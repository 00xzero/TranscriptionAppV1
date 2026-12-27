import { beforeEach, describe, expect, type Mock, test, vi } from 'vitest'
import React from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEventLib from '@testing-library/user-event'
import CaptureModal from '../components/CaptureModal'
import { TooltipProvider } from '@/components/ui/tooltip'
import { RemotePresenceProvider } from '@/lib/recording/RemotePresenceContext'
import { __resetForTesting, __setSnapshotForTesting, getSnapshot } from '@/lib/recording/session'
import { startMock } from '@/lib/recording/sessionDev'
import { startIntervalIfNeeded, clearIntervalIfRunning } from '@/lib/recording/sessionStore'
import { setIdentity } from '@/lib/recording/sessionIdentity'
import { setTestAuth } from '@/__tests__/helpers/auth'
import { makeProject, projectProviderData } from '@/__tests__/projects/fixtures'
import { DEFAULT_TRANSCRIPTION_OPTIONS, type TranscriptionOptions } from '@/contracts/transcription-options'

class FakeMediaRecorder extends EventTarget {
  static isTypeSupported = vi.fn(() => true)
  state: 'inactive' | 'recording' | 'paused' = 'inactive'

  constructor(
    readonly stream: MediaStream,
    readonly options?: MediaRecorderOptions
  ) {
    super()
  }

  start = vi.fn(() => {
    this.state = 'recording'
  })

  pause = vi.fn(() => {
    this.state = 'paused'
  })

  resume = vi.fn(() => {
    this.state = 'recording'
  })

  stop = vi.fn(() => {
    this.state = 'inactive'
    this.dispatchEvent(new Event('stop'))
  })

  requestData = vi.fn()
}

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => '/transcripts',
}))

const mockCancelUpload = vi.fn()
const mockCloseCaptureModal = vi.fn()
const mockModalState = {
  isCaptureModalOpen: true,
  captureModalIntent: null as null | {
    initialTab?: 'upload' | 'record'
    message?: string
    projectId?: string | null
  },
}
const mockCaptureFormState = {
  keyTerms: [] as string[],
  online: true,
  displayError: null as string | null,
  isUploading: false,
  hasSubmission: false,
  fieldsLocked: false,
  canCancel: false,
  // The user's pick. Undefined falls back to the intent, as the real form does.
  projectId: undefined as string | null | undefined,
  transcriptionOptions: DEFAULT_TRANSCRIPTION_OPTIONS as TranscriptionOptions,
  // Those of a recording, when not the same.
  recordingOptions: null as TranscriptionOptions | null,
  selectedFile: null as File | null,
}
const mockSetProjectId = vi.fn()
const mockSetTranscriptionOptions = vi.fn()
const mockSetRecordingOptions = vi.fn()
const mockUseProjectsData = vi.fn()
const captureProjects = [
  makeProject({ id: 'project-1', name: 'Clients' }),
  makeProject({ id: 'project-2', name: 'Acme', parent_id: 'project-1' }),
]
const originalUserAgent = navigator.userAgent
const originalVendor = navigator.vendor
const originalNavigatorMediaDevices = navigator.mediaDevices

vi.mock('../lib/ModalContext', () => ({
  useModal: () => ({
    isCaptureModalOpen: mockModalState.isCaptureModalOpen,
    captureModalIntent: mockModalState.captureModalIntent,
    closeCaptureModal: mockCloseCaptureModal,
  }),
}))

vi.mock('@/lib/projects/ProjectsProvider', () => ({
  useProjectsData: () => mockUseProjectsData(),
}))

vi.mock('../components/CaptureModal/useCaptureForm', () => ({
  useCaptureForm: () => ({
    selectedFile: mockCaptureFormState.selectedFile,
    handleFileSelect: vi.fn(),
    clearFile: vi.fn(),
    projectId:
      mockCaptureFormState.projectId !== undefined
        ? mockCaptureFormState.projectId
        : (mockModalState.captureModalIntent?.projectId ?? null),
    setProjectId: mockSetProjectId,
    title: '',
    setTitle: vi.fn(),
    titleError: null,
    blockOverLongTitle: vi.fn(() => false),
    keyTerms: mockCaptureFormState.keyTerms,
    keyTermsReady: true,
    keyTermInput: '',
    setKeyTermInput: vi.fn(),
    keyTermsError: null,
    handleKeyTermKeyDown: vi.fn(),
    handleAddTermClick: vi.fn(),
    removeTerm: vi.fn(),
    transcriptionOptions: mockCaptureFormState.transcriptionOptions,
    setTranscriptionOptions: mockSetTranscriptionOptions,
    recordingOptions: mockCaptureFormState.recordingOptions ?? mockCaptureFormState.transcriptionOptions,
    setRecordingOptions: mockSetRecordingOptions,
    isUploading: mockCaptureFormState.isUploading,
    hasSubmission: mockCaptureFormState.hasSubmission,
    hasRetry: mockCaptureFormState.hasSubmission && !mockCaptureFormState.isUploading,
    fieldsLocked: mockCaptureFormState.fieldsLocked,
    canCancel: mockCaptureFormState.canCancel,
    cancel: mockCancelUpload,
    handleSubmit: vi.fn(),
    canSubmit: false,
    online: mockCaptureFormState.online,
    displayError: mockCaptureFormState.displayError,
    maxFileSizeLabel: '100 MB',
    buttonText: 'Begin Transcription',
  }),
}))

// Call through to the real hook while counting CaptureModal's own commits.
// SWC exports are non-configurable, so instrument this module at its boundary.
vi.mock('@/lib/recording/useMicTest', async () => {
  const actual = await vi.importActual<typeof import('@/lib/recording/useMicTest')>('@/lib/recording/useMicTest')
  return { ...actual, useMicTest: vi.fn(actual.useMicTest) }
})

vi.mock('@/lib/auth/AuthProvider', async () => (await import('@/__tests__/helpers/auth')).authProviderMock)

function renderModal() {
  return render(
    <TooltipProvider delayDuration={0}>
      <CaptureModal />
    </TooltipProvider>
  )
}

function setMediaRecorder(value: unknown): void {
  Object.defineProperty(window, 'MediaRecorder', {
    configurable: true,
    writable: true,
    value,
  })
  Object.defineProperty(globalThis, 'MediaRecorder', {
    configurable: true,
    writable: true,
    value,
  })
}

function enableFakeRecorder(): void {
  setMediaRecorder(FakeMediaRecorder)
}

function resetModalTestState(): void {
  vi.clearAllMocks()
  vi.useRealTimers()
  __resetForTesting()
  setIdentity({ userId: 'user-1', ready: true })
  setTestAuth({ userId: 'user-1', ready: true })
  mockModalState.isCaptureModalOpen = true
  mockModalState.captureModalIntent = null
  mockCaptureFormState.keyTerms = []
  mockCaptureFormState.online = true
  mockCaptureFormState.displayError = null
  mockCaptureFormState.isUploading = false
  mockCaptureFormState.hasSubmission = false
  mockCaptureFormState.fieldsLocked = false
  mockCaptureFormState.canCancel = false
  mockCaptureFormState.projectId = undefined
  mockCaptureFormState.transcriptionOptions = DEFAULT_TRANSCRIPTION_OPTIONS
  mockCaptureFormState.recordingOptions = null
  mockCaptureFormState.selectedFile = null
  try { window.localStorage.clear() } catch {}
  mockUseProjectsData.mockReturnValue(projectProviderData(captureProjects))
  setMediaRecorder(undefined)
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: originalNavigatorMediaDevices,
  })
  Object.defineProperty(navigator, 'userAgent', {
    configurable: true,
    value: originalUserAgent,
  })
  Object.defineProperty(navigator, 'vendor', {
    configurable: true,
    value: originalVendor,
  })
}

function makeMockStream(options: {
  deviceId?: string | null
  stop?: Mock
} = {}): MediaStream {
  const stop = options.stop ?? vi.fn()
  const track = {
    stop,
    getSettings: () => ({ deviceId: options.deviceId ?? null }),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }

  return {
    getAudioTracks: () => [track],
    getTracks: () => [track],
  } as unknown as MediaStream
}

function setSafariNavigator(): void {
  Object.defineProperty(navigator, 'userAgent', {
    configurable: true,
    value:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
  })
  Object.defineProperty(navigator, 'vendor', {
    configurable: true,
    value: 'Apple Computer, Inc.',
  })
}

describe('CaptureModal', () => {
  beforeEach(() => {
    resetModalTestState()
  })

  test.each(['ticks', 'bytes'] as const)('closed CaptureModal ignores %s without re-rendering', async (change) => {
    enableFakeRecorder()
    mockModalState.isCaptureModalOpen = false
    vi.useFakeTimers()
    const micModule = (await import('@/lib/recording/useMicTest')) as typeof import('@/lib/recording/useMicTest')
    const mic = vi.mocked(micModule.useMicTest)
    try {
      __setSnapshotForTesting({ state: 'recording', startedAt: Date.now(), lastResumeAt: Date.now() })
      const { unmount } = renderModal()
      await act(async () => {})
      // Count the actual CaptureModal hook invocation, not a wrapper or child.
      expect(mic).toHaveBeenCalled()
      const settled = mic.mock.calls.length
      if (change === 'ticks') {
        act(() => { startIntervalIfNeeded() })
        await act(async () => { vi.advanceTimersByTime(3000) })
      } else {
        act(() => { __setSnapshotForTesting({ bytesSoFar: 8192 }) })
        act(() => { __setSnapshotForTesting({ bytesSoFar: 16384 }) })
      }
      expect(mic).toHaveBeenCalledTimes(settled)
      unmount()
    } finally {
      clearIntervalIfRunning()
      vi.useRealTimers()
    }
  })

  test('the file offline failure is shown once', () => {
    mockCaptureFormState.online = false
    mockCaptureFormState.displayError = "You're offline. Reconnect, then retry the upload."
    renderModal()
    expect(screen.getAllByText("You're offline. Reconnect, then retry the upload.")).toHaveLength(1)
  })

  test('failed submission blocks Escape/outside, locks metadata and allows deliberate X abandonment', async () => {
    mockCaptureFormState.hasSubmission = true
    mockCaptureFormState.fieldsLocked = true
    renderModal()
    // Radix registers the outside-pointer listener on its next timer turn.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.pointerDown(document.body)
    expect(mockCloseCaptureModal).not.toHaveBeenCalled()
    expect(screen.getByRole('tab', { name: 'Record Audio' })).toBeDisabled()
    expect(screen.getByLabelText('Title')).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(mockCloseCaptureModal).toHaveBeenCalledTimes(1)
  })

  test('active file transfer exposes only the phase-approved Cancel action', () => {
    mockCaptureFormState.isUploading = true
    mockCaptureFormState.hasSubmission = true
    mockCaptureFormState.canCancel = true
    renderModal()
    expect(screen.getByRole('button', { name: 'Close' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel upload' }))
    expect(mockCancelUpload).toHaveBeenCalledTimes(1)
    expect(mockCloseCaptureModal).not.toHaveBeenCalled()
  })

  test('renders as an accessible dialog and closes when idle', async () => {
    const user = userEventLib.setup()
    renderModal()

    expect(screen.getByRole('dialog', { name: /Capture/i })).toBeInTheDocument()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(mockCloseCaptureModal).toHaveBeenCalledTimes(1)

    const overlay = document.querySelector('[data-slot="dialog-overlay"]')
    expect(overlay).not.toBeNull()

    await user.click(overlay as Element)
    expect(mockCloseCaptureModal).toHaveBeenCalledTimes(2)
  })

  test('the shared close button closes when idle, and names itself in a tooltip', async () => {
    const user = userEventLib.setup()
    renderModal()

    const close = screen.getByRole('button', { name: 'Close' })
    await user.hover(close)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Close')
    await user.click(close)
    expect(mockCloseCaptureModal).toHaveBeenCalledTimes(1)
  })

  test('blocks dismissal while uploading', async () => {
    const user = userEventLib.setup()
    mockCaptureFormState.isUploading = true

    renderModal()

    fireEvent.keyDown(document, { key: 'Escape' })

    const overlay = document.querySelector('[data-slot="dialog-overlay"]')
    expect(overlay).not.toBeNull()

    await user.click(overlay as Element)
    expect(screen.getByRole('button', { name: 'Close' })).toBeDisabled()

    expect(mockCloseCaptureModal).not.toHaveBeenCalled()
  })

  test('restores focus to the opener after closing', () => {
    vi.useFakeTimers()
    mockModalState.isCaptureModalOpen = false

    function Harness() {
      return (
        <TooltipProvider delayDuration={0}>
          <button type="button">Open capture</button>
          <CaptureModal />
        </TooltipProvider>
      )
    }

    const { rerender } = render(<Harness />)

    const openButton = screen.getByRole('button', { name: /open capture/i })
    openButton.focus()
    expect(openButton).toHaveFocus()

    mockModalState.isCaptureModalOpen = true
    mockModalState.captureModalIntent = null
    rerender(<Harness />)

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(mockCloseCaptureModal).toHaveBeenCalledTimes(1)

    mockModalState.isCaptureModalOpen = false
    rerender(<Harness />)

    act(() => {
      vi.runOnlyPendingTimers()
    })

    expect(openButton).toHaveFocus()
    vi.useRealTimers()
  })
})

describe('CaptureModal tabs', () => {
  beforeEach(() => {
    resetModalTestState()
  })

  test('renders both tab triggers with correct accessible names', () => {
    renderModal()

    expect(screen.getByRole('tab', { name: /upload audio/i })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /record audio/i })).toBeInTheDocument()
  })

  test('honors a record-tab open intent and shows its message', () => {
    mockModalState.captureModalIntent = {
      initialTab: 'record',
      message: 'Recording session not found. Please start a new recording.',
    }

    renderModal()

    expect(screen.getByRole('tab', { name: /record audio/i })).toHaveAttribute(
      'data-state',
      'active'
    )
    expect(
      screen.getByText(/recording session not found/i)
    ).toBeInTheDocument()
  })

  test('Record tab disables the Start Recording CTA when the browser cannot record', async () => {
    const user = userEventLib.setup()
    renderModal()

    await user.click(screen.getByRole('tab', { name: /record audio/i }))

    // jsdom has no MediaRecorder, so the codec probe fails and the CTA is
    // disabled with the unsupported-codec message.
    const startButton = screen.getByRole('button', { name: /start recording/i })
    expect(startButton).toBeDisabled()
    expect(startButton).toHaveAttribute(
      'title',
      "Audio recording isn't supported in this browser."
    )
  })

  test('Record tab renders its intended fields', async () => {
    const user = userEventLib.setup()
    renderModal()

    await user.click(screen.getByRole('tab', { name: /record audio/i }))

    // Mic selector + test button
    expect(screen.getByRole('combobox', { name: /microphone input device/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /test microphone/i })).toBeInTheDocument()
    expect(screen.getByRole('meter', { name: /microphone input level/i })).toBeInTheDocument()

    // Shared CaptureDetails / KeyTermsInput fields
    expect(screen.getByLabelText(/^title$/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /advanced/i })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByLabelText(/add key terms for transcription/i)).toBeInTheDocument()
  })

  test('Record tab disables microphone controls while another recording is active', async () => {
    const user = userEventLib.setup()
    enableFakeRecorder()
    act(() => {
      startMock()
    })

    renderModal()
    await user.click(screen.getByRole('tab', { name: /record audio/i }))

    expect(
      screen.getByRole('combobox', { name: /microphone input device/i })
    ).toBeDisabled()
    expect(
      screen.getByRole('button', { name: /test microphone/i })
    ).toBeDisabled()
    expect(
      screen.getByText(
        /a recording is already in progress or waiting to upload\. return to it before starting another\./i
      )
    ).toBeInTheDocument()
  })

  test('Record tab disables controls when another same-browser tab is recording (remote)', async () => {
    const user = userEventLib.setup()
    enableFakeRecorder()

    render(
      <TooltipProvider delayDuration={0}>
        <RemotePresenceProvider value={{ kind: 'lock-only' }}>
          <CaptureModal />
        </RemotePresenceProvider>
      </TooltipProvider>
    )
    await user.click(screen.getByRole('tab', { name: /record audio/i }))

    expect(
      screen.getByRole('combobox', { name: /microphone input device/i })
    ).toBeDisabled()
    expect(
      screen.getByRole('button', { name: /test microphone/i })
    ).toBeDisabled()
    expect(
      screen.getByText(
        /a recording is already in progress in another tab\. return to that tab to continue\./i
      )
    ).toBeInTheDocument()
  })

  test('Record tab disables microphone controls while a recording upload can be retried', async () => {
    const user = userEventLib.setup()
    enableFakeRecorder()
    act(() => {
      __setSnapshotForTesting({
        state: 'error',
        errorMessage: 'Upload failed',
        canRetryUpload: true,
      })
    })

    renderModal()
    await user.click(screen.getByRole('tab', { name: /record audio/i }))

    expect(
      screen.getByRole('combobox', { name: /microphone input device/i })
    ).toBeDisabled()
    expect(
      screen.getByRole('button', { name: /test microphone/i })
    ).toBeDisabled()
    expect(
      screen.getByText(
        /a recording is already in progress or waiting to upload\. return to it before starting another\./i
      )
    ).toBeInTheDocument()
  })

  test('Record tab shows the immediate microphone failure reason on start', async () => {
    const user = userEventLib.setup()
    enableFakeRecorder()
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockRejectedValue(
          Object.assign(new Error('missing mic'), { name: 'NotFoundError' })
        ),
      },
    })

    renderModal()
    await user.click(screen.getByRole('tab', { name: /record audio/i }))
    await user.click(screen.getByRole('button', { name: /start recording/i }))

    expect(
      await screen.findAllByText('No microphone was found.')
    ).not.toHaveLength(0)
  })

  test('records the project intent when capture starts from a project', async () => {
    const user = userEventLib.setup()
    enableFakeRecorder()
    mockModalState.captureModalIntent = {
      initialTab: 'record',
      projectId: 'project-1',
    }
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue(makeMockStream({ deviceId: 'mic-1' })),
        enumerateDevices: vi.fn().mockResolvedValue([]),
      },
    })

    renderModal()
    await user.click(screen.getByRole('button', { name: /start recording/i }))

    await waitFor(() => expect(getSnapshot().state).toBe('recording'))
    expect(getSnapshot().projectId).toBe('project-1')
  })

  test.each([
    ['another project', 'project-2'],
    ['Unfiled', null],
  ])('records into the project the user picked (%s) over the intent', async (_label, picked) => {
    const user = userEventLib.setup()
    enableFakeRecorder()
    mockModalState.captureModalIntent = { initialTab: 'record', projectId: 'project-1' }
    mockCaptureFormState.projectId = picked
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue(makeMockStream({ deviceId: 'mic-1' })),
        enumerateDevices: vi.fn().mockResolvedValue([]),
      },
    })

    renderModal()
    await user.click(screen.getByRole('button', { name: /start recording/i }))

    await waitFor(() => expect(getSnapshot().state).toBe('recording'))
    expect(getSnapshot().projectId).toBe(picked)
  })

  test('records with the microphone picked from the menu', async () => {
    const user = userEventLib.setup()
    enableFakeRecorder()
    mockModalState.captureModalIntent = { initialTab: 'record' }
    // As browsers do: the microphone asked for, or the computer's own.
    const getUserMedia = vi.fn(async ({ audio }: { audio: MediaTrackConstraints }) =>
      makeMockStream({ deviceId: (audio.deviceId as { exact: string } | undefined)?.exact ?? 'built-in' }))
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia,
        enumerateDevices: vi.fn().mockResolvedValue([
          { kind: 'audioinput', deviceId: 'built-in', label: 'Built-in microphone' },
          { kind: 'audioinput', deviceId: 'desk', label: 'Desk microphone' },
        ]),
      },
    })

    renderModal()
    await user.click(screen.getByRole('button', { name: /test microphone/i }))
    const menu = screen.getByRole('combobox', { name: /microphone input device/i })
    await waitFor(() => expect(menu).toHaveTextContent('Built-in microphone'))
    await user.click(menu)
    await user.click(await screen.findByRole('option', { name: 'Desk microphone' }))
    await waitFor(() => expect(menu).toHaveTextContent('Desk microphone'))
    await user.click(screen.getByRole('button', { name: /start recording/i }))
    await waitFor(() => expect(getSnapshot().state).toBe('recording'))

    const inUse = await getUserMedia.mock.results.at(-1)!.value
    expect(inUse.getAudioTracks()[0].getSettings().deviceId).toBe('desk')
  })

  test('locks the transcript details while a recording is starting', async () => {
    const user = userEventLib.setup()
    enableFakeRecorder()
    mockModalState.captureModalIntent = { initialTab: 'record' }
    let resolveMicRequest: ((stream: MediaStream) => void) | undefined
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn(
          () =>
            new Promise<MediaStream>((resolve) => {
              resolveMicRequest = resolve
            })
        ),
        enumerateDevices: vi.fn().mockResolvedValue([]),
      },
    })

    renderModal()
    expect(screen.getByLabelText(/^title$/i)).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Project Unfiled' })).toBeEnabled()

    await user.click(screen.getByRole('button', { name: /start recording/i }))

    expect(screen.getByLabelText(/^title$/i)).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Project Unfiled' })).toBeDisabled()
    expect(screen.getByLabelText(/add key terms for transcription/i)).toBeDisabled()

    await act(async () => {
      resolveMicRequest?.(makeMockStream({ deviceId: 'mic-1' }))
    })
    await waitFor(() => expect(getSnapshot().state).toBe('recording'))
  })

  test('Record tab disables Start Recording while a microphone request is pending', async () => {
    const user = userEventLib.setup()
    enableFakeRecorder()
    let resolveMicRequest: ((stream: MediaStream) => void) | undefined
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn(
          () =>
            new Promise<MediaStream>((resolve) => {
              resolveMicRequest = resolve
            })
        ),
      },
    })

    renderModal()
    await user.click(screen.getByRole('tab', { name: /record audio/i }))
    await user.click(screen.getByRole('button', { name: /test microphone/i }))

    const startButton = screen.getByRole('button', { name: /start recording/i })
    expect(startButton).toBeDisabled()
    expect(startButton).toHaveAttribute('title', 'Requesting microphone…')

    await act(async () => {
      resolveMicRequest?.({
        getAudioTracks: () => [],
        getTracks: () => [],
      } as unknown as MediaStream)
    })
  })

  test('closing the modal stops a microphone request that resolves afterward', async () => {
    const user = userEventLib.setup()
    enableFakeRecorder()
    const stop = vi.fn()
    let resolveMicRequest: ((stream: MediaStream) => void) | undefined
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn(
          () =>
            new Promise<MediaStream>((resolve) => {
              resolveMicRequest = resolve
            })
        ),
      },
    })

    const { rerender } = renderModal()
    await user.click(screen.getByRole('tab', { name: /record audio/i }))
    await user.click(screen.getByRole('button', { name: /test microphone/i }))

    mockModalState.isCaptureModalOpen = false
    rerender(
      <TooltipProvider delayDuration={0}>
        <CaptureModal />
      </TooltipProvider>
    )

    await act(async () => {
      resolveMicRequest?.({
        getAudioTracks: () => [],
        getTracks: () => [{ stop }],
      } as unknown as MediaStream)
    })

    expect(stop).toHaveBeenCalledTimes(1)
  })

  test('closing the modal cancels a microphone request during device enumeration', async () => {
    const user = userEventLib.setup()
    enableFakeRecorder()
    const stop = vi.fn()
    let resolveEnumeration: ((devices: MediaDeviceInfo[]) => void) | undefined
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue({
          getAudioTracks: () => [
            {
              getSettings: () => ({ deviceId: 'mic-1' }),
            },
          ],
          getTracks: () => [{ stop }],
        } as unknown as MediaStream),
        enumerateDevices: vi.fn(
          () =>
            new Promise<MediaDeviceInfo[]>((resolve) => {
              resolveEnumeration = resolve
            })
        ),
      },
    })

    const { rerender } = renderModal()
    await user.click(screen.getByRole('tab', { name: /record audio/i }))
    await user.click(screen.getByRole('button', { name: /start recording/i }))

    mockModalState.isCaptureModalOpen = false
    rerender(
      <TooltipProvider delayDuration={0}>
        <CaptureModal />
      </TooltipProvider>
    )

    await act(async () => {
      resolveEnumeration?.([])
    })

    expect(stop).toHaveBeenCalledTimes(1)
  })

  test('Safari prewarms a freshly acquired mic before recording starts', async () => {
    const user = userEventLib.setup()
    enableFakeRecorder()
    setSafariNavigator()
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue(makeMockStream({ deviceId: 'mic-1' })),
      },
    })

    renderModal()
    await user.click(screen.getByRole('tab', { name: /record audio/i }))
    vi.useFakeTimers()
    fireEvent.click(screen.getByRole('button', { name: /start recording/i }))

    expect(await screen.findAllByText('Preparing microphone…')).not.toHaveLength(0)
    expect(getSnapshot().state).toBe('idle')

    await act(async () => {
      vi.advanceTimersByTime(3999)
    })

    expect(getSnapshot().state).toBe('idle')

    await act(async () => {
      vi.advanceTimersByTime(1)
    })

    expect(getSnapshot().state).toBe('recording')
    expect(mockCloseCaptureModal).toHaveBeenCalledTimes(1)
  })

  test('closing the modal during Safari prewarm stops the fresh mic stream', async () => {
    const user = userEventLib.setup()
    enableFakeRecorder()
    setSafariNavigator()
    const stop = vi.fn()
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue(
          makeMockStream({ deviceId: 'mic-1', stop })
        ),
      },
    })

    const { rerender } = renderModal()
    await user.click(screen.getByRole('tab', { name: /record audio/i }))
    vi.useFakeTimers()
    fireEvent.click(screen.getByRole('button', { name: /start recording/i }))

    expect(await screen.findAllByText('Preparing microphone…')).not.toHaveLength(0)

    mockModalState.isCaptureModalOpen = false
    rerender(
      <TooltipProvider delayDuration={0}>
        <CaptureModal />
      </TooltipProvider>
    )

    expect(stop).toHaveBeenCalledTimes(1)
    expect(getSnapshot().state).toBe('idle')
  })

  test('Safari shows microphone preparation when testing a fresh mic stream', async () => {
    const user = userEventLib.setup()
    enableFakeRecorder()
    setSafariNavigator()
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue(makeMockStream({ deviceId: 'mic-1' })),
      },
    })

    renderModal()
    await user.click(screen.getByRole('tab', { name: /record audio/i }))
    vi.useFakeTimers()
    fireEvent.click(screen.getByRole('button', { name: /test microphone/i }))

    expect(await screen.findAllByText('Preparing microphone…')).not.toHaveLength(0)

    await act(async () => {
      vi.advanceTimersByTime(4000)
    })

    expect(screen.queryByText('Preparing microphone…')).not.toBeInTheDocument()
    expect(getSnapshot().state).toBe('idle')
  })

  test('Safari waits only the remaining mic warmup when recording after a quick test', async () => {
    const user = userEventLib.setup()
    enableFakeRecorder()
    setSafariNavigator()
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue(makeMockStream({ deviceId: 'mic-1' })),
      },
    })

    renderModal()
    await user.click(screen.getByRole('tab', { name: /record audio/i }))
    vi.useFakeTimers()
    fireEvent.click(screen.getByRole('button', { name: /test microphone/i }))
    expect(await screen.findAllByText('Preparing microphone…')).not.toHaveLength(0)

    await act(async () => {
      vi.advanceTimersByTime(1000)
    })

    fireEvent.click(screen.getByRole('button', { name: /start recording/i }))

    await act(async () => {
      vi.advanceTimersByTime(2999)
    })

    expect(getSnapshot().state).toBe('idle')

    await act(async () => {
      vi.advanceTimersByTime(1)
    })

    expect(getSnapshot().state).toBe('recording')
    expect(mockCloseCaptureModal).toHaveBeenCalledTimes(1)
  })

  test('Safari uses a fully warmed tested mic stream without another prewarm delay', async () => {
    const user = userEventLib.setup()
    enableFakeRecorder()
    setSafariNavigator()
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue(makeMockStream({ deviceId: 'mic-1' })),
      },
    })

    renderModal()
    await user.click(screen.getByRole('tab', { name: /record audio/i }))
    vi.useFakeTimers()
    fireEvent.click(screen.getByRole('button', { name: /test microphone/i }))

    expect(await screen.findAllByText('Preparing microphone…')).not.toHaveLength(0)

    await act(async () => {
      vi.advanceTimersByTime(4000)
    })

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /start recording/i }))
    })

    expect(screen.queryByText('Preparing microphone…')).not.toBeInTheDocument()
    expect(getSnapshot().state).toBe('recording')
    expect(mockCloseCaptureModal).toHaveBeenCalledTimes(1)
  })

  test('switching back to Upload restores the Begin Transcription CTA', async () => {
    const user = userEventLib.setup()
    renderModal()

    await user.click(screen.getByRole('tab', { name: /record audio/i }))
    expect(screen.getByRole('button', { name: /start recording/i })).toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: /upload audio/i }))

    const submitButton = screen.getByRole('button', { name: /begin transcription/i })
    expect(submitButton).toBeInTheDocument()
    expect(submitButton).toHaveAttribute('title', 'Select a file to continue')
  })

  test('keeps upload progress visible and tabs locked while uploading', async () => {
    const user = userEventLib.setup()
    mockCaptureFormState.isUploading = true
    renderModal()

    const uploadTab = screen.getByRole('tab', { name: /upload audio/i })
    const recordTab = screen.getByRole('tab', { name: /record audio/i })

    expect(uploadTab).toBeDisabled()
    expect(recordTab).toBeDisabled()

    await user.click(recordTab)

    expect(uploadTab).toHaveAttribute('data-state', 'active')
    expect(recordTab).toHaveAttribute('data-state', 'inactive')
    expect(screen.getByRole('button', { name: /begin transcription/i })).toBeInTheDocument()
  })

  test('remembers the last-used tab across close and reopen', async () => {
    const user = userEventLib.setup()

    function Harness() {
      return (
        <TooltipProvider delayDuration={0}>
          <CaptureModal />
        </TooltipProvider>
      )
    }

    const { rerender } = render(<Harness />)

    // Switch to Record tab
    await user.click(screen.getByRole('tab', { name: /record audio/i }))
    expect(screen.getByRole('tab', { name: /record audio/i })).toHaveAttribute('data-state', 'active')

    // Close the modal (simulating the global modal being toggled off)
    mockModalState.isCaptureModalOpen = false
    rerender(<Harness />)
    expect(screen.queryByRole('dialog', { name: /Capture/i })).not.toBeInTheDocument()

    // Reopen — modal is still mounted at root, so tab state should persist
    mockModalState.isCaptureModalOpen = true
    rerender(<Harness />)

    expect(screen.getByRole('tab', { name: /record audio/i })).toHaveAttribute('data-state', 'active')
    expect(screen.getByRole('tab', { name: /upload audio/i })).toHaveAttribute('data-state', 'inactive')
  })
})

describe('CaptureModal project field', () => {
  beforeEach(() => {
    resetModalTestState()
  })

  test('shows Unfiled when opened from outside a project', () => {
    renderModal()
    expect(screen.getByRole('button', { name: 'Project Unfiled' })).toBeEnabled()
  })

  test('sits between Title and Key terms', () => {
    renderModal()
    const title = screen.getByLabelText(/^title$/i)
    const project = screen.getByRole('button', { name: 'Project Unfiled' })
    const keyTerms = screen.getByRole('textbox', { name: 'Add key terms for transcription' })
    expect(title.compareDocumentPosition(project) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(project.compareDocumentPosition(keyTerms) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  test('shows the project path, and keeps it when switching tabs', async () => {
    const user = userEventLib.setup()
    mockModalState.captureModalIntent = { projectId: 'project-2' }
    renderModal()

    expect(screen.getByRole('button', { name: 'Project Clients / Acme' })).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: /record audio/i }))
    expect(screen.getByRole('button', { name: 'Project Clients / Acme' })).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: /upload audio/i }))
    expect(screen.getByRole('button', { name: 'Project Clients / Acme' })).toBeInTheDocument()
  })

  test('picks a destination from the project tree and closes it', async () => {
    const user = userEventLib.setup()
    renderModal()

    await user.click(screen.getByRole('button', { name: 'Project Unfiled' }))
    expect(screen.getByRole('dialog', { name: 'Project' })).toBeInTheDocument()
    expect(screen.getByRole('tree', { name: 'Project destinations' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Search projects' })).toHaveFocus()

    await user.click(screen.getByRole('treeitem', { name: 'Clients' }))

    expect(mockSetProjectId).toHaveBeenCalledWith('project-1')
    await waitFor(() =>
      expect(screen.queryByRole('tree', { name: 'Project destinations' })).not.toBeInTheDocument()
    )
  })

  test('Escape closes the project tree without closing the dialog', async () => {
    const user = userEventLib.setup()
    renderModal()

    await user.click(screen.getByRole('button', { name: 'Project Unfiled' }))
    await user.keyboard('{Escape}')

    await waitFor(() =>
      expect(screen.queryByRole('tree', { name: 'Project destinations' })).not.toBeInTheDocument()
    )
    expect(mockCloseCaptureModal).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Project Unfiled' })).toHaveFocus()
  })

  test('waits for projects to load', () => {
    mockUseProjectsData.mockReturnValue({ ...projectProviderData([]), projectsLoading: true })
    renderModal()
    expect(screen.getByRole('button', { name: 'Project Loading projects…' })).toBeDisabled()
  })

  test('offers a retry when projects failed to load', async () => {
    const user = userEventLib.setup()
    const data = { ...projectProviderData([]), projectError: new Error('offline') }
    mockUseProjectsData.mockReturnValue(data)
    mockModalState.captureModalIntent = { projectId: 'project-1' }
    renderModal()

    expect(screen.getByRole('button', { name: "Project Couldn't load projects" })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(data.refetchProjects).toHaveBeenCalledTimes(1)
  })

  test('locks while uploading', () => {
    mockCaptureFormState.isUploading = true
    renderModal()
    expect(screen.getByRole('button', { name: 'Project Unfiled' })).toBeDisabled()
  })
})

describe('CaptureModal advanced options', () => {
  beforeEach(() => {
    resetModalTestState()
  })

  function startableMic() {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue(makeMockStream({ deviceId: 'mic-1' })),
        enumerateDevices: vi.fn().mockResolvedValue([]),
      },
    })
  }

  test('starts collapsed, with the options summed up on its row', () => {
    mockCaptureFormState.transcriptionOptions = {
      engine: 'deepgram',
      language: 'es',
      detect_speakers: false,
      keep_filler_words: true,
      mask_profanity: true,
    }
    renderModal()

    const trigger = screen.getByRole('button', { name: /advanced/i })
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    expect(trigger).toHaveTextContent('Deepgram Nova-3 · Spanish · speakers off · profanity masked')
    expect(screen.queryByRole('switch', { name: 'Detect speakers' })).not.toBeInTheDocument()
  })

  test('opens to the language and the three switches, set to the form state', async () => {
    const user = userEventLib.setup()
    renderModal()

    await user.click(screen.getByRole('button', { name: /advanced/i }))

    expect(screen.getByRole('combobox', { name: 'Engine' })).toHaveTextContent('Deepgram Nova-3')
    expect(screen.getByRole('combobox', { name: 'Language' })).toHaveTextContent('English')
    expect(screen.getByRole('switch', { name: 'Detect speakers' })).toBeChecked()
    expect(screen.getByRole('switch', { name: 'Keep filler words' })).toBeChecked()
    expect(screen.getByRole('switch', { name: 'Mask profanity' })).not.toBeChecked()
  })

  test('a switch hands the whole changed options to the form', async () => {
    const user = userEventLib.setup()
    renderModal()

    await user.click(screen.getByRole('button', { name: /advanced/i }))
    await user.click(screen.getByRole('switch', { name: 'Mask profanity' }))

    expect(mockSetTranscriptionOptions).toHaveBeenCalledWith({
      ...DEFAULT_TRANSCRIPTION_OPTIONS,
      mask_profanity: true,
    })
  })

  test('filler words are English only', async () => {
    const user = userEventLib.setup()
    mockCaptureFormState.transcriptionOptions = { ...DEFAULT_TRANSCRIPTION_OPTIONS, language: 'fr' }
    renderModal()

    await user.click(screen.getByRole('button', { name: /advanced/i }))

    const fillers = screen.getByRole('switch', { name: 'Keep filler words' })
    expect(fillers).toBeDisabled()
    expect(fillers).not.toBeChecked()
    expect(screen.getByText('English only')).toBeInTheDocument()
  })

  test('choosing an engine hands the whole changed options to the form', async () => {
    const user = userEventLib.setup()
    renderModal()

    await user.click(screen.getByRole('button', { name: /advanced/i }))
    await user.click(screen.getByRole('combobox', { name: 'Engine' }))
    await user.click(await screen.findByRole('option', { name: 'Soniox v6' }))

    expect(mockSetTranscriptionOptions).toHaveBeenCalledWith({ ...DEFAULT_TRANSCRIPTION_OPTIONS, engine: 'soniox' })
  })

  test('choosing a model that lacks the language moves to English', async () => {
    const user = userEventLib.setup()
    mockCaptureFormState.transcriptionOptions = { ...DEFAULT_TRANSCRIPTION_OPTIONS, language: 'fr' }
    renderModal()

    await user.click(screen.getByRole('button', { name: /advanced/i }))
    await user.click(screen.getByRole('combobox', { name: 'Engine' }))
    await user.click(await screen.findByRole('option', { name: 'Deepgram Nova-3 Medical' }))

    expect(mockSetTranscriptionOptions).toHaveBeenCalledWith({ ...DEFAULT_TRANSCRIPTION_OPTIONS, model: 'nova-3-medical', language: 'en' })
  })

  test('leaving a model for its engine lets the model go', async () => {
    const user = userEventLib.setup()
    mockCaptureFormState.transcriptionOptions = { ...DEFAULT_TRANSCRIPTION_OPTIONS, model: 'whisper-large' }
    renderModal()

    await user.click(screen.getByRole('button', { name: /advanced/i }))
    await user.click(screen.getByRole('combobox', { name: 'Engine' }))
    await user.click(await screen.findByRole('option', { name: 'Deepgram Nova-3' }))

    expect(mockSetTranscriptionOptions).toHaveBeenCalledWith(DEFAULT_TRANSCRIPTION_OPTIONS)
  })

  test('Pharma offers only English and says so', async () => {
    const user = userEventLib.setup()
    mockCaptureFormState.transcriptionOptions = { ...DEFAULT_TRANSCRIPTION_OPTIONS, model: 'nova-3-pharma' }
    renderModal()

    await user.click(screen.getByRole('button', { name: /advanced/i }))
    expect(screen.getByText('Nova-3 Pharma works only in English.')).toBeInTheDocument()
    await user.click(screen.getByRole('combobox', { name: 'Language' }))
    expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual(['English'])
  })

  test('with Universal-2, key terms say how many are over its limit', () => {
    mockCaptureFormState.transcriptionOptions = { ...DEFAULT_TRANSCRIPTION_OPTIONS, engine: 'assemblyai', model: 'universal-2' }
    mockCaptureFormState.keyTerms = Array.from({ length: 68 }, (_, i) => `Name${i} of Place`)
    renderModal()

    expect(screen.getByText("Universal-2 takes 200 words of key terms in all, so the last 2 won't be used.")).toBeInTheDocument()
  })

  test('with ElevenLabs, the key terms it can\'t take are named', () => {
    mockCaptureFormState.transcriptionOptions = { ...DEFAULT_TRANSCRIPTION_OPTIONS, engine: 'elevenlabs' }
    mockCaptureFormState.keyTerms = ['Harbourlight', 'Smith [Ltd]', 'one two three four five six']
    renderModal()

    expect(screen.getByText('ElevenLabs can\'t use "Smith [Ltd]" and "one two three four five six". It takes terms of up to 5 words and 50 characters, without < > { } [ ] \\')).toBeInTheDocument()
  })

  test('with ElevenLabs, many key terms it can\'t take are named up to five, and the rest counted', () => {
    mockCaptureFormState.transcriptionOptions = { ...DEFAULT_TRANSCRIPTION_OPTIONS, engine: 'elevenlabs' }
    mockCaptureFormState.keyTerms = Array.from({ length: 8 }, (_, i) => `[${i}]`)
    renderModal()

    expect(screen.getByText(/^ElevenLabs can't use "\[0\]", "\[1\]", "\[2\]", "\[3\]", "\[4\]" and 3 more\./)).toBeInTheDocument()
  })

  test.each([
    ['en', 'Keep "um", "uh" and false starts like "I, I mean"', true],
    ['ja', 'Always kept in Japanese with ElevenLabs', false],
  ] as const)('with ElevenLabs in %s, filler words say what the choice does', async (language, hint, choice) => {
    const user = userEventLib.setup()
    mockCaptureFormState.transcriptionOptions = { ...DEFAULT_TRANSCRIPTION_OPTIONS, engine: 'elevenlabs', language, keep_filler_words: false }
    renderModal()

    await user.click(screen.getByRole('button', { name: /advanced/i }))
    expect(screen.getByText(hint)).toBeInTheDocument()
    const fillers = screen.getByRole('switch', { name: 'Keep filler words' })
    if (choice) expect(fillers).toBeEnabled()
    else expect(fillers).toBeDisabled()
    expect(fillers.getAttribute('aria-checked')).toBe(String(!choice))
    expect(screen.getByText('Not available with ElevenLabs')).toBeInTheDocument()
  })

  test('with Whisper, speakers and key terms say they are of no use', async () => {
    const user = userEventLib.setup()
    mockCaptureFormState.transcriptionOptions = { ...DEFAULT_TRANSCRIPTION_OPTIONS, model: 'whisper-large' }
    renderModal()

    expect(screen.getByText("Whisper Large can't use key terms, so these won't be used.")).toBeInTheDocument()
    const trigger = screen.getByRole('button', { name: /advanced/i })
    expect(trigger).toHaveTextContent('Deepgram Whisper Large · English · speakers off')

    await user.click(trigger)
    const speakers = screen.getByRole('switch', { name: 'Detect speakers' })
    expect(speakers).toBeDisabled()
    expect(speakers).not.toBeChecked()
    expect(screen.getAllByText('Not available with Whisper Large')).toHaveLength(3)
  })

  test('with Soniox, filler words and profanity masking are greyed out and say why, keeping their settings', async () => {
    const user = userEventLib.setup()
    mockCaptureFormState.transcriptionOptions = {
      ...DEFAULT_TRANSCRIPTION_OPTIONS,
      engine: 'soniox',
      keep_filler_words: true,
      mask_profanity: true,
    }
    renderModal()

    const trigger = screen.getByRole('button', { name: /advanced/i })
    expect(trigger).toHaveTextContent('Soniox v6 · English · speakers on')
    expect(trigger).not.toHaveTextContent('profanity masked')

    await user.click(trigger)

    for (const name of ['Keep filler words', 'Mask profanity']) {
      const option = screen.getByRole('switch', { name })
      expect(option).toBeDisabled()
      expect(option).not.toBeChecked()
    }
    expect(screen.getAllByText('Not available with Soniox')).toHaveLength(2)
    expect(mockSetTranscriptionOptions).not.toHaveBeenCalled()
  })

  test('with AssemblyAI, filler words are locked on and say so, and profanity masking stays a choice', async () => {
    const user = userEventLib.setup()
    mockCaptureFormState.transcriptionOptions = {
      ...DEFAULT_TRANSCRIPTION_OPTIONS,
      engine: 'assemblyai',
      keep_filler_words: false,
      mask_profanity: true,
    }
    renderModal()

    const trigger = screen.getByRole('button', { name: /advanced/i })
    expect(trigger).toHaveTextContent('AssemblyAI STT-3.7 · English · speakers on · profanity masked')
    expect(trigger).not.toHaveTextContent('no um/uh')

    await user.click(trigger)

    const fillers = screen.getByRole('switch', { name: 'Keep filler words' })
    expect(fillers).toBeDisabled()
    expect(fillers).toBeChecked()
    expect(screen.getByText('Always kept with AssemblyAI')).toBeInTheDocument()
    const profanity = screen.getByRole('switch', { name: 'Mask profanity' })
    expect(profanity).toBeEnabled()
    expect(profanity).toBeChecked()
  })

  test('with AssemblyAI in Russian, profanity masking is greyed out and says why', async () => {
    const user = userEventLib.setup()
    mockCaptureFormState.transcriptionOptions = {
      ...DEFAULT_TRANSCRIPTION_OPTIONS,
      engine: 'assemblyai',
      language: 'ru',
      mask_profanity: true,
    }
    renderModal()

    await user.click(screen.getByRole('button', { name: /advanced/i }))

    const profanity = screen.getByRole('switch', { name: 'Mask profanity' })
    expect(profanity).toBeDisabled()
    expect(profanity).not.toBeChecked()
    expect(screen.getByText('Not available with AssemblyAI')).toBeInTheDocument()
  })

  test('with AssemblyAI, mixed languages say which ones it follows', async () => {
    const user = userEventLib.setup()
    mockCaptureFormState.transcriptionOptions = { ...DEFAULT_TRANSCRIPTION_OPTIONS, engine: 'assemblyai', language: 'multi' }
    renderModal()

    await user.click(screen.getByRole('button', { name: /advanced/i }))

    expect(screen.getByText(/Japanese, Hindi and Russian\./)).toBeInTheDocument()
  })

  test('with Melia, a key term with too long a word is named', () => {
    mockCaptureFormState.transcriptionOptions = { ...DEFAULT_TRANSCRIPTION_OPTIONS, engine: 'speechmatics', model: 'melia-1', language: 'multi' }
    mockCaptureFormState.keyTerms = ['Harbourlight', 'x'.repeat(33)]
    renderModal()

    expect(screen.getByText(`Melia 1 can't use "${'x'.repeat(33)}". It takes words of up to 32 characters.`)).toBeInTheDocument()
  })

  test('Speechmatics can be picked for an upload, and Melia comes with mixed languages', async () => {
    const user = userEventLib.setup()
    renderModal()

    await user.click(screen.getByRole('button', { name: /advanced/i }))
    expect(screen.queryByText(/uploads only/)).not.toBeInTheDocument()
    await user.click(screen.getByRole('combobox', { name: 'Engine' }))
    await user.click(await screen.findByRole('option', { name: 'Speechmatics Melia 1' }))

    expect(mockSetTranscriptionOptions).toHaveBeenCalledWith({
      ...DEFAULT_TRANSCRIPTION_OPTIONS, engine: 'speechmatics', model: 'melia-1', language: 'multi',
    })
  })

  test.each([
    ['call.webm', /^Speechmatics can't read WebM files\./],
    ['clip.avi', /^Speechmatics can't read AVI files\./],
    ['interview.mov', null],
  ])('an upload of %s with Speechmatics says beforehand whether it may not be read', (name, hint) => {
    mockCaptureFormState.transcriptionOptions = { ...DEFAULT_TRANSCRIPTION_OPTIONS, engine: 'speechmatics' }
    mockCaptureFormState.selectedFile = new File(['x'], name)
    renderModal()

    if (hint) expect(screen.getByRole('status')).toHaveTextContent(hint)
    else expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  test('for a recording, Speechmatics is greyed out and the dialog says why', async () => {
    const user = userEventLib.setup()
    mockModalState.captureModalIntent = { initialTab: 'record' }
    renderModal()

    await user.click(screen.getByRole('button', { name: /advanced/i }))
    expect(screen.getByText("Speechmatics can't read what most browsers record, so it is for uploads only.")).toBeInTheDocument()
    await user.click(screen.getByRole('combobox', { name: 'Engine' }))
    const greyed = (await screen.findAllByRole('option')).filter((option) => option.getAttribute('aria-disabled') === 'true')
    expect(greyed.map((option) => option.textContent)).toEqual(['Speechmatics Enhanced', 'Speechmatics Melia 1'])
  })

  test('a recording after an upload with Speechmatics says what it will use instead, uses it, and keeps the upload choice', async () => {
    const user = userEventLib.setup()
    enableFakeRecorder()
    startableMic()
    const upload = { ...DEFAULT_TRANSCRIPTION_OPTIONS, engine: 'speechmatics' as const }
    const recording = { ...DEFAULT_TRANSCRIPTION_OPTIONS, engine: 'soniox' as const }
    window.localStorage.setItem('capture.transcriptionOptions', JSON.stringify(upload))
    mockCaptureFormState.transcriptionOptions = upload
    mockCaptureFormState.recordingOptions = recording
    mockModalState.captureModalIntent = { initialTab: 'record' }
    renderModal()

    // Said while Advanced is still closed.
    expect(screen.getByText(/it is for uploads only\. This recording will use Soniox v6\./)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /start recording/i }))

    await waitFor(() => expect(getSnapshot().state).toBe('recording'))
    expect(getSnapshot().transcriptionOptions).toEqual(recording)
    expect(JSON.parse(window.localStorage.getItem('capture.transcriptionOptions') ?? 'null')).toEqual(upload)
    expect(JSON.parse(window.localStorage.getItem('capture.recordingOptions') ?? 'null')).toEqual(recording)
  })

  test('locks while uploading', async () => {
    const user = userEventLib.setup()
    mockCaptureFormState.isUploading = true
    renderModal()

    await user.click(screen.getByRole('button', { name: /advanced/i }))

    expect(screen.getByRole('switch', { name: 'Detect speakers' })).toBeDisabled()
    expect(screen.getByRole('combobox', { name: 'Language' })).toBeDisabled()
    expect(screen.getByRole('combobox', { name: 'Engine' })).toBeDisabled()
  })

  test('a recording starts with the options and saves them for next time', async () => {
    const user = userEventLib.setup()
    enableFakeRecorder()
    startableMic()
    const chosen = { ...DEFAULT_TRANSCRIPTION_OPTIONS, language: 'de' as const, detect_speakers: false }
    mockCaptureFormState.transcriptionOptions = chosen
    mockModalState.captureModalIntent = { initialTab: 'record' }
    renderModal()

    await user.click(screen.getByRole('button', { name: /start recording/i }))

    await waitFor(() => expect(getSnapshot().state).toBe('recording'))
    expect(getSnapshot().transcriptionOptions).toEqual(chosen)
    expect(JSON.parse(window.localStorage.getItem('capture.transcriptionOptions') ?? 'null')).toEqual(chosen)
  })

  test('a recording that fails to start saves nothing', async () => {
    const user = userEventLib.setup()
    enableFakeRecorder()
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockRejectedValue(
          Object.assign(new Error('missing mic'), { name: 'NotFoundError' })
        ),
      },
    })
    mockCaptureFormState.transcriptionOptions = { ...DEFAULT_TRANSCRIPTION_OPTIONS, mask_profanity: true }
    mockModalState.captureModalIntent = { initialTab: 'record' }
    renderModal()

    await user.click(screen.getByRole('button', { name: /start recording/i }))

    expect(await screen.findAllByText('No microphone was found.')).not.toHaveLength(0)
    expect(window.localStorage.getItem('capture.transcriptionOptions')).toBeNull()
  })
})
