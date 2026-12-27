import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import React from 'react'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEventLib from '@testing-library/user-event'
import TranscriptsPage from '@/app/(app)/transcripts/page'
import type { Transcript } from '@/contracts/db'
import { TooltipProvider } from '@/components/ui/tooltip'
import { RealtimeScopeAbortError } from '@/lib/supabase/realtime'
import { setTestAuth } from './helpers/auth'
import { ACCOUNT_CHANGED_MESSAGE, EXPECTED_USER_HEADER } from '@/lib/auth/account-boundary'
import { getAccessToken } from '@/infra/workos/access-token'
import { fetchJobErrors, fetchTagsSnapshot } from '@/lib/supabase/queries'
import { TagsProvider } from '@/lib/tags/TagsProvider'
import { useStartTranscript } from '@/lib/transcripts/useStartTranscript'
import { makeProject, projectProviderData } from './projects/fixtures'

vi.mock('@/lib/auth/AuthProvider', async () => (await import('@/__tests__/helpers/auth')).authProviderMock)
vi.mock('@/infra/workos/access-token', () => ({
  getAccessToken: vi.fn(async () => 'token-for-a'),
  notifyAccountChanged: vi.fn(),
}))

const mockToast = vi.fn()

vi.mock('@/components/ui/toaster', () => ({
  toast: (...args: unknown[]) => mockToast(...args),
}))

const mockDeleteTranscript = vi.fn()
const mockRefetch = vi.fn()
const mockReplace = vi.fn()
const mockOpenCaptureModal = vi.fn()
const mockUseProjectsData = vi.fn()
const mockProjects = projectProviderData([
  makeProject({ id: 'p1', name: 'Studio' }), makeProject({ id: 'p2', name: 'Mixes', parent_id: 'p1' }),
])
const originalFetchDescriptor = Object.getOwnPropertyDescriptor(global, 'fetch')

const makeTranscript = (overrides: Partial<Transcript> = {}): Transcript => ({
  id: '11111111-1111-1111-1111-111111111111',
  user_id: '22222222-2222-2222-2222-222222222222',
  project_id: null,
  title: 'Transcript Alpha',
  status: 'completed',
  source_object_key: null,
  capture_source: null,
  upload_intent_id: null,
  engine: 'deepgram',
  engine_model: null,
  language: 'en',
  detect_speakers: true,
  keep_filler_words: true,
  mask_profanity: false,
  key_terms: [],
  duration_seconds: 245,
  meeting_date: null,
  waveform_object_key: null,
  waveform_status: 'skipped',
  waveform_points_per_second: null,
  waveform_version: null,
  waveform_retries: 0,
  created_at: '2026-04-01T12:00:00Z',
  updated_at: '2026-04-01T13:00:00Z',
  ...overrides,
})

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: mockReplace,
  }),
  useSearchParams: () => new URLSearchParams(),
}))

