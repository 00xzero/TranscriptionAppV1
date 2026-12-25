import { beforeEach, describe, expect, test, vi } from 'vitest'
import React from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'

vi.mock('@/lib/recording/session', () => ({
  saveRecovered: vi.fn(),
  discardRecovered: vi.fn(),
  exportRecovered: vi.fn(),
  // vitest.setup.ts calls this global reset; keep it defined under the mock.
  __resetForTesting: vi.fn(),
}))

import RecoveryModal from '@/components/RecordingSession/RecoveryModal'
import { saveRecovered, discardRecovered, exportRecovered } from '@/lib/recording/session'
import type { RecoverableInfo } from '@/lib/recording/session'
import { DEFAULT_TRANSCRIPTION_OPTIONS } from '@/contracts/transcription-options'

const mockSave = vi.mocked(saveRecovered)
const mockDiscard = vi.mocked(discardRecovered)
const mockExport = vi.mocked(exportRecovered)

function makeInfo(overrides: Partial<RecoverableInfo> = {}): RecoverableInfo {
  return {
    sessionId: 's1',
    uploadIntentId: 'i1',
    projectId: null,
    title: 'My recovered title',
    generatedTitle: null,
    keyTerms: [],
    transcriptionOptions: DEFAULT_TRANSCRIPTION_OPTIONS,
    codecMime: 'audio/webm',
    codecExtension: 'webm',
    bytesSoFar: 2_000_000,
    createdAt: 1000, startedAt: 1000,
    remainingCount: 0,
    mayBeTruncated: false,
    ...overrides,
  }
}

function setOnline(value: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, value })
}

describe('RecoveryModal', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setOnline(true)
    mockSave.mockResolvedValue({ ok: true })
    mockDiscard.mockResolvedValue(undefined)
  })

  test('renders seeded title and both actions', () => {
    render(<RecoveryModal info={makeInfo()} />)
    expect(screen.getByDisplayValue('My recovered title')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /save & transcribe/i })).toBeEnabled()
    expect(screen.getByRole('button', { name: /^discard$/i })).toBeEnabled()
  })

  test('edited title flows into saveRecovered', async () => {
    render(<RecoveryModal info={makeInfo()} />)
    const input = screen.getByLabelText(/recovered recording title/i)
    fireEvent.change(input, { target: { value: 'Edited title' } })
    fireEvent.click(screen.getByRole('button', { name: /save & transcribe/i }))
    await waitFor(() => expect(mockSave).toHaveBeenCalledWith('Edited title', 's1', true))
  })

  test('unedited Save reports no title edit', async () => {
    render(<RecoveryModal info={makeInfo()} />)
    fireEvent.click(screen.getByRole('button', { name: /save & transcribe/i }))
    await waitFor(() => expect(mockSave).toHaveBeenCalledWith('My recovered title', 's1', false))
  })

  test('requires confirmation before discarding the exact row', async () => {
    render(<RecoveryModal info={makeInfo()} />)
    fireEvent.click(screen.getByRole('button', { name: /^discard$/i }))
    expect(mockDiscard).not.toHaveBeenCalled()
    const confirmation = screen.getByRole('alertdialog', { name: 'Discard this recording?' })
    fireEvent.click(within(confirmation).getByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(mockDiscard).toHaveBeenCalledWith('s1'))
  })

  test('discard failure shows an error and re-enables actions', async () => {
    mockDiscard.mockRejectedValueOnce(new Error('Discard failed'))
    render(<RecoveryModal info={makeInfo()} />)
    fireEvent.click(screen.getByRole('button', { name: /^discard$/i }))
    const confirmation = screen.getByRole('alertdialog')
    fireEvent.click(within(confirmation).getByRole('button', { name: 'Discard' }))
    expect(await within(confirmation).findByRole('alert')).toHaveTextContent('Discard failed')
    expect(within(confirmation).getByRole('button', { name: 'Discard' })).toBeEnabled()
    expect(confirmation).toBeInTheDocument()
    fireEvent.click(within(confirmation).getByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(mockDiscard).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(confirmation).not.toBeInTheDocument())
  })

  test('offline disables Save and still allows a local download or discard', async () => {
    setOnline(false)
    render(<RecoveryModal info={makeInfo()} />)
    expect(screen.getByRole('button', { name: /save & transcribe/i })).toBeDisabled()
    expect(screen.getByRole('button', { name: /^discard$/i })).toBeEnabled()
    expect(screen.getByText(/offline/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Download recording' }))
    await waitFor(() => expect(mockExport).toHaveBeenCalledWith('s1'))
  })

  test('shows "1 of N" when more orphans remain', () => {
    render(<RecoveryModal info={makeInfo({ remainingCount: 2 })} />)
    expect(screen.getByText(/1 of 3/)).toBeInTheDocument()
  })

  test('hides Save for exportOnly even with a valid intent', () => {
    render(<RecoveryModal info={makeInfo({ exportOnly: true, uploadIntentId: 'valid-intent' })} />)
    expect(screen.queryByRole('button', { name: /save & transcribe/i })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Download recording' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Discard' })).toBeEnabled()
  })

  test('shows download and discard when the saved intent is unavailable', () => {
    render(<RecoveryModal info={makeInfo({ uploadIntentId: null })} />)
    expect(screen.queryByRole('button', { name: /save & transcribe/i })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Download recording' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Discard' })).toBeEnabled()
  })

  test.each([
    ['saved_needs_retry', /Select Transcribe in Library/],
    ['saved_status_unknown', /Check Library to see if transcription started/],
  ] as const)('shows %s and the project warning in the next recovery dialog', (outcome, message) => {
    render(
      <RecoveryModal
        info={makeInfo({ title: 'Next clip' })}
        previousSave={{ transcriptId: 'previous', outcome, warning: 'project_missing', recovered: true }}
      />
    )
    expect(screen.getByText(message)).toBeInTheDocument()
    expect(screen.getByText('Saved to Unfiled: the project is no longer available')).toBeInTheDocument()
  })

  test('shows the truncation caution only when mayBeTruncated', () => {
    const { rerender } = render(<RecoveryModal info={makeInfo()} />)
    expect(screen.queryByText(/end of this recording may be missing/i)).not.toBeInTheDocument()

    rerender(<RecoveryModal info={makeInfo({ mayBeTruncated: true })} />)
    expect(screen.getByText(/end of this recording may be missing/i)).toBeInTheDocument()
  })

})
