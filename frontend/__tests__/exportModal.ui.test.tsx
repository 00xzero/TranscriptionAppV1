import { afterEach, beforeEach, describe, expect, type Mock, type MockInstance, test, vi } from 'vitest'
import React from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEventLib from '@testing-library/user-event'
import ExportModal from '../components/ExportModal'

const makeExportResponse = (status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: {
    get: (name: string) => name.toLowerCase() === 'content-disposition'
      ? 'attachment; filename="custom-export.vtt"'
      : null,
  },
  blob: async () => new Blob(['export-content'], { type: 'text/plain' }),
})

const saved = async () => true

describe('ExportModal - Phase 7 UI regressions', () => {
  const originalCreateObjectURL = window.URL.createObjectURL
  const originalRevokeObjectURL = window.URL.revokeObjectURL
  let clickSpy: MockInstance<HTMLAnchorElement['click']>

  beforeEach(() => {
    vi.clearAllMocks()
    ;(window.URL.createObjectURL as unknown as Mock) = vi.fn(() => 'blob:mock-download')
    ;(window.URL.revokeObjectURL as unknown as Mock) = vi.fn()
    clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => { })
  })

  afterEach(() => {
    document.body.style.overflow = ''
    window.URL.createObjectURL = originalCreateObjectURL
    window.URL.revokeObjectURL = originalRevokeObjectURL
    clickSpy.mockRestore()
    vi.useRealTimers()
  })

  test('exports using selected format endpoint and closes after success', async () => {
    vi.useFakeTimers()
    const user = userEventLib.setup({ advanceTimers: vi.advanceTimersByTime })
    const onClose = vi.fn()
    const fetchMock = vi.fn().mockResolvedValue(makeExportResponse())
    ;(global as any).fetch = fetchMock

    render(<ExportModal transcriptId="p1" transcriptTitle="Phase7 Transcript" saveEdits={saved} onClose={onClose} />)

    await user.click(screen.getByRole('radio', { name: /^VTT$/i }))
    await user.click(screen.getByRole('button', { name: /^Export$/i }))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/^\/api\/transcripts\/p1\/export\/vtt\?time_zone=/))
    })
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('Download started successfully.')
    })
    expect(screen.getAllByRole('status')).toHaveLength(1)

    act(() => {
      vi.advanceTimersByTime(1500)
    })
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1)
    })
  })

  test('announces progress and success through one persistent live region', async () => {
    const user = userEventLib.setup()
    let resolveExport: (response: ReturnType<typeof makeExportResponse>) => void = () => {}
    ;(global as any).fetch = vi.fn().mockReturnValue(
      new Promise((resolve) => { resolveExport = resolve })
    )

    render(<ExportModal transcriptId="p1" transcriptTitle="Phase7 Transcript" saveEdits={saved} onClose={vi.fn()} />)

    // The region exists before the export starts, so later text changes are announced.
    const status = screen.getByRole('status')
    expect(status).toBeEmptyDOMElement()

    await user.click(screen.getByRole('button', { name: /^Export$/i }))
    expect(screen.getAllByRole('status')).toHaveLength(1)
    expect(screen.getByRole('status')).toBe(status)
    expect(status).toHaveTextContent('Preparing your export...')

    await act(async () => {
      resolveExport(makeExportResponse())
    })
    await waitFor(() => {
      expect(status).toHaveTextContent('Download started successfully.')
    })
    expect(screen.getByRole('status')).toBe(status)
  })

  test('uses one alert and leaves the status region empty when export fails', async () => {
    const user = userEventLib.setup()
    ;(global as any).fetch = vi.fn().mockResolvedValue(makeExportResponse(500))

    render(<ExportModal transcriptId="p1" transcriptTitle="Phase7 Transcript" saveEdits={saved} onClose={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: /^Export$/i }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Export failed: 500')
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })

  test('reads the transcript only once the editor has saved its edits', async () => {
    const user = userEventLib.setup()
    const fetchMock = vi.fn().mockResolvedValue(makeExportResponse())
    globalThis.fetch = fetchMock
    let finishSaving: (saved: boolean) => void = () => {}
    const saveEdits = () => new Promise<boolean>((resolve) => { finishSaving = resolve })

    render(<ExportModal transcriptId="p1" transcriptTitle="T" saveEdits={saveEdits} onClose={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: /^Export$/i }))
    expect(screen.getByRole('status')).toHaveTextContent('Preparing your export...')
    expect(fetchMock).not.toHaveBeenCalled()

    await act(async () => finishSaving(true))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
  })

  test('says when edits could not be saved, and exports without them only when asked', async () => {
    const user = userEventLib.setup()
    const fetchMock = vi.fn().mockResolvedValue(makeExportResponse())
    globalThis.fetch = fetchMock

    render(<ExportModal transcriptId="p1" transcriptTitle="T" saveEdits={async () => false} onClose={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: /^Export$/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent("Some of your edits may not be saved yet")
    expect(fetchMock).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Export anyway' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
  })

  test('exports TXT via the txt endpoint', async () => {
    const user = userEventLib.setup()
    const onClose = vi.fn()
    const fetchMock = vi.fn().mockResolvedValue(makeExportResponse())
    ;(global as any).fetch = fetchMock

    render(<ExportModal transcriptId="p1" transcriptTitle="Phase7 Transcript" saveEdits={saved} onClose={onClose} />)

    await user.click(screen.getByRole('radio', { name: /^TXT$/i }))
    await user.click(screen.getByRole('button', { name: /^Export$/i }))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/^\/api\/transcripts\/p1\/export\/txt\?time_zone=/))
    })
  })

  test.each([
    ["attachment; filename=fallback.docx; filename*=UTF-8''%E4%BC%9A%E8%AD%B0_DOCX_2026-10-11.docx", '会議_DOCX_2026-10-11.docx'],
    ["attachment; filename*=UTF-8''bad%ZZ; filename=fallback.docx", 'fallback.docx'],
    [null, 'Phase7 Transcript.docx'],
  ])('assigns the expected filename to the actual download for %s', async (header, expected) => {
    const user = userEventLib.setup()
    ;(global as any).fetch = vi.fn().mockResolvedValue({
      ...makeExportResponse(), headers: { get: () => header },
    })
    let downloadedName: string | undefined
    clickSpy.mockImplementation(function (this: HTMLAnchorElement) {
      downloadedName = this.download
    })
    render(<ExportModal transcriptId="p1" transcriptTitle="Phase7 Transcript" saveEdits={saved} onClose={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: /^Export$/i }))
    await waitFor(() => expect(downloadedName).toBe(expected))
    expect(window.URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-download')
  })

  test('traps focus and closes on Escape', async () => {
    const user = userEventLib.setup()
    const onClose = vi.fn()
    ;(global as any).fetch = vi.fn().mockResolvedValue(makeExportResponse())

    const { unmount } = render(
      <ExportModal transcriptId="p1" transcriptTitle="Phase7 Transcript" saveEdits={saved} onClose={onClose} />
    )

    const docxRadio = screen.getByRole('radio', { name: /Word \(\.docx\)/i })
    const cancelButton = screen.getByRole('button', { name: /Cancel/i })
    const exportButton = screen.getByRole('button', { name: /^Export$/i })
    screen.getByRole('dialog', { name: /Export Transcript/i })

    await waitFor(() => {
      expect(docxRadio).toHaveFocus()
    })
    expect(docxRadio).toHaveFocus()
    await user.tab()
    expect(cancelButton).toHaveFocus()
    await user.tab()
    expect(exportButton).toHaveFocus()
    await user.tab()
    expect(docxRadio).toHaveFocus()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)

    unmount()
  })
})