vi.mock('next/link', () => {
  function MockNextLink({ children, href, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
    return (
      <a href={href} {...props}>
        {children}
      </a>
    )
  }

  MockNextLink.displayName = 'MockNextLink'
  return { default: MockNextLink }
})

vi.mock('@/lib/ModalContext', () => ({
  useModal: () => ({
    openCaptureModal: mockOpenCaptureModal,
  }),
}))

vi.mock('@/lib/projects/ProjectsProvider', () => ({
  useTranscriptsData: () => mockUseProjectsData(),
  useProjectsData: () => mockProjects,
  useTranscriptStarts: () => useStartTranscript(mockRefetch),
}))

describe('TranscriptsPage', () => {
  const renderTranscriptsPage = () =>
    render(
      <TooltipProvider delayDuration={0}>
        <TranscriptsPage />
      </TooltipProvider>
    )

  beforeEach(() => {
    vi.clearAllMocks()
    setTestAuth({ userId: 'account-a', ready: true })
    vi.mocked(getAccessToken).mockResolvedValue('token-for-a')
    mockDeleteTranscript.mockResolvedValue(undefined)
    mockUseProjectsData.mockReturnValue({
      transcripts: [makeTranscript()],
      transcriptsLoading: false,
      transcriptConnectionStatus: 'connected',
      deleteTranscript: mockDeleteTranscript,
      refetchTranscripts: mockRefetch,
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (originalFetchDescriptor) Object.defineProperty(global, 'fetch', originalFetchDescriptor)
    else Reflect.deleteProperty(global, 'fetch')
  })

  const openDeleteDialog = async (user: ReturnType<typeof userEventLib.setup>) => {
    await user.click(screen.getByRole('button', { name: /More options for Transcript Alpha/i }))
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }))
  }

  test('retry-start retains the original account while preflight is pending', async () => {
    let release!: (token: string) => void
    vi.mocked(getAccessToken).mockReturnValueOnce(new Promise((resolve) => { release = resolve }))
    const fetchMock = vi.fn().mockResolvedValue({ ok: true })
    Object.defineProperty(global, 'fetch', { configurable: true, writable: true, value: fetchMock })
    mockUseProjectsData.mockReturnValue({
      transcripts: [makeTranscript({ status: 'created' })], transcriptsLoading: false,
      transcriptConnectionStatus: 'connected', deleteTranscript: mockDeleteTranscript, refetchTranscripts: mockRefetch,
    })
    mockRefetch.mockResolvedValue(undefined)
    const user = userEventLib.setup()
    const view = renderTranscriptsPage()
    await user.click(screen.getByRole('button', { name: 'Start transcribing Transcript Alpha' }))
    expect(getAccessToken).toHaveBeenCalledWith('account-a')
    expect(fetchMock).not.toHaveBeenCalled()
    setTestAuth({ userId: 'account-b', ready: true })
    view.rerender(<TooltipProvider delayDuration={0}><TranscriptsPage /></TooltipProvider>)
    release('token-for-a')
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    const headers = new Headers(fetchMock.mock.calls[0][1].headers)
    expect(headers.get(EXPECTED_USER_HEADER)).toBe('account-a')
    expect(headers.get('x-idempotency-key')).toBeTruthy()
  })

  test('retry-start without an available account sends nothing', async () => {
    setTestAuth({ userId: null, ready: false })
    const fetchMock = vi.fn()
    Object.defineProperty(global, 'fetch', { configurable: true, writable: true, value: fetchMock })
    mockUseProjectsData.mockReturnValue({
      transcripts: [makeTranscript({ status: 'created' })], transcriptsLoading: false,
      transcriptConnectionStatus: 'connected', deleteTranscript: mockDeleteTranscript, refetchTranscripts: mockRefetch,
    })
    const user = userEventLib.setup()
    renderTranscriptsPage()
    await user.click(screen.getByRole('button', { name: 'Start transcribing Transcript Alpha' }))
    await waitFor(() => expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ description: ACCOUNT_CHANGED_MESSAGE })))
    expect(fetchMock).not.toHaveBeenCalled()
  })

  test('announces transcript loading without showing the empty state', async () => {
    mockUseProjectsData.mockReturnValue({
      transcripts: [],
      transcriptsLoading: true,
      transcriptConnectionStatus: 'connected',
      deleteTranscript: mockDeleteTranscript,
      refetchTranscripts: mockRefetch,
    })

    renderTranscriptsPage()

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Loading transcripts…'))
    expect(screen.queryByText('A page waiting for a voice')).not.toBeInTheDocument()
  })

  test('deletes a transcript after alert dialog confirmation', async () => {
    const user = userEventLib.setup()
    renderTranscriptsPage()

    await screen.findByText('Transcript Alpha')
    await openDeleteDialog(user)

    expect(await screen.findByText('Delete "Transcript Alpha"?')).toBeInTheDocument()
    expect(
      screen.getByText(
        'This will permanently remove the transcript and all associated data. This action cannot be undone.'
      )
    ).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Delete' }))

    await waitFor(() => {
      expect(mockDeleteTranscript).toHaveBeenCalledWith('11111111-1111-1111-1111-111111111111')
    })
  })

  test('does not delete a transcript when alert dialog is canceled', async () => {
    const user = userEventLib.setup()
    renderTranscriptsPage()

    await screen.findByText('Transcript Alpha')
    await openDeleteDialog(user)

    expect(await screen.findByText('Delete "Transcript Alpha"?')).toBeInTheDocument()
    expect(
      screen.getByText(
        'This will permanently remove the transcript and all associated data. This action cannot be undone.'
      )
    ).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(mockDeleteTranscript).not.toHaveBeenCalled()
  })

  test('closes a cancelled delete without cleanup effects or an error', async () => {
    const user = userEventLib.setup()
    mockDeleteTranscript.mockRejectedValueOnce(new RealtimeScopeAbortError())
    renderTranscriptsPage()
    await screen.findByText('Transcript Alpha')

    await openDeleteDialog(user)
    await user.click(await screen.findByRole('button', { name: 'Delete' }))

    await waitFor(() => {
      expect(screen.queryByText('Delete "Transcript Alpha"?')).not.toBeInTheDocument()
    })
    expect(mockToast).not.toHaveBeenCalled()
    expect(mockReplace).not.toHaveBeenCalled()
    expect(screen.queryByText(/Failed to delete transcript/i)).not.toBeInTheDocument()
  })

  test('keeps a failed delete open with an inline error', async () => {
    const user = userEventLib.setup()
    mockDeleteTranscript.mockRejectedValueOnce(new Error('offline'))
    renderTranscriptsPage()
    await screen.findByText('Transcript Alpha')
    await openDeleteDialog(user)
    await user.click(screen.getByRole('button', { name: 'Delete' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to delete transcript')
    expect(screen.getByText('Delete "Transcript Alpha"?')).toBeInTheDocument()
  })

  const listing = (...transcripts: Transcript[]) => mockUseProjectsData.mockReturnValue({
    transcripts,
    transcriptsLoading: false,
    transcriptConnectionStatus: 'connected',
    deleteTranscript: mockDeleteTranscript,
    refetchTranscripts: mockRefetch,
  })
  const titles = () => screen.getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell')[1].textContent)

  test('a finished transcript opens; any other says where it stands', () => {
    listing(
      makeTranscript({ id: 'done', title: 'Done' }),
      makeTranscript({ id: 'queued', title: 'Waiting', status: 'queued' }),
      makeTranscript({ id: 'processing', title: 'Running', status: 'processing' }),
    )
    renderTranscriptsPage()
    expect(screen.getByRole('link', { name: 'Done' })).toHaveAttribute('href', '/editor/done')
    expect(within(screen.getByRole('row', { name: /Waiting/ })).getByText('Queued')).toBeInTheDocument()
    expect(within(screen.getByRole('row', { name: /Running/ })).getByText('Transcribing')).toBeInTheDocument()
    expect(screen.getAllByRole('link')).toHaveLength(1)
  })

  test('each row shows its meeting day, project and length', () => {
    listing(
      makeTranscript({ id: 'filed', title: 'Filed', project_id: 'p2', meeting_date: '2025-03-08', duration_seconds: 5640 }),
      makeTranscript({ id: 'loose', title: 'Loose', duration_seconds: null }),
    )
    renderTranscriptsPage()
    const filed = within(screen.getByRole('row', { name: /^Select Filed/ }))
    expect(filed.getByText('Mar 8, 2025')).toBeInTheDocument()
    expect(filed.getByText('1 hr 34 mins')).toBeInTheDocument()
    expect(filed.getByRole('link', { name: 'Mixes' })).toHaveAttribute('href', '/projects/p2')
    expect(filed.getByRole('link', { name: 'Mixes' })).toHaveAttribute('title', 'Studio / Mixes')
    expect(within(screen.getByRole('row', { name: /^Select Loose/ })).getByText('Unfiled')).toBeInTheDocument()
  })

  test('starts newest first, and a heading sorts, then turns round', async () => {
    const user = userEventLib.setup()
    listing(
      makeTranscript({ id: 'b', title: 'Budget', meeting_date: '2026-03-01', duration_seconds: 60 }),
      makeTranscript({ id: 'c', title: 'Chorus', meeting_date: '2026-03-03', duration_seconds: 120 }),
      makeTranscript({ id: 'a', title: 'Archive', meeting_date: '2026-03-02', duration_seconds: 180 }),
    )
    renderTranscriptsPage()
    const heading = (name: string) => screen.getByRole('columnheader', { name })
    const press = (name: string) => user.click(within(heading(name)).getByRole('button'))
    expect(titles()).toEqual(['Chorus', 'Archive', 'Budget'])
    expect(heading('Date')).toHaveAttribute('aria-sort', 'descending')

    await press('Transcript')
    expect(titles()).toEqual(['Archive', 'Budget', 'Chorus'])
    expect(heading('Transcript')).toHaveAttribute('aria-sort', 'ascending')
    expect(heading('Date')).not.toHaveAttribute('aria-sort')
    await press('Transcript')
    expect(titles()).toEqual(['Chorus', 'Budget', 'Archive'])

    // The longest and the newest are what people look for first.
    await press('Duration')
    expect(titles()).toEqual(['Archive', 'Chorus', 'Budget'])
    await press('Date')
    expect(titles()).toEqual(['Chorus', 'Archive', 'Budget'])
  })

  test('searching by title narrows the list, and clearing brings it back', async () => {
    const user = userEventLib.setup()
    listing(makeTranscript({ id: 'a', title: 'Budget for spring' }), makeTranscript({ id: 'b', title: 'Boat engine' }))
    renderTranscriptsPage()
    const search = screen.getByRole('textbox', { name: 'Search transcripts' })
    await user.type(search, 'BUDGET')
    expect(titles()).toEqual(['Budget for spring'])
    expect(screen.getByText('1 of 2 transcripts')).toBeInTheDocument()

    await user.type(search, ' cuts')
    expect(screen.getByText('No transcripts match.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Clear search and filters' }))
    expect(titles()).toHaveLength(2)
    expect(search).toHaveValue('')
  })

  describe('Failed', () => {
    const failed = makeTranscript({ status: 'error' })
    const open = (user: ReturnType<typeof userEventLib.setup>) =>
      user.click(screen.getByRole('button', { name: 'Failed: Transcript Alpha. Why?' }))
    beforeEach(() => { listing(failed) })

    test('opens a box that reads why, and helps with key terms', async () => {
      const user = userEventLib.setup()
      vi.mocked(fetchJobErrors).mockResolvedValueOnce(new Map([[failed.id, { error: 'Too many key terms.', error_type: 'keyterm_error' }]]))
      renderTranscriptsPage()
      expect(fetchJobErrors).not.toHaveBeenCalled()
      await open(user)
      const box = within(screen.getByRole('dialog', { name: 'Why it failed' }))
      expect(await box.findByText('Too many key terms.')).toBeInTheDocument()
      expect(box.getByText('Try adjusting key terms and re-uploading.')).toBeInTheDocument()
    })

    test('says something went wrong when no reason was kept', async () => {
      const user = userEventLib.setup()
      vi.mocked(fetchJobErrors).mockResolvedValueOnce(new Map())
      renderTranscriptsPage()
      await open(user)
      expect(await screen.findByText('Something went wrong while transcribing. Please try again.')).toBeInTheDocument()
    })

    test('a reason that can’t be read can be asked for again, apart from Retry', async () => {
      const user = userEventLib.setup()
      vi.spyOn(console, 'error').mockImplementation(() => {})
      vi.mocked(fetchJobErrors)
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValueOnce(new Map([[failed.id, { error: 'The file has no sound.', error_type: 'transcription_error' }]]))
      renderTranscriptsPage()
      await open(user)
      expect(await screen.findByText(/We couldn’t load the reason/)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled()
      await user.click(screen.getByRole('button', { name: 'Load it again' }))
      expect(await screen.findByText('The file has no sound.')).toBeInTheDocument()
    })

    test('Retry starts it, closes the box, and leaves the keyboard on the row', async () => {
      const user = userEventLib.setup()
      vi.mocked(fetchJobErrors).mockResolvedValueOnce(new Map())
      const fetchMock = vi.fn(() => new Promise(() => {}))
      Object.defineProperty(global, 'fetch', { configurable: true, writable: true, value: fetchMock })
      renderTranscriptsPage()
      await open(user)
      await user.click(screen.getByRole('button', { name: 'Retry' }))
      expect(await screen.findByText('Starting…')).toBeInTheDocument()
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      await waitFor(() => expect(screen.getByRole('button', { name: 'More options for Transcript Alpha' })).toHaveFocus())
      expect(fetchMock).toHaveBeenCalledWith(`/api/transcripts/${failed.id}/start`, expect.objectContaining({ method: 'POST' }))
    })
  })

  test('shows each transcript’s tags and filters the list by them', async () => {
    const user = userEventLib.setup()
    const alpha = makeTranscript()
    const beta = makeTranscript({ id: '33333333-3333-3333-3333-333333333333', title: 'Transcript Beta' })
    mockUseProjectsData.mockReturnValue({
      transcripts: [alpha, beta],
      transcriptsLoading: false,
      transcriptConnectionStatus: 'connected',
      deleteTranscript: mockDeleteTranscript,
      refetchTranscripts: mockRefetch,
    })
    const stamp = '2026-11-01T00:00:00Z'
    vi.mocked(fetchTagsSnapshot).mockResolvedValueOnce({
      tags: [{ id: '44444444-4444-4444-4444-444444444444', user_id: alpha.user_id, name: 'Interview', color: '#4F638C', created_at: stamp, updated_at: stamp }],
      links: [{ transcript_id: beta.id, tag_id: '44444444-4444-4444-4444-444444444444' }],
    })
    render(
      <TooltipProvider delayDuration={0}>
        <TagsProvider>
          <TranscriptsPage />
        </TagsProvider>
      </TooltipProvider>
    )

    expect(await screen.findByText('Interview')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Filter' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Tag' }))
    await user.click(await screen.findByRole('menuitemcheckbox', { name: /^Interview/ }))
    await user.keyboard('{Escape}')
    expect(screen.queryByText('Transcript Alpha')).not.toBeInTheDocument()
    expect(screen.getByText('Transcript Beta')).toBeInTheDocument()
  })

  test('says so when the list could not be loaded, instead of looking empty', async () => {
    const user = userEventLib.setup()
    mockRefetch.mockResolvedValue(undefined)
    const data = {
      transcripts: [],
      transcriptsLoading: false,
      transcriptError: new Error('offline'),
      transcriptConnectionStatus: 'connecting',
      deleteTranscript: mockDeleteTranscript,
      refetchTranscripts: mockRefetch,
    }
    mockUseProjectsData.mockReturnValue(data)
    const { unmount } = renderTranscriptsPage()

    expect(screen.getByRole('alert')).toHaveTextContent("We couldn't load your transcripts")
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.queryByText('A page waiting for a voice')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Capture' })).not.toBeInTheDocument()
    // The button shows that it is working, and can be pressed again if that fails.
    vi.spyOn(console, 'error').mockImplementation(() => {})
    let fail!: (error: Error) => void
    mockRefetch.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject }))
    const button = screen.getByRole('button', { name: 'Try again' })
    await user.click(button)
    await user.click(button)
    expect(mockRefetch).toHaveBeenCalledTimes(1)
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(button.querySelector('.animate-spin')).toBeInTheDocument()
    await act(async () => fail(new Error('still offline')))
    expect(button).not.toHaveAttribute('aria-disabled')
    expect(button.querySelector('.animate-spin')).not.toBeInTheDocument()
    await user.click(button)
    expect(mockRefetch).toHaveBeenCalledTimes(2)
    unmount()

    mockUseProjectsData.mockReturnValue({ ...data, transcriptError: null })
    renderTranscriptsPage()
    expect(screen.getByText('A page waiting for a voice')).toBeInTheDocument()
  })
})
