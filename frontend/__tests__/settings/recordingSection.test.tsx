import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RecordingSection } from '@/components/Settings/RecordingSection'

const mic = {
  permissionGranted: false, devices: [] as { deviceId: string; label: string }[], selectedDeviceId: null as string | null,
  requesting: false, prewarming: false, stream: null as object | null, error: null, meter: null,
  connectMeter: vi.fn(), request: vi.fn(), changeDevice: vi.fn(), release: vi.fn(),
}
let elsewhere = false
vi.mock('@/lib/recording/useMicTest', () => ({ useMicTest: () => mic }))
vi.mock('@/lib/recording/codecs', () => ({ selectCodec: () => ({ mimeType: 'audio/webm' }) }))
vi.mock('@/lib/recording/RemotePresenceContext', () => ({
  useRemotePresenceStatus: () => null, isRemoteRecordingBlocking: () => elsewhere,
}))
vi.mock('@/lib/recording/RecordingSessionContext', () => ({
  useRecordingActive: () => false, useRecordingRecoveryPending: () => false,
}))
vi.mock('@/components/CaptureModal/MicLevelMeter', () => ({ default: () => null }))

describe('the microphone in Settings', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    elsewhere = false
    Object.assign(mic, { permissionGranted: false, devices: [], selectedDeviceId: null, requesting: false, stream: null })
  })

  it('offers no list it cannot fill yet', () => {
    localStorage.setItem('recording.preferredDeviceId', 'desk')
    render(<RecordingSection />)
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(screen.getByText('Saved microphone')).toBeVisible()
  })

  it.each(['asked for', 'on'])('lets go of a microphone being %s when a recording starts in another tab', (state) => {
    Object.assign(mic, state === 'on' ? { stream: {} } : { requesting: true })
    const { rerender } = render(<RecordingSection />)
    expect(mic.release).not.toHaveBeenCalled()
    elsewhere = true
    rerender(<RecordingSection />)
    expect(mic.release).toHaveBeenCalledTimes(1)
  })

  it('can always be stopped, even while the browser is asking', async () => {
    mic.requesting = true
    render(<RecordingSection />)
    await userEvent.click(screen.getByRole('button', { name: 'Stop test' }))
    expect(mic.release).toHaveBeenCalledTimes(1)
    expect(mic.request).not.toHaveBeenCalled()
  })
})
