import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useLayoutEffect } from 'react'
import { act, render, screen, within } from '@testing-library/react'
import { MicrophoneSelect } from '@/components/CaptureModal/MicrophoneControls'
import { PREFERRED_DEVICE_KEY, useMicTest, type MicTestApi } from '@/lib/recording/useMicTest'
import { createFakeStream } from '@/__mocks__/MediaRecorder'

const DESK = { kind: 'audioinput', deviceId: 'desk', label: 'Desk microphone' }
const HEADSET = { kind: 'audioinput', deviceId: 'headset', label: 'Headset' }
const saved = () => localStorage.getItem(PREFERRED_DEVICE_KEY)

/** A stream from the microphone asked for, or from the first one plugged in. */
function streamFrom(constraints: MediaStreamConstraints | undefined, plugged: { deviceId: string }[]) {
  const wanted = ((constraints?.audio as MediaTrackConstraints).deviceId as { exact: string } | undefined)?.exact
  const deviceId = wanted ?? plugged[0].deviceId
  if (!plugged.some((device) => device.deviceId === deviceId)) throw missing()
  const stream = createFakeStream()
  stream.getAudioTracks()[0].getSettings = () => ({ deviceId })
  return stream
}
const missing = () => Object.assign(new Error('gone'), { name: 'OverconstrainedError' })

let plugged = [DESK, HEADSET]
const getUserMedia = vi.fn()
const enumerateDevices = vi.fn()
const mics: Record<string, MicTestApi> = {}

function Mic({ name }: { name: string }) {
  const mic = useMicTest()
  useLayoutEffect(() => { mics[name] = mic })
  return <section aria-label={name}><MicrophoneSelect micTest={mic} disabled={false} /></section>
}
const shown = (name: string) => within(screen.getByRole('region', { name })).getByRole('combobox')

/** Another tab's choice, as this one hears of it. */
function chooseInAnotherTab(deviceId: string) {
  localStorage.setItem(PREFERRED_DEVICE_KEY, deviceId)
  act(() => { window.dispatchEvent(new StorageEvent('storage', { key: PREFERRED_DEVICE_KEY })) })
}
/** The default is kept as no choice at all. */
function chooseDefaultInAnotherTab() {
  localStorage.removeItem(PREFERRED_DEVICE_KEY)
  act(() => { window.dispatchEvent(new StorageEvent('storage', { key: PREFERRED_DEVICE_KEY })) })
}

beforeEach(() => {
  localStorage.clear()
  plugged = [DESK, HEADSET]
  getUserMedia.mockReset().mockImplementation(async (constraints) => streamFrom(constraints, plugged))
  enumerateDevices.mockReset().mockImplementation(async () => plugged)
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia, enumerateDevices } })
  vi.stubGlobal('AudioContext', class {
    createMediaStreamSource() { return { connect: vi.fn(), disconnect: vi.fn() } }
    createAnalyser() { return { disconnect: vi.fn(), getByteTimeDomainData: vi.fn() } }
    close() { return Promise.resolve() }
  })
})

describe('the saved microphone', () => {
  it('shows in Capture after it was changed in Settings', async () => {
    render(<><Mic name="Capture" /><Mic name="Settings" /></>)
    await act(async () => { await mics.Capture.request() })
    act(() => { mics.Capture.release() })
    expect(shown('Capture')).toHaveTextContent('Desk microphone')
    await act(async () => { await mics.Settings.request() })
    await act(async () => { await mics.Settings.changeDevice('headset') })
    expect(shown('Capture')).toHaveTextContent('Headset')
  })

  it('shows after it was changed in another tab', async () => {
    render(<Mic name="Capture" />)
    await act(async () => { await mics.Capture.request() })
    act(() => { mics.Capture.release() })
    chooseInAnotherTab('headset')
    expect(shown('Capture')).toHaveTextContent('Headset')
  })

  it('is not passed off as the one being listened to', async () => {
    render(<Mic name="Capture" />)
    await act(async () => { await mics.Capture.request() })
    chooseInAnotherTab('headset')
    expect(shown('Capture')).toHaveTextContent('Desk microphone')
  })

  it('is never blank when it was plugged in after the list was read', async () => {
    plugged = [DESK]
    render(<Mic name="Capture" />)
    await act(async () => { await mics.Capture.request() })
    act(() => { mics.Capture.release() })
    chooseInAnotherTab('headset')
    expect(shown('Capture')).toHaveTextContent('Saved microphone')
  })
})

