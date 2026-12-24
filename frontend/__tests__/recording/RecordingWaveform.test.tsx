import { afterEach, beforeEach, describe, expect, type MockInstance, test, vi } from 'vitest'
import React from 'react'
import { act, render, screen } from '@testing-library/react'
import RecordingWaveform from '@/components/RecordingSession/RecordingWaveform'
import { __resetForTesting, attachAndStart } from '@/lib/recording/session'
import { forceState, startMock } from '@/lib/recording/sessionDev'
import {
  createFakeStream,
  installMediaRecorderMock,
} from '@/__mocks__/MediaRecorder'
import { setIdentity } from '@/lib/recording/sessionIdentity'
import { DEFAULT_TRANSCRIPTION_OPTIONS } from '@/contracts/transcription-options'

// The real vendored LiveAudioVisualizer builds an AudioContext/AnalyserNode and
// draws to a canvas, neither of which works in jsdom. Stub it with a canvas the
// tests can detect so we can assert which branch RecordingWaveform chose.
vi.mock('@/components/RecordingSession/LiveAudioVisualizer', () => ({
  LiveAudioVisualizer: () => <canvas data-testid="live-audio-visualizer" />,
}))

const CODEC = { mime: 'audio/webm', extension: 'webm' as const }

async function attachLiveRecorder(): Promise<void> {
  await attachAndStart({
    stream: createFakeStream(),
    codec: CODEC,
    title: 't',
    keyTerms: [],
    transcriptionOptions: DEFAULT_TRANSCRIPTION_OPTIONS,
    projectId: null,
    deviceId: null,
    maxBytes: 1024 * 1024,
  })
}

describe('RecordingWaveform', () => {
  let widthSpy: MockInstance

  beforeEach(() => {
    __resetForTesting()
    installMediaRecorderMock()
    setIdentity({ userId: 'user-123', ready: true })
    // jsdom reports clientWidth as 0; the live path needs a measured width.
    widthSpy = vi
      .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
      .mockReturnValue(600)
    ;(window as unknown as { AudioContext?: unknown }).AudioContext = class {}
  })

  afterEach(() => {
    widthSpy.mockRestore()
    delete (window as unknown as { AudioContext?: unknown }).AudioContext
  })

  test('falls back to the animated mock when there is no live recorder', () => {
    act(() => {
      startMock({ title: 't' }) // recording state, but no real recorder attached
    })
    render(<RecordingWaveform />)
    expect(screen.getByTestId('recording-waveform-mock')).toBeInTheDocument()
    expect(screen.queryByTestId('live-audio-visualizer')).not.toBeInTheDocument()
  })

  test('renders the live visualizer while recording with a real recorder', async () => {
    await act(async () => {
      await attachLiveRecorder()
    })
    render(<RecordingWaveform />)
    expect(screen.getByTestId('live-audio-visualizer')).toBeInTheDocument()
    expect(screen.queryByTestId('recording-waveform-mock')).not.toBeInTheDocument()
  })

  test('keeps the live visualizer mounted while paused', async () => {
    await act(async () => {
      await attachLiveRecorder()
      forceState('paused')
    })
    render(<RecordingWaveform />)
    expect(screen.getByTestId('live-audio-visualizer')).toBeInTheDocument()
  })

  test('falls back to the mock once finalizing (no live recorder)', async () => {
    await act(async () => {
      await attachLiveRecorder()
      forceState('finalizing')
    })
    render(<RecordingWaveform />)
    expect(screen.getByTestId('recording-waveform-mock')).toBeInTheDocument()
    expect(screen.queryByTestId('live-audio-visualizer')).not.toBeInTheDocument()
  })

  test('falls back to the mock when Web Audio is unavailable', async () => {
    delete (window as unknown as { AudioContext?: unknown }).AudioContext
    await act(async () => {
      await attachLiveRecorder()
    })
    render(<RecordingWaveform />)
    expect(screen.getByTestId('recording-waveform-mock')).toBeInTheDocument()
    expect(screen.queryByTestId('live-audio-visualizer')).not.toBeInTheDocument()
  })
})
