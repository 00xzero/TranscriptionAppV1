import { afterEach, expect, test, vi } from 'vitest'
import { downloadRecording } from '@/lib/recording/downloadRecording'

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })

test('a downloaded recording is saved under its own name, not opened', () => {
  vi.useFakeTimers()
  const recording = new File(['sound'], 'Weekly planning.webm', { type: 'audio/webm' })
  URL.createObjectURL = vi.fn(() => 'blob:recording')
  URL.revokeObjectURL = vi.fn()
  const clicked: HTMLAnchorElement[] = []
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { clicked.push(this) })

  downloadRecording(recording)

  expect(clicked).toHaveLength(1)
  // Without a name here the browser opens the recording in place of the app.
  expect(clicked[0].download).toBe('Weekly planning.webm')
  expect(clicked[0].href).toBe('blob:recording')
  expect(URL.createObjectURL).toHaveBeenCalledWith(recording)
  // The browser is still reading it.
  expect(URL.revokeObjectURL).not.toHaveBeenCalled()
})
