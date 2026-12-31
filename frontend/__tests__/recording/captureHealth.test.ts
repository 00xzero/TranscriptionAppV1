import { afterEach, beforeEach, describe, expect, type MockInstance, test, vi } from 'vitest'
vi.mock('@/lib/capture/upload', () => ({ runCaptureUpload: vi.fn() }))

import { runCaptureUpload } from '@/lib/capture/upload'
import {
  __resetForTesting,
  attachAndStart,
  checkCaptureHealth,
  finalize,
  getSnapshot,
  pause,
  recordChunk,
  resume,
} from '@/lib/recording/session'
import {
  FakeMediaRecorder,
  createFakeStream,
  getFakeTrack,
  installMediaRecorderMock,
} from '@/__mocks__/MediaRecorder'
import { setIdentity } from '@/lib/recording/sessionIdentity'
import { captureWarning, MICROPHONE_MUTED_WARNING } from '@/lib/recording/captureWarning'
import { DEFAULT_TRANSCRIPTION_OPTIONS } from '@/contracts/transcription-options'

const CODEC = { mime: 'audio/webm', extension: 'webm' as const }
const START = 1_000_000
const STALE_MS = 4_000

async function attach(stream: MediaStream): Promise<void> {
  await attachAndStart({
    stream,
    codec: CODEC,
    title: 'Health',
    keyTerms: [],
    transcriptionOptions: DEFAULT_TRANSCRIPTION_OPTIONS,
    projectId: null,
    deviceId: null,
    maxBytes: 1024 * 1024,
  })
}