describe('a choice made in another tab during a test', () => {
  it('outlives a stopped test whose microphone is gone, which asks for no other', async () => {
    localStorage.setItem(PREFERRED_DEVICE_KEY, 'unplugged')
    const answer = Promise.withResolvers<MediaStream>()
    getUserMedia.mockReturnValueOnce(answer.promise)
    render(<Mic name="Settings" />)
    let test!: Promise<unknown>
    act(() => { test = mics.Settings.request() })
    act(() => { mics.Settings.release() })
    chooseInAnotherTab('headset')
    await act(async () => { answer.reject(missing()); await test })
    expect(saved()).toBe('headset')
    expect(getUserMedia).toHaveBeenCalledTimes(1)
  })

  it('outlives a running test whose microphone is gone', async () => {
    localStorage.setItem(PREFERRED_DEVICE_KEY, 'unplugged')
    const answer = Promise.withResolvers<MediaStream>()
    getUserMedia.mockReturnValueOnce(answer.promise)
    render(<Mic name="Settings" />)
    let test!: Promise<unknown>
    act(() => { test = mics.Settings.request() })
    chooseInAnotherTab('headset')
    await act(async () => { answer.reject(missing()); await test })
    expect(saved()).toBe('headset')
  })

  it('outlives a test that finds its microphone', async () => {
    localStorage.setItem(PREFERRED_DEVICE_KEY, 'desk')
    const answer = Promise.withResolvers<MediaStream>()
    getUserMedia.mockReturnValueOnce(answer.promise)
    render(<Mic name="Settings" />)
    let test!: Promise<unknown>
    act(() => { test = mics.Settings.request() })
    chooseInAnotherTab('headset')
    await act(async () => { answer.resolve(streamFrom({ audio: { deviceId: { exact: 'desk' } } }, plugged)); await test })
    expect(saved()).toBe('headset')
  })

  it.each([
    ['finds its microphone', 'headset'],
    ['has to fall back', 'unplugged'],
  ])('keeps the default, chosen while a test that %s was starting', async (_, before) => {
    localStorage.setItem(PREFERRED_DEVICE_KEY, before)
    const answer = Promise.withResolvers<MediaStream>()
    getUserMedia.mockReturnValueOnce(answer.promise)
    render(<Mic name="Settings" />)
    let test!: Promise<unknown>
    act(() => { test = mics.Settings.request() })
    chooseDefaultInAnotherTab()
    await act(async () => {
      if (before === 'unplugged') answer.reject(missing())
      else answer.resolve(streamFrom({ audio: { deviceId: { exact: before } } }, plugged))
      await test
    })
    expect(mics.Settings.stream).not.toBeNull()
    expect(saved()).toBeNull()
  })

  it('keeps one that is not among the microphones the test lists', async () => {
    localStorage.setItem(PREFERRED_DEVICE_KEY, 'desk')
    const list = Promise.withResolvers<unknown[]>()
    enumerateDevices.mockReturnValueOnce(list.promise)
    render(<Mic name="Settings" />)
    let test!: Promise<unknown>
    await act(async () => { test = mics.Settings.request() })
    chooseInAnotherTab('just-plugged-in')
    await act(async () => { list.resolve(plugged); await test })
    expect(mics.Settings.stream).not.toBeNull()
    expect(saved()).toBe('just-plugged-in')
  })

  it('outlives a stopped test, after which the browser no longer names the microphones', async () => {
    localStorage.setItem(PREFERRED_DEVICE_KEY, 'headset')
    const list = Promise.withResolvers<unknown[]>()
    enumerateDevices.mockReturnValueOnce(list.promise)
    render(<Mic name="Settings" />)
    let test!: Promise<unknown>
    await act(async () => { test = mics.Settings.request() })
    act(() => { mics.Settings.release() })
    await act(async () => { list.resolve([{ kind: 'audioinput', deviceId: '', label: '' }]); await test })
    expect(saved()).toBe('headset')
  })
})

it('still falls back, and forgets a microphone that is gone, when nothing newer was chosen', async () => {
  localStorage.setItem(PREFERRED_DEVICE_KEY, 'unplugged')
  render(<Mic name="Settings" />)
  await act(async () => { await mics.Settings.request() })
  expect(mics.Settings.stream).not.toBeNull()
  expect(saved()).toBe('desk')
  expect(shown('Settings')).toHaveTextContent('Desk microphone')
})
