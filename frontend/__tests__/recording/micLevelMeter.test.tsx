import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { useLayoutEffect } from 'react'
import { act, render, screen } from '@testing-library/react'
import MicLevelMeter from '@/components/CaptureModal/MicLevelMeter'
import { useMicTest, type MicTestApi } from '@/lib/recording/useMicTest'
import { createFakeStream, getFakeTrack } from '@/__mocks__/MediaRecorder'

let api: MicTestApi
let ownerRenders: number
let peak = 0
let frames: Map<number, FrameRequestCallback>
let nextFrame: number
const contexts: FakeAudioContext[] = []
class FakeAudioContext {
  source = { connect: vi.fn(), disconnect: vi.fn() }
  analyser = { fftSize: 256, disconnect: vi.fn(), getByteTimeDomainData: (data: Uint8Array) => {
    data.fill(128)
    data[0] = 128 + peak
  } }
  close = vi.fn().mockResolvedValue(undefined)
  constructor() { contexts.push(this) }
  createMediaStreamSource() { return this.source }
  createAnalyser() { return this.analyser }
}
function Owner({ meter = true }: { meter?: boolean }) {
  const current = useMicTest()
  useLayoutEffect(() => { api = current; ownerRenders++ })
  return meter ? <MicLevelMeter monitor={current.meter} stream={current.requesting ? null : current.stream} connect={current.connectMeter} /> : null
}
function tick(value: number) {
  peak = value
  const callbacks = [...frames.values()]
  frames.clear()
  act(() => { callbacks.forEach((callback) => callback(0)) })
}

beforeEach(() => {
  ownerRenders = 0
  contexts.length = 0
  frames = new Map()
  nextFrame = 0
  window.localStorage.clear()
  Object.defineProperty(window, 'AudioContext', { configurable: true, value: FakeAudioContext })
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.set(++nextFrame, callback)
    return nextFrame
  })
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => { frames.delete(id) })
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
    getUserMedia: vi.fn().mockResolvedValue(createFakeStream()),
    enumerateDevices: vi.fn().mockResolvedValue([]),
  } })
})
afterEach(() => { vi.restoreAllMocks() })

test('level changes commit the meter without rendering its owner; transfer closes graph without stopping tracks', async () => {
  const stream = createFakeStream()
  vi.mocked(navigator.mediaDevices.getUserMedia).mockResolvedValue(stream)
  const { unmount } = render(<Owner />)
  await act(async () => { await api.request() })
  expect(contexts).toHaveLength(1)
  const before = ownerRenders
  tick(32)
  expect(screen.getByRole('meter')).toHaveAttribute('aria-valuenow', '35')
  tick(64)
  expect(screen.getByRole('meter')).toHaveAttribute('aria-valuenow', '70')
  expect(ownerRenders).toBe(before)
  let transferred: MediaStream | null = null
  act(() => { transferred = api.transferStream() })
  expect(transferred).toBe(stream)
  expect(contexts.every((context) => context.close.mock.calls.length === 1)).toBe(true)
  expect(frames.size).toBe(0)
  expect(getFakeTrack(stream).stop).not.toHaveBeenCalled()
  act(() => { api.release() })
  unmount()
  expect(getFakeTrack(stream).stop).not.toHaveBeenCalled()
})

test('meter unmount closes graph, remount reconnects, and device replacement stops only the old stream', async () => {
  const first = createFakeStream()
  const second = createFakeStream()
  vi.mocked(navigator.mediaDevices.getUserMedia).mockResolvedValueOnce(first).mockResolvedValueOnce(second)
  const { rerender, unmount } = render(<Owner />)
  await act(async () => { await api.request() })
  const original = contexts.at(-1)!
  rerender(<Owner meter={false} />)
  expect(original.close).toHaveBeenCalledTimes(1)
  expect(getFakeTrack(first).stop).not.toHaveBeenCalled()
  rerender(<Owner />)
  tick(32)
  expect(screen.getByRole('meter')).toHaveAttribute('aria-valuenow', '35')
  await act(async () => { await api.changeDevice(null) })
  expect(getFakeTrack(first).stop).toHaveBeenCalledTimes(1)
  expect(getFakeTrack(second).stop).not.toHaveBeenCalled()
  expect(contexts.slice(0, -1).every((context) => context.close.mock.calls.length === 1)).toBe(true)
  unmount()
  expect(getFakeTrack(second).stop).toHaveBeenCalledTimes(1)
  expect(frames.size).toBe(0)
})

test('unmount rejects late acquisition and stops the untransferred tracks', async () => {
  const pending = Promise.withResolvers<MediaStream>()
  const stream = createFakeStream()
  vi.mocked(navigator.mediaDevices.getUserMedia).mockReturnValue(pending.promise)
  const { unmount } = render(<Owner />)
  let request: ReturnType<MicTestApi['request']>
  act(() => { request = api.request() })
  unmount()
  await act(async () => { pending.resolve(stream); await request })
  expect(getFakeTrack(stream).stop).toHaveBeenCalledTimes(1)
  expect(contexts).toHaveLength(0)
})


test('acquisition finishing after the meter leaf unmounts cannot restart its graph', async () => {
  const pending = Promise.withResolvers<MediaStream>()
  const stream = createFakeStream()
  vi.mocked(navigator.mediaDevices.getUserMedia).mockReturnValue(pending.promise)
  const { rerender, unmount } = render(<Owner />)
  let request: ReturnType<MicTestApi['request']>
  act(() => { request = api.request() })
  rerender(<Owner meter={false} />)
  await act(async () => { pending.resolve(stream); await request })
  expect(contexts).toHaveLength(0)
  expect(frames.size).toBe(0)
  expect(getFakeTrack(stream).stop).not.toHaveBeenCalled()
  rerender(<Owner />)
  tick(32)
  expect(screen.getByRole('meter')).toHaveAttribute('aria-valuenow', '35')
  expect(contexts).toHaveLength(1)
  unmount()
  expect(getFakeTrack(stream).stop).toHaveBeenCalledTimes(1)
})