describe('capture-health watchdog', () => {
  let now: MockInstance<() => number>

  beforeEach(() => {
    __resetForTesting()
    vi.mocked(runCaptureUpload).mockReset()
    installMediaRecorderMock()
    setIdentity({ userId: 'user-1', ready: true })
    now = vi.spyOn(Date, 'now').mockReturnValue(START)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  test('first stale tick requests a flush without warning; second tick warns', async () => {
    const stream = createFakeStream()
    await attach(stream)
    const recorder = FakeMediaRecorder.lastInstance as FakeMediaRecorder
    const flushSpy = vi.spyOn(recorder, 'requestData')

    now.mockReturnValue(START + STALE_MS + 100)

    // First stale tick: flush requested, no warning yet.
    checkCaptureHealth()
    expect(flushSpy).toHaveBeenCalledTimes(1)
    expect(getSnapshot().captureHealthWarning).toBeNull()

    // Second stale tick after the flush: passive warning surfaces.
    checkCaptureHealth()
    expect(getSnapshot().captureHealthWarning).toMatch(/audio/i)
    expect(getSnapshot().state).toBe('recording')
  })

  test('a resumed chunk clears the warning and the flush flag', async () => {
    const stream = createFakeStream()
    await attach(stream)

    now.mockReturnValue(START + STALE_MS + 100)
    checkCaptureHealth()
    checkCaptureHealth()
    expect(getSnapshot().captureHealthWarning).not.toBeNull()

    recordChunk(new Blob([new Uint8Array(2048)]))
    expect(getSnapshot().captureHealthWarning).toBeNull()

    // The flush flag reset means the next stall starts a fresh two-strike cycle.
    const recorder = FakeMediaRecorder.lastInstance as FakeMediaRecorder
    const flushSpy = vi.spyOn(recorder, 'requestData')
    now.mockReturnValue(START + 2 * STALE_MS + 200)
    checkCaptureHealth()
    expect(flushSpy).toHaveBeenCalledTimes(1)
  })

  test('pause, resume, and finalize clear stale capture warnings', async () => {
    const stream = createFakeStream()
    await attach(stream)

    now.mockReturnValue(START + STALE_MS + 100)
    checkCaptureHealth()
    checkCaptureHealth()
    expect(getSnapshot().captureHealthWarning).not.toBeNull()

    pause()
    expect(getSnapshot().captureHealthWarning).toBeNull()

    resume()
    expect(getSnapshot().captureHealthWarning).toBeNull()

    now.mockReturnValue(START + 2 * STALE_MS + 200)
    checkCaptureHealth()
    checkCaptureHealth()
    expect(getSnapshot().captureHealthWarning).not.toBeNull()

    finalize()
    expect(getSnapshot().state).toBe('finalizing')
    expect(getSnapshot().captureHealthWarning).toBeNull()
  })

  test('confirmed audio loss routes into the salvage policy', async () => {
    const stream = createFakeStream()
    await attach(stream)

    // Below the empty floor → salvage policy discards rather than uploads.
    now.mockReturnValue(START + STALE_MS + 100)
    getFakeTrack(stream).readyState = 'ended'

    checkCaptureHealth()

    expect(getSnapshot().state).toBe('discarded')
    expect(runCaptureUpload).not.toHaveBeenCalled()
  })

  test('one mute warning survives the WebKit trailing chunk, stale capture and pause/resume', async () => {
    const stream = createFakeStream()
    await attach(stream)
    const track = getFakeTrack(stream)
    vi.useFakeTimers()
    try {
      track.dispatchEvent(new Event('mute'))
      recordChunk(new Blob([new Uint8Array(8192)]))
      vi.advanceTimersByTime(2999)
      expect(getSnapshot().microphoneMuted).toBe(false)
      vi.advanceTimersByTime(1)
      expect(captureWarning(getSnapshot())).toBe(MICROPHONE_MUTED_WARNING)
      recordChunk(new Blob([new Uint8Array(128)]))
      expect(captureWarning(getSnapshot())).toBe(MICROPHONE_MUTED_WARNING)
      const staleAt = Date.now() + STALE_MS + 100
      checkCaptureHealth(staleAt)
      checkCaptureHealth(staleAt)
      expect(getSnapshot().captureHealthWarning).not.toBeNull()
      expect(captureWarning(getSnapshot())).toBe(MICROPHONE_MUTED_WARNING)
      track.dispatchEvent(new Event('unmute'))
      expect(getSnapshot().microphoneMuted).toBe(false)
      expect(captureWarning(getSnapshot())).toMatch(/not received new audio/)
      recordChunk(new Blob([new Uint8Array(128)]))
      expect(captureWarning(getSnapshot())).toBeNull()
      track.dispatchEvent(new Event('mute'))
      vi.advanceTimersByTime(3000)
      pause()
      expect(captureWarning(getSnapshot())).toBe(MICROPHONE_MUTED_WARNING)
      resume()
      expect(captureWarning(getSnapshot())).toBe(MICROPHONE_MUTED_WARNING)
      finalize()
      expect(captureWarning(getSnapshot())).toBeNull()
      track.dispatchEvent(new Event('unmute'))
      expect(getSnapshot().state).toBe('finalizing')
      expect(runCaptureUpload).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  test('brief and disposed-track mute timers never warn', async () => {
    const stream = createFakeStream()
    await attach(stream)
    const track = getFakeTrack(stream)
    vi.useFakeTimers()
    try {
      track.dispatchEvent(new Event('mute'))
      vi.advanceTimersByTime(2999)
      track.dispatchEvent(new Event('unmute'))
      vi.advanceTimersByTime(3000)
      expect(getSnapshot().microphoneMuted).toBe(false)
      track.dispatchEvent(new Event('mute'))
      __resetForTesting()
      vi.advanceTimersByTime(3000)
      track.dispatchEvent(new Event('unmute'))
      expect(getSnapshot().state).toBe('idle')
      expect(captureWarning(getSnapshot())).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  test('a track already muted at start warns after the debounce without a mute event', async () => {
    const stream = createFakeStream()
    const track = getFakeTrack(stream)
    Object.defineProperty(track, 'muted', { configurable: true, value: true })
    vi.useFakeTimers({ now: START })
    try {
      await attach(stream)
      expect(getSnapshot().microphoneMuted).toBe(false)
      vi.advanceTimersByTime(2999)
      expect(getSnapshot().microphoneMuted).toBe(false)
      vi.advanceTimersByTime(1)
      expect(captureWarning(getSnapshot())).toBe(MICROPHONE_MUTED_WARNING)
      expect(getSnapshot().state).toBe('recording')
      expect(runCaptureUpload).not.toHaveBeenCalled()
    } finally {
      __resetForTesting()
      vi.useRealTimers()
    }
  })

  test('two muted tracks keep the warning until both unmute', async () => {
    const first = getFakeTrack(createFakeStream())
    const second = getFakeTrack(createFakeStream())
    const stream = { getAudioTracks: () => [first, second], getTracks: () => [first, second] } as unknown as MediaStream
    vi.useFakeTimers({ now: START })
    try {
      await attach(stream)
      first.dispatchEvent(new Event('mute'))
      second.dispatchEvent(new Event('mute'))
      vi.advanceTimersByTime(3000)
      expect(captureWarning(getSnapshot())).toBe(MICROPHONE_MUTED_WARNING)
      first.dispatchEvent(new Event('unmute'))
      expect(captureWarning(getSnapshot())).toBe(MICROPHONE_MUTED_WARNING)
      second.dispatchEvent(new Event('unmute'))
      expect(getSnapshot().microphoneMuted).toBe(false)
      expect(captureWarning(getSnapshot())).toBeNull()
      expect(getSnapshot().state).toBe('recording')
      expect(runCaptureUpload).not.toHaveBeenCalled()
    } finally {
      __resetForTesting()
      vi.useRealTimers()
    }
  })

  test('long pause then resume does not instantly warn', async () => {
    const stream = createFakeStream()
    await attach(stream)

    // Record a chunk so the session is healthy, then pause well past the stale
    // window.
    recordChunk(new Blob([new Uint8Array(2048)]))
    now.mockReturnValue(START + 1_000)
    pause()
    now.mockReturnValue(START + 60_000) // long pause

    // Watchdog is inert while paused.
    checkCaptureHealth()
    expect(getSnapshot().captureHealthWarning).toBeNull()

    resume()
    // Ticks right after resume must not register the long pause as a stall: the
    // first would ask for a flush, the second would warn.
    checkCaptureHealth()
    checkCaptureHealth()
    expect(getSnapshot().captureHealthWarning).toBeNull()
    expect(getSnapshot().state).toBe('recording')

    // But no audio at all since the resume still does.
    now.mockReturnValue(START + 60_000 + STALE_MS + 100)
    checkCaptureHealth()
    checkCaptureHealth()
    expect(getSnapshot().captureHealthWarning).not.toBeNull()
  })
})
