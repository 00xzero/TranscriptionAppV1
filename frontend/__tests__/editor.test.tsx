import { afterEach, beforeEach, describe, expect, type Mock, test, vi } from 'vitest'
import { pointer } from './helpers/scrubPointer'
import React from 'react'
import { render, screen, waitFor, fireEvent, act, within } from '@testing-library/react'
import userEventLib from '@testing-library/user-event'
import EditorScreen from '../app/(app)/editor/[id]/EditorScreen'
import type { Transcript } from '@/contracts/db'
import * as supabaseQueries from '../lib/supabase/queries'
import { scrollToIndexMock, rangeChangedMock } from '../__mocks__/react-virtuoso'
import { TooltipProvider } from '../components/ui/tooltip'
import {
  makeProject,
  makeTranscript,
  projectProviderData,
  transcriptProviderData,
} from './projects/fixtures'
import { RealtimeScopeAbortError } from '@/lib/supabase/realtime'
import { CONFLICT_TOAST, STALE_TOAST } from '@/lib/people/errors'

const mockRouterReplace = vi.fn()
const mockToast = vi.fn()
const mockUseProjectsData = vi.fn()
const mockUseTranscriptsData = vi.fn()

vi.mock('@/lib/auth/AuthProvider', async () => (await import('@/__tests__/helpers/auth')).authProviderMock)
vi.mock('@/components/AudioPlayer', () => import('@/__mocks__/AudioPlayer'))
vi.mock('@/lib/projects/ProjectsProvider', () => ({
  useProjectsData: () => mockUseProjectsData(),
  useTranscriptsData: () => mockUseTranscriptsData(),
}))

vi.mock('@/components/ui/toaster', () => ({
  toast: (...args: unknown[]) => mockToast(...args),
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: mockRouterReplace,
  }),
}))

const makeJsonResponse = (data: unknown, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => data,
})

const makeExportResponse = (status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: {
    get: (name: string) => name.toLowerCase() === 'content-disposition'
      ? 'attachment; filename="test-export.docx"'
      : null,
  },
  blob: async () => new Blob(['test'], { type: 'application/octet-stream' }),
})

const deferred = <T,>() => {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })

  return { promise, resolve }
}

const mockRect = (
  el: HTMLElement,
  { left = 0, top = 0, width = 0, height = 0 }: { left?: number, top?: number, width?: number, height?: number }
) => {
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => { },
  })
}

const mockFetch = () => {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : (input as Request).url
    const method = (init?.method || 'GET').toUpperCase()
    if (url.includes('/media-url') && method === 'GET') {
      return makeJsonResponse({ url: 'http://example.com/audio.mp3' })
    }
    if (url.includes('/api/transcripts/') && url.includes('/export/') && method === 'GET') {
      return makeExportResponse()
    }
    return makeJsonResponse('Not found', 404)
  })
  // @ts-ignore
  global.fetch = fetchMock
  return fetchMock
}

describe('EditorPage - Phase 7 UI regressions', () => {
  const renderEditorScreen = (initialMetadata: Transcript | null = null) =>
    render(
      <TooltipProvider delayDuration={0}>
        <EditorScreen transcriptId="p1" initialMetadata={initialMetadata} />
      </TooltipProvider>
    )

  const waitForEditorContent = async () => {
    await screen.findByTestId('audio-player')
    const segmentsRendered = await screen.findAllByTestId('segment-card')
    expect(segmentsRendered.length).toBeGreaterThanOrEqual(2)
  }

  const collapseWaveform = async () => {
    const scrollContainer = document.querySelector('.overflow-auto') as HTMLElement
    expect(scrollContainer).not.toBeNull()

    Object.defineProperty(scrollContainer, 'scrollTop', {
      configurable: true,
      writable: true,
      value: 200,
    })

    fireEvent.scroll(scrollContainer)

    await waitFor(() => {
      expect(screen.getByRole('slider', { name: 'Audio scrubber' })).toBeInTheDocument()
    })
  }

  const expectActiveSegmentIndex = async (idx: number) => {
    await waitFor(() => {
      const cards = screen.getAllByTestId('segment-card')
      cards.forEach((card, cardIdx) => {
        if (cardIdx === idx) {
          expect(card.className).toContain('bg-trust-blue/10')
        } else {
          expect(card.className).not.toContain('bg-trust-blue/10')
        }
      })
    })
  }

  const openFindReplaceModalWithShortcut = async () => {
    fireEvent.keyDown(document, { key: 'f', metaKey: true })
    await screen.findByPlaceholderText(/Search text/i)
  }

  const openFindReplaceModalWithEvent = async () => {
    window.dispatchEvent(new CustomEvent('open-find-replace'))
    await screen.findByPlaceholderText(/Search text/i)
  }

  const waitForMatchSummary = async (summaryPattern: RegExp) => {
    await waitFor(() => {
      expect(screen.getByTestId('match-summary')).toHaveTextContent(summaryPattern)
    }, { timeout: 2500 })
  }

  beforeEach(() => {
    process.env.NEXT_PUBLIC_API_URL = 'http://localhost:8000'
    mockFetch()
    vi.clearAllMocks()
    const initialRows = async () => {
      // The text is read once the transcript is known to be finished.
      const read = supabaseQueries.fetchTranscriptData as Mock
      let turns = 0
      do await Promise.resolve()
      while (!read.mock.results.length && ++turns < 10)
      return (await read.mock.results.at(-1)?.value)?.items ?? []
    }
    ;(supabaseQueries.fetchSegmentWordSets as Mock).mockImplementation(async () =>
      (await initialRows()).map(({ id, revision = 0 }: { id: string; revision?: number }) => ({ id, revision, words: [] })))
    ;(supabaseQueries.fetchEditorSegmentSnapshot as Mock).mockImplementation(async () => ({
      segments: await initialRows(),
      speakers: await (supabaseQueries.fetchSpeakers as Mock).mock.results.at(-1)?.value ?? [],
    }))
    mockUseProjectsData.mockReturnValue(projectProviderData([]))
    mockUseTranscriptsData.mockReturnValue(
      transcriptProviderData([makeTranscript({ id: 'p1', title: 'Test Transcript' })])
    )
    scrollToIndexMock.mockClear()
    rangeChangedMock.mockClear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  test('opens Find/Replace via Cmd+F and via custom event', async () => {
    const user = userEventLib.setup()
    renderEditorScreen()

    await waitForEditorContent()
    await openFindReplaceModalWithShortcut()
    expect(screen.getByPlaceholderText(/Search text/i)).toBeInTheDocument()

    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByPlaceholderText(/Search text/i)).not.toBeInTheDocument()
    })

    await openFindReplaceModalWithEvent()
    expect(screen.getByPlaceholderText(/Search text/i)).toBeInTheDocument()

    // Close so this test leaves modal state clean
    await user.click(screen.getByText(/^ESC$/i))
    await waitFor(() => {
      expect(screen.queryByPlaceholderText(/Search text/i)).not.toBeInTheDocument()
    })
  })

  test('navigates away after the transcript is deleted', async () => {
    const user = userEventLib.setup()
    const data = transcriptProviderData([makeTranscript({ id: 'p1', title: 'Test Transcript' })])
    data.deleteTranscript.mockResolvedValueOnce(undefined)
    mockUseTranscriptsData.mockReturnValue(data)
    renderEditorScreen()
    await waitForEditorContent()

    await user.click(screen.getByRole('button', { name: /More options for Test Transcript/i }))
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    await user.click(await screen.findByRole('button', { name: 'Delete' }))

    await waitFor(() => {
      expect(mockRouterReplace).toHaveBeenCalledWith('/transcripts')
    })
  })

  test('a delete whose answer is lost stays open, and says it is not confirmed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const user = userEventLib.setup()
    const data = transcriptProviderData([makeTranscript({ id: 'p1', title: 'Test Transcript' })])
    data.deleteTranscript.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    mockUseTranscriptsData.mockReturnValue(data)
    renderEditorScreen()
    await waitForEditorContent()

    await user.click(screen.getByRole('button', { name: /More options for Test Transcript/i }))
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    const dialog = await screen.findByRole('alertdialog')
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('We couldn’t confirm that the transcript was deleted.')
    expect(mockRouterReplace).not.toHaveBeenCalled()
  })

  test('closes a scope-cancelled delete before cleanup handling or navigation', async () => {
    const user = userEventLib.setup()
    const data = transcriptProviderData([makeTranscript({ id: 'p1', title: 'Test Transcript' })])
    data.deleteTranscript.mockRejectedValueOnce(new RealtimeScopeAbortError())
    mockUseTranscriptsData.mockReturnValue(data)
    renderEditorScreen()
    await waitForEditorContent()

    await user.click(screen.getByRole('button', { name: /More options for Test Transcript/i }))
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    await user.click(await screen.findByRole('button', { name: 'Delete' }))

    await waitFor(() => {
      expect(screen.queryByText('Delete "Test Transcript"?')).not.toBeInTheDocument()
    })
    expect(mockToast).not.toHaveBeenCalled()
    expect(mockRouterReplace).not.toHaveBeenCalled()
  })

  test('opens Move with the latest project location from the shared provider', async () => {
    const user = userEventLib.setup()
    const projectA = makeProject({ id: 'project-a', name: 'Project A' })
    const projectB = makeProject({ id: 'project-b', name: 'Project B' })
    mockUseProjectsData.mockReturnValue(projectProviderData([projectA, projectB]))
    let data = transcriptProviderData([
      makeTranscript({ id: 'p1', title: 'Test Transcript', project_id: 'project-a' }),
    ])
    mockUseTranscriptsData.mockImplementation(() => data)
    const view = renderEditorScreen()
    await waitForEditorContent()

    data = transcriptProviderData([
      makeTranscript({ id: 'p1', title: 'Test Transcript', project_id: 'project-b' }),
    ])
    view.rerender(
      <TooltipProvider delayDuration={0}>
        <EditorScreen transcriptId="p1" />
      </TooltipProvider>
    )

    await user.click(screen.getByRole('button', { name: /More options for Test Transcript/i }))
    await user.click(await screen.findByRole('menuitem', { name: 'Move to Project…' }))

    expect(screen.getByRole('treeitem', { name: 'Project B' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('button', { name: 'Move' })).toBeDisabled()
  })

  test.each(['{Enter}', ' '])('exposes the title as a heading and starts editing with %s', async (key) => {
    const user = userEventLib.setup()
    renderEditorScreen()
    await waitForEditorContent()
    const heading = screen.getByRole('heading', { level: 1, name: 'Test Transcript' })
    const button = screen.getByRole('button', { name: 'Test Transcript' })
    expect(heading).toContainElement(button)
    expect(button).toHaveAccessibleDescription('Press Enter or Space to edit title')
    button.focus()
    await user.keyboard(key)
    const input = screen.getByRole('textbox', { name: 'Transcript title' })
    await waitFor(() => expect(input).toHaveFocus())
    await user.keyboard('{Escape}')
    expect(screen.getByRole('heading', { level: 1, name: 'Test Transcript' })).toBeInTheDocument()
  })

  test('synchronizes a successfully saved title into the shared transcript provider', async () => {
    const user = userEventLib.setup()
    const transcript = makeTranscript({ id: 'p1', title: 'Test Transcript' })
    const data = transcriptProviderData([transcript])
    mockUseTranscriptsData.mockReturnValue(data)
    renderEditorScreen()
    await waitForEditorContent()

    await user.click(await screen.findByRole('button', { name: 'Test Transcript' }))
    const input = screen.getByRole('textbox', { name: 'Transcript title' })
    await user.clear(input)
    await user.type(input, 'Renamed transcript{enter}')

    await waitFor(() => expect(data.mutateTranscripts).toHaveBeenCalledTimes(1))
    const updateProvider = data.mutateTranscripts.mock.calls[0][0]
    expect(updateProvider([transcript])).toEqual([
      expect.objectContaining({ id: 'p1', title: 'Renamed transcript' }),
    ])
  })

  test('reopens the waveform and scrolls to top via the header custom event', async () => {
    renderEditorScreen()

    await waitForEditorContent()
    await collapseWaveform()

    const scrollContainer = document.querySelector('.overflow-auto') as HTMLElement
    expect(scrollContainer).not.toBeNull()
    scrollContainer.scrollTo = vi.fn()

    window.dispatchEvent(new CustomEvent('editor-scroll-to-top'))

    await waitFor(() => {
      expect(screen.getByRole('slider', { name: 'Audio scrubber' }).parentElement).toHaveAttribute('inert')
    })
    expect(scrollContainer.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'auto' })
  })

  test('keeps the waveform expanded before most of the player scrolls away', async () => {
    renderEditorScreen()

    await waitForEditorContent()

    const scrollContainer = document.querySelector('.overflow-auto') as HTMLElement
    expect(scrollContainer).not.toBeNull()
    Object.defineProperty(scrollContainer, 'scrollTop', {
      configurable: true,
      writable: true,
      value: 120,
    })

    fireEvent.scroll(scrollContainer)

    expect(screen.getByRole('slider', { name: 'Audio scrubber' }).parentElement).toHaveAttribute('inert')
    expect(screen.getByTestId('audio-player')).toBeInTheDocument()
  })

  test('supports debounced search, arrow navigation, whole-word filtering, and clear', async () => {
    const user = userEventLib.setup()
    renderEditorScreen()

    await waitForEditorContent()
    await openFindReplaceModalWithShortcut()

    const findInput = screen.getByPlaceholderText(/Search text/i) as HTMLInputElement
    await user.type(findInput, 'hell')

    // Wait for debounced search to settle
    await waitForMatchSummary(/1 of 3 matches/i)

    fireEvent.keyDown(document, { key: 'ArrowDown' })
    await waitForMatchSummary(/2 of 3 matches/i)

    await user.click(screen.getByRole('button', { name: /Whole Word/i }))
    await waitForMatchSummary(/0 matches/i)

    await user.click(screen.getByRole('button', { name: /Clear/i }))

    expect(findInput.value).toBe('')
    expect(screen.getByTestId('match-summary')).toHaveTextContent('')
    expect(screen.queryByPlaceholderText(/Replacement/i)).not.toBeInTheDocument()
  })

  test('Match Case leaves out words written the other way', async () => {
    const user = userEventLib.setup()
    renderEditorScreen()
    await waitForEditorContent()
    await openFindReplaceModalWithShortcut()
    await user.type(screen.getByPlaceholderText(/Search text/i), 'hello')
    await waitForMatchSummary(/1 of 3 matches/i)

    await user.click(screen.getByRole('button', { name: /Match Case/i }))
    await waitForMatchSummary(/1 of 2 matches/i)
  })

  test('Space plays and pauses, except while typing', async () => {
    renderEditorScreen()
    await waitForEditorContent()
    const play = await screen.findByRole('button', { name: 'Play' })

    fireEvent.keyDown(document.body, { key: ' ' })
    await waitFor(() => expect(play).toHaveAccessibleName('Pause'))
    fireEvent.keyDown(document.body, { key: ' ' })
    await waitFor(() => expect(play).toHaveAccessibleName('Play'))

    fireEvent.click(screen.getAllByRole('button', { name: /^Edit transcript text/ })[0])
    fireEvent.keyDown(await screen.findByRole('textbox', { name: /^Transcript text/ }), { key: ' ' })
    expect(play).toHaveAccessibleName('Play')
  })

  test('treats accented letters as word characters in whole-word mode', async () => {
    const user = userEventLib.setup()
    ;(supabaseQueries.fetchTranscriptData as Mock).mockResolvedValueOnce({
      items: [
        { id: 'u1', start_ms: 0, end_ms: 3000, text: 'mañana ana', transcript_id: 'p1', speaker_id: null },
      ],
    })

    renderEditorScreen()

    await screen.findByTestId('audio-player')
    await screen.findByTestId('segment-card')
    await openFindReplaceModalWithShortcut()

    const findInput = screen.getByPlaceholderText(/Search text/i) as HTMLInputElement
    await user.type(findInput, 'ana')
    await waitForMatchSummary(/1 of 2 matches/i)

    await user.click(screen.getByRole('button', { name: /Whole Word/i }))
    await waitForMatchSummary(/1 of 1 matches/i)
  })

  test('treats Arabic letters as word characters in whole-word mode', async () => {
    const user = userEventLib.setup()
    ;(supabaseQueries.fetchTranscriptData as Mock).mockResolvedValueOnce({
      items: [
        { id: 'u1', start_ms: 0, end_ms: 3000, text: 'مرحبا حب', transcript_id: 'p1', speaker_id: null },
      ],
    })

    renderEditorScreen()

    await screen.findByTestId('audio-player')
    await screen.findByTestId('segment-card')
    await openFindReplaceModalWithShortcut()

    const findInput = screen.getByPlaceholderText(/Search text/i) as HTMLInputElement
    await user.type(findInput, 'حب')
    await waitForMatchSummary(/1 of 2 matches/i)

    await user.click(screen.getByRole('button', { name: /Whole Word/i }))
    await waitForMatchSummary(/1 of 1 matches/i)
  })

  test('sets audio source before transcript data resolves', async () => {
    const transcriptDeferred = deferred<{
      items: Array<{ id: string; start_ms: number; end_ms: number; text: string; transcript_id: string; speaker_id: null }>
    }>()
    ;(supabaseQueries.fetchTranscriptData as Mock).mockReturnValueOnce(transcriptDeferred.promise)

    renderEditorScreen()

    await waitFor(() => {
      expect(screen.getByTestId('audio-player')).toHaveAttribute('data-src', 'http://example.com/audio.mp3')
    })
    expect(screen.queryByTestId('segment-card')).not.toBeInTheDocument()

    await act(async () => {
      transcriptDeferred.resolve({
        items: [
          { id: 's1', start_ms: 0, end_ms: 2000, text: 'hello world. Hello again.', transcript_id: 'p1', speaker_id: null },
          { id: 's2', start_ms: 2000, end_ms: 4000, text: 'world says hello.', transcript_id: 'p1', speaker_id: null },
        ],
      })
    })

    const segmentsRendered = await screen.findAllByTestId('segment-card')
    expect(segmentsRendered.length).toBeGreaterThanOrEqual(2)
  })

  test('uses the normalized transcript duration as the waveform-backed audio hint', async () => {
    ;(supabaseQueries.fetchTranscriptById as Mock).mockResolvedValueOnce(makeTranscript({
      id: 'p1',
      title: 'Test Transcript',
      status: 'completed',
      duration_seconds: 78,
      waveform_status: 'ready',
    }))
    const fetchMock = global.fetch as Mock
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : (input as Request).url
      const method = (init?.method || 'GET').toUpperCase()
      if (url.includes('/media-url') && method === 'GET') {
        return makeJsonResponse({ url: 'http://example.com/audio.mp3' })
      }
      if (url.includes('/waveform-url') && method === 'GET') {
        return makeJsonResponse({ url: 'http://example.com/waveform.json' })
      }
      if (url === 'http://example.com/waveform.json') {
        return makeJsonResponse({
          version: 1,
          duration_seconds: 67,
          points_per_second: 10,
          peaks: [0.1, 0.4, 0.2],
        })
      }
      return makeJsonResponse('Not found', 404)
    })

    renderEditorScreen()

    await waitFor(() => {
      expect(screen.getByTestId('audio-player')).toHaveAttribute('data-duration-hint', '78')
      expect(screen.getByTestId('audio-player')).toHaveAttribute(
        'data-prefer-larger-duration-hint',
        'true'
      )
    })
  })

  test('offers Retry when the text fails, even once the audio is ready, and shows it with its words', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    ;(supabaseQueries.fetchTranscriptData as Mock).mockRejectedValueOnce(new Error('DB timeout'))
    renderEditorScreen(makeTranscript({ id: 'p1', title: 'Test Transcript', status: 'completed' }))

    expect(await screen.findByTestId('audio-player')).toHaveAttribute('data-src', 'http://example.com/audio.mp3')
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load the transcript")
    expect(screen.queryByTestId('segment-card')).not.toBeInTheDocument()
    expect(screen.queryByText(/DB timeout/)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect((await screen.findAllByTestId('segment-card')).length).toBeGreaterThanOrEqual(2)
    expect(supabaseQueries.fetchSegmentWordSets).toHaveBeenCalledTimes(2)
    expect(screen.queryByText("Couldn't load the transcript")).not.toBeInTheDocument()
    expect(mockToast).not.toHaveBeenCalled()
    expect(error).toHaveBeenCalled()
  })

  test('shows the text when the audio link fails, and Retry brings the player', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const answer = global.fetch as Mock
    answer.mockImplementationOnce(async () => makeJsonResponse({}, 500))
    renderEditorScreen()

    expect((await screen.findAllByTestId('segment-card')).length).toBeGreaterThanOrEqual(2)
    expect(await screen.findByText("Couldn't load the audio")).toBeInTheDocument()
    expect(screen.queryByTestId('audio-player')).not.toBeInTheDocument()
    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Couldn't load the audio" }))

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByTestId('audio-player')).toBeInTheDocument()
    expect(screen.queryByText("Couldn't load the audio")).not.toBeInTheDocument()
  })

  test('the floating Play retries a failed audio link and starts at the segment clicked meanwhile', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    ;(global.fetch as Mock).mockImplementationOnce(async () => makeJsonResponse({}, 500))
    renderEditorScreen()
    await screen.findByText("Couldn't load the audio")
    expect(screen.queryByRole('button', { name: 'Play' })).not.toBeInTheDocument()

    const cards = await screen.findAllByTestId('segment-card')
    fireEvent.click(cards[1])
    fireEvent.click(screen.getByRole('button', { name: /Retry and play/ }))

    expect(await screen.findByTestId('audio-player')).toBeInTheDocument()
    const pause = await screen.findByRole('button', { name: 'Pause' })
    expect(pause.closest('.absolute')).toHaveTextContent('00:00:02 / 00:01:00')
  })

  test('the player controls are off while there is no audio, and come back with it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const answer = global.fetch as Mock
    const retried = deferred<unknown>()
    answer
      .mockImplementationOnce(async () => makeJsonResponse({}, 500))
      .mockImplementationOnce(() => retried.promise)
      .mockImplementationOnce(async () => makeJsonResponse({ url: 'http://example.com/audio.mp3' }))
    renderEditorScreen()
    await screen.findByText("Couldn't load the audio")
    const seeks = () => [/Rewind/, /Forward/].map((name) => screen.getByRole('button', { name }))
    seeks().forEach((button) => expect(button).toBeDisabled())

    // Off for as long as the retry takes, and again if it fails.
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(screen.getByRole('button', { name: 'Play (loading the audio)' })).toBeInTheDocument()
    seeks().forEach((button) => expect(button).toBeDisabled())
    await act(async () => { retried.resolve(makeJsonResponse({}, 500)) })
    expect(screen.getByRole('button', { name: /Retry and play/ })).toBeInTheDocument()
    seeks().forEach((button) => expect(button).toBeDisabled())

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByTestId('audio-player')).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Play' })).toBeInTheDocument()
    seeks().forEach((button) => expect(button).toBeEnabled())
  })

  test('Find/Replace never counts matches in text that is not there, and searches it once it is', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const read = supabaseQueries.fetchTranscriptData as Mock
    const retried = deferred<unknown>()
    read.mockRejectedValueOnce(new Error('DB timeout')).mockImplementationOnce(() => retried.promise)
    renderEditorScreen(makeTranscript({ id: 'p1', title: 'Test Transcript', status: 'completed' }))
    await screen.findByText("Couldn't load the transcript")

    await openFindReplaceModalWithShortcut()
    const dialog = screen.getByRole('dialog', { name: /find and replace/i })
    const input = screen.getByPlaceholderText(/Search text/i)
    fireEvent.change(input, { target: { value: 'hello' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(within(dialog).getByRole('alert')).toHaveTextContent("Couldn't load the transcript")
    expect(dialog).not.toHaveTextContent(/matches/)

    const arrow = within(dialog).getByRole('button', { name: 'Retry loading the transcript' })
    fireEvent.click(arrow)
    expect(arrow).toHaveAttribute('aria-disabled', 'true')
    expect(input).toHaveFocus()
    expect(dialog).not.toHaveTextContent(/matches/)

    await act(async () => {
      retried.resolve({ items: [
        { id: 's1', start_ms: 0, end_ms: 2000, text: 'hello world', transcript_id: 'p1', speaker_id: null },
      ] })
    })
    await waitForMatchSummary(/1 of 1 matches/)
  })

  test('renders segments normally when speakers fetch fails silently', async () => {
    ;(supabaseQueries.fetchSpeakers as Mock).mockRejectedValueOnce(new Error('Network error'))

    renderEditorScreen()

    await waitForEditorContent()
    expect(screen.queryByText(/Error:/)).not.toBeInTheDocument()
  })

  test('renders segments normally when transcript metadata fetch fails', async () => {
    ;(supabaseQueries.fetchTranscriptById as Mock).mockRejectedValueOnce(new Error('Network error'))

    renderEditorScreen()

    await waitForEditorContent()
    expect(screen.queryByText(/Error:/)).not.toBeInTheDocument()
  })

  test('renders without error when transcript returns empty items', async () => {
    ;(supabaseQueries.fetchTranscriptData as Mock).mockResolvedValueOnce({
      items: [],
    })

    renderEditorScreen()

    await waitFor(() => {
      expect(screen.getByTestId('audio-player')).toHaveAttribute('data-src', 'http://example.com/audio.mp3')
    })
    await act(async () => {})
    expect(screen.queryByTestId('segment-card')).not.toBeInTheDocument()
    expect(screen.queryByText(/Error:/)).not.toBeInTheDocument()
  })

  test('disables replace actions while search input is still debouncing', async () => {
    const user = userEventLib.setup()
    renderEditorScreen()

    await waitForEditorContent()
    await openFindReplaceModalWithShortcut()

    const findInput = screen.getByPlaceholderText(/Search text/i) as HTMLInputElement
    await user.type(findInput, 'hello')
    await waitForMatchSummary(/1 of 3 matches/i)

    const replaceInput = await screen.findByPlaceholderText(/Replacement/i)
    await user.type(replaceInput, 'earth')

    // Change search term; controls should disable until the new term is committed.
    await user.type(findInput, 'z')
    expect(screen.getByTestId('match-summary')).toHaveTextContent(/Searching/i)

    const replaceBtn = screen.getByRole('button', { name: /^Replace$/i })
    const replaceAllBtn = screen.getByRole('button', { name: /Replace all/i })
    expect(replaceBtn).toBeDisabled()
    expect(replaceAllBtn).toBeDisabled()

    await user.click(replaceBtn)
    await user.click(replaceAllBtn)
    expect(supabaseQueries.setSegmentTexts).not.toHaveBeenCalled()

    await waitForMatchSummary(/0 matches/i)
    expect(replaceBtn).toBeDisabled()
    expect(replaceAllBtn).toBeDisabled()
  })

  test('uses Enter to commit new term first, then close on result selection', async () => {
    const user = userEventLib.setup()
    renderEditorScreen()

    await waitForEditorContent()
    await openFindReplaceModalWithShortcut()

    const findInput = screen.getByPlaceholderText(/Search text/i) as HTMLInputElement
    await user.type(findInput, 'hello')

    // First Enter commits the new term and keeps the modal open.
    fireEvent.keyDown(findInput, { key: 'Enter' })
    expect(screen.getByPlaceholderText(/Search text/i)).toBeInTheDocument()
    await waitForMatchSummary(/1 of 3 matches/i)
    expect(screen.getByPlaceholderText(/Search text/i)).toBeInTheDocument()

    // Second Enter on the committed term selects current result and closes.
    fireEvent.keyDown(findInput, { key: 'Enter' })
    await waitFor(() => {
      expect(screen.queryByPlaceholderText(/Search text/i)).not.toBeInTheDocument()
    })
  })

  test('keeps Find/Replace open on Enter when committed term has no matches', async () => {
    const user = userEventLib.setup()
    renderEditorScreen()

    await waitForEditorContent()
    await openFindReplaceModalWithShortcut()

    const findInput = screen.getByPlaceholderText(/Search text/i) as HTMLInputElement
    await user.type(findInput, 'hello')
    await waitForMatchSummary(/1 of 3 matches/i)

    await user.clear(findInput)
    await user.type(findInput, 'zzzz_no_match')
    fireEvent.keyDown(findInput, { key: 'Enter' })

    await waitForMatchSummary(/0 matches/i)
    expect(screen.getByPlaceholderText(/Search text/i)).toBeInTheDocument()
  })

  test('preserves Find/Replace state when closing and reopening', async () => {
    const user = userEventLib.setup()
    renderEditorScreen()

    await waitForEditorContent()
    await openFindReplaceModalWithShortcut()

    const findInput = screen.getByPlaceholderText(/Search text/i) as HTMLInputElement
    await user.type(findInput, 'hello')
    await waitForMatchSummary(/1 of 3 matches/i)

    const replaceInput = await screen.findByPlaceholderText(/Replacement/i)
    await user.type(replaceInput, 'earth')

    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByPlaceholderText(/Search text/i)).not.toBeInTheDocument()
    })

    await openFindReplaceModalWithShortcut()

    expect(screen.getByDisplayValue('hello')).toBeInTheDocument()
    expect(screen.getByDisplayValue('earth')).toBeInTheDocument()
    await waitForMatchSummary(/1 of 3 matches/i)
  })

  test('clicking a Find result scrolls to the segment as the dialog closes', async () => {
    renderEditorScreen()
    await waitForEditorContent()
    await openFindReplaceModalWithShortcut()
    const input = screen.getByPlaceholderText(/Search text/i)
    fireEvent.change(input, { target: { value: 'hello' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitForMatchSummary(/1 of 3 matches/i)
    scrollToIndexMock.mockClear()
    fireEvent.click(screen.getAllByTitle('Jump to this match').at(-1)!)
    expect(scrollToIndexMock).toHaveBeenCalledTimes(1)
    expect(scrollToIndexMock).toHaveBeenCalledWith(expect.objectContaining({ index: 1 }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('replaces one match and then replaces all remaining matches', async () => {
    const user = userEventLib.setup()
    renderEditorScreen()

    await waitForEditorContent()
    await openFindReplaceModalWithShortcut()

    const findInput = screen.getByPlaceholderText(/Search text/i) as HTMLInputElement
    await user.type(findInput, 'hello')
    await waitForMatchSummary(/1 of 3 matches/i)

    const replaceInput = await screen.findByPlaceholderText(/Replacement/i)
    await user.type(replaceInput, 'earth')

    await user.click(screen.getByRole('button', { name: /^Replace$/i }))
    // Every segment's text written so far, across however many writes.
    const writtenEdits = () => (supabaseQueries.setSegmentTexts as Mock).mock.calls.flatMap(([edits]) => edits)
    await waitFor(() => {
      expect(writtenEdits()).toHaveLength(1)
    }, { timeout: 1500 })
    await waitForMatchSummary(/of 2 matches/i)

    const replaceAllBtn = screen.getByRole('button', { name: /Replace all/i })
    await user.click(replaceAllBtn)

    // Replace All writes its segments together, as one step.
    await waitFor(() => {
      expect(writtenEdits()).toHaveLength(3)
    }, { timeout: 1500 })
    expect(supabaseQueries.setSegmentTexts).toHaveBeenCalledTimes(2)
  })

  test('opens Export modal via custom event and closes with Escape', async () => {
    renderEditorScreen()

    await waitForEditorContent()

    window.dispatchEvent(new CustomEvent('open-export'))
    await screen.findByText(/Export Transcript/i)

    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByText(/Export Transcript/i)).not.toBeInTheDocument()
    })
  })

  test('ignores Cmd+F while Export modal is open', async () => {
    renderEditorScreen()

    await waitForEditorContent()

    window.dispatchEvent(new CustomEvent('open-export'))
    await screen.findByText(/Export Transcript/i)

    fireEvent.keyDown(document, { key: 'f', metaKey: true })
    expect(screen.queryByPlaceholderText(/Search text/i)).not.toBeInTheDocument()

    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByText(/Export Transcript/i)).not.toBeInTheDocument()
    })
  })

  test('auto-exits segment edit mode when opening Export', async () => {
    const user = userEventLib.setup()
    renderEditorScreen()

    await waitForEditorContent()

    const editButtons = screen.getAllByRole('button', { name: /Edit transcript text/i })
    await user.click(editButtons[0])
    await waitFor(() => {
      expect(document.querySelector('[data-testid="segment-card"] textarea')).not.toBeNull()
    })

    window.dispatchEvent(new CustomEvent('open-export'))
    await screen.findByText(/Export Transcript/i)

    expect(document.querySelector('[data-testid="segment-card"] textarea')).toBeNull()
  })

  test('does not open Export or prevent default for Ctrl+Alt+E while typing', async () => {
    const user = userEventLib.setup()
    renderEditorScreen()

    await waitForEditorContent()

    const editButtons = screen.getAllByRole('button', { name: /Edit transcript text/i })
    await user.click(editButtons[0])
    const textarea = await waitFor(() => {
      const el = document.querySelector('[data-testid="segment-card"] textarea')
      expect(el).not.toBeNull()
      return el as HTMLTextAreaElement
    })

    const event = new KeyboardEvent('keydown', {
      key: 'e',
      ctrlKey: true,
      altKey: true,
      bubbles: true,
      cancelable: true,
    })
    const preventDefaultSpy = vi.spyOn(event, 'preventDefault')

    textarea.dispatchEvent(event)

    expect(preventDefaultSpy).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
    expect(screen.queryByText(/Export Transcript/i)).not.toBeInTheDocument()
  })

  test('auto-exits segment edit mode when opening Find/Replace', async () => {
    const user = userEventLib.setup()
    renderEditorScreen()

    await waitForEditorContent()

    const editButtons = screen.getAllByRole('button', { name: /Edit transcript text/i })
    await user.click(editButtons[0])
    await waitFor(() => {
      expect(document.querySelector('[data-testid="segment-card"] textarea')).not.toBeNull()
    })

    fireEvent.keyDown(document, { key: 'f', metaKey: true })
    await screen.findByPlaceholderText(/Search text/i)

    expect(document.querySelector('[data-testid="segment-card"] textarea')).toBeNull()
  })

  test('preserves redo when undo invalidates a composition in the same segment', async () => {
    const user = userEventLib.setup()
    renderEditorScreen()
    await waitForEditorContent()
    await user.click(screen.getAllByRole('button', { name: /Edit transcript text/i })[0])
    const textarea = screen.getByRole('textbox', { name: /Transcript text/i }) as HTMLTextAreaElement
    const original = textarea.value
    const edited = original + '!'
    fireEvent.change(textarea, { target: { value: edited } })
    await waitFor(() => expect(supabaseQueries.setSegmentTexts).toHaveBeenCalledTimes(1))

    fireEvent.compositionStart(textarea)
    fireEvent.change(textarea, { target: { value: edited + 'に' } })
    fireEvent(textarea, new InputEvent('beforeinput', { inputType: 'historyUndo', bubbles: true, cancelable: true }))
    await waitFor(() => expect(textarea.value).toBe(original))

    fireEvent.compositionEnd(textarea)
    fireEvent.input(textarea, { inputType: 'insertCompositionText', target: { value: edited + '日本' } })
    expect(textarea.value).toBe(original)
    fireEvent(textarea, new InputEvent('beforeinput', { inputType: 'historyRedo', bubbles: true, cancelable: true }))
    await waitFor(() => expect(textarea.value).toBe(edited))

    expect((supabaseQueries.setSegmentTexts as Mock).mock.calls.flatMap(([edits]) => edits.map(
      (edit: { text: string }) => edit.text,
    ))).toEqual([edited, original, edited])
  })

  test('the header speaker summary opens the sidebar, whose jumps scroll once to the turn', async () => {
    const user = userEventLib.setup()
    renderEditorScreen()
    await waitForEditorContent()

    const summary = screen.getByRole('button', { name: /^Speakers:/ })
    await user.click(summary)
    const panel = screen.getByRole('complementary', { name: 'Speakers' })
    expect(summary).toHaveAttribute('aria-expanded', 'true')
    expect(within(panel).getByRole('heading', { name: 'Speakers' })).toHaveFocus()

    // The quietest speaker: the case the sidebar is for.
    const rows = within(panel).getAllByRole('button', { name: /of talk time/ })
    await user.click(rows[rows.length - 1])
    scrollToIndexMock.mockClear()
    await user.click(within(panel).getByRole('button', { name: /Go to turn 1/ }))

    const cards = screen.getAllByTestId('segment-card')
    const activeIndex = cards.findIndex((card) => card.className.includes('bg-trust-blue/10'))
    expect(activeIndex).toBeGreaterThanOrEqual(0)
    expect(scrollToIndexMock).toHaveBeenCalledTimes(1)
    expect(scrollToIndexMock).toHaveBeenCalledWith(expect.objectContaining({ index: activeIndex }))

    await user.keyboard('{Escape}')
    // Kept mounted to animate out, but inert: out of the tab order and the accessibility tree.
    expect(panel).toHaveAttribute('inert')
    expect(summary).toHaveAttribute('aria-expanded', 'false')
    expect(summary).toHaveFocus()
  })

  test("the speaker popover's panel button opens the sidebar on that speaker's turn", async () => {
    const user = userEventLib.setup()
    renderEditorScreen()
    await waitForEditorContent()

    const trigger = screen.getAllByRole('button', { name: /Change speaker/i })[0]
    const speakerName = trigger.getAttribute('aria-label')!.match(/\((.*)\)/)![1]
    await user.click(trigger)
    const popover = await screen.findByRole('dialog', { name: /Speaker assignment/i })
    await user.click(within(popover).getByRole('button', { name: 'Show in speakers panel' }))

    expect(screen.queryByRole('dialog', { name: /Speaker assignment/i })).not.toBeInTheDocument()
    const panel = screen.getByRole('complementary', { name: 'Speakers' })
    expect(panel).not.toHaveAttribute('inert')
    const row = within(panel).getByRole('button', { name: new RegExp(`^${speakerName}`) })
    expect(row).toHaveAttribute('aria-expanded', 'true')
    expect(within(panel).getByText(/^turn 1 of \d+$/)).toBeInTheDocument()
    await waitFor(() => expect(row).toHaveFocus())
  })

  test('the rendered recovery toast explains a refused speaker change and cleared history', async () => {
    const actualToaster = await vi.importActual<typeof import('@/components/ui/toaster')>('@/components/ui/toaster')
    const stamp = '2024-01-01T00:00:00Z'
    const rows = ['sp1', 'sp2'].map((speaker_id, index) => ({
      id: `s${index + 1}`, transcript_id: 'p1', user_id: 'u1', speaker_id, diarization_index: index,
      start_ms: index * 2000, end_ms: (index + 1) * 2000, text: `Original text ${index + 1}`,
      is_edited: false, is_filler: false, algo_version: 'test', revision: 0, created_at: stamp, updated_at: stamp,
    }))
    ;(supabaseQueries.fetchTranscriptData as Mock).mockResolvedValueOnce({ items: rows })
    const speakers = rows.map((row, index) => ({
      id: row.speaker_id, transcript_id: 'p1', user_id: 'u1', ordinal: index + 1,
      custom_label: null, person_id: null, diarization_index: index, created_at: stamp, updated_at: stamp,
    }))
    ;(supabaseQueries.fetchSpeakers as Mock).mockResolvedValueOnce(speakers)
    ;(supabaseQueries.fetchEditorSegmentSnapshot as Mock).mockResolvedValueOnce({
      segments: [rows[0], { ...rows[1], text: 'Saved by someone else' }], speakers,
    })
    let refuse!: () => void
    ;(supabaseQueries.reassignSegments as Mock).mockImplementationOnce(() => new Promise((_, reject) => {
      refuse = () => reject({ code: 'SP002' })
    }))
    mockToast.mockImplementation(actualToaster.toast)
    const toaster = render(<actualToaster.Toaster />)
    try {
      renderEditorScreen()
      await waitForEditorContent()
      fireEvent.click(await screen.findByRole('button', { name: 'Test Transcript' }))
      const title = screen.getByRole('textbox', { name: 'Transcript title' })
      fireEvent.change(title, { target: { value: 'Renamed transcript' } })
      fireEvent.keyDown(title, { key: 'Enter' })
      await screen.findByRole('button', { name: 'Renamed transcript' })

      const [first, second] = screen.getAllByTestId('segment-card')
      fireEvent.click(within(first).getByRole('button', { name: /Change speaker/i }))
      const picker = await screen.findByRole('dialog', { name: 'Speaker assignment' })
      await userEventLib.setup().click(within(picker).getByRole('tab', { name: 'This segment' }))
      fireEvent.click(within(picker).getByRole('option', { name: 'Speaker 2' }))
      await waitFor(() => expect(refuse).toBeDefined())

      fireEvent.click(within(second).getByRole('button', { name: /edit/i }))
      fireEvent.change(within(second).getByRole('textbox'), { target: { value: 'My unsaved edit' } })
      await act(async () => refuse())

      const sticky = (await screen.findByText('Your edit wasn’t saved', { selector: '[data-recovery-toast] *' }))
        .closest('[data-recovery-toast]') as HTMLElement
      expect(sticky).toHaveTextContent("Couldn't change the speaker. Undo history cleared.")
      expect(within(sticky).getByText('My unsaved edit')).toBeVisible()
      expect(within(sticky).getByRole('button', { name: 'Copy text' })).toBeVisible()
      // The draft has moved into the toast: reloading or closing the tab still asks first.
      const unloadBlocked = () => {
        const event = new Event('beforeunload', { cancelable: true })
        window.dispatchEvent(event)
        return event.defaultPrevented
      }
      expect(unloadBlocked()).toBe(true)
      fireEvent.click(within(sticky).getByRole('button', { name: 'Close' }))
      expect(actualToaster.retainedToastTexts()).toEqual([])
      await waitFor(() => expect(unloadBlocked()).toBe(false))
    } finally {
      toaster.unmount()
      actualToaster.__resetToastsForTesting()
      mockToast.mockReset()
    }
  })

  test.each(['people', 'title'] as const)('a recovered draft still reports %s that could not be refreshed', async (failedRead) => {
    const stamp = '2024-01-01T00:00:00Z'
    const rows = ['sp1', 'sp2'].map((speaker_id, index) => ({
      id: `s${index + 1}`, transcript_id: 'p1', user_id: 'u1', speaker_id, diarization_index: index,
      start_ms: index * 2000, end_ms: (index + 1) * 2000, text: `Original text ${index + 1}`,
      is_edited: false, is_filler: false, algo_version: 'test', revision: 0, created_at: stamp, updated_at: stamp,
    }))
    ;(supabaseQueries.fetchTranscriptData as Mock).mockResolvedValueOnce({ items: rows })
    const speakers = rows.map((row, index) => ({
      id: row.speaker_id, transcript_id: 'p1', user_id: 'u1', ordinal: index + 1,
      custom_label: null, person_id: null, diarization_index: index, created_at: stamp, updated_at: stamp,
    }))
    ;(supabaseQueries.fetchSpeakers as Mock).mockResolvedValueOnce(speakers)
    ;(supabaseQueries.fetchEditorSegmentSnapshot as Mock).mockResolvedValueOnce({
      segments: [rows[0], { ...rows[1], text: 'Saved by someone else' }], speakers,
    })
    let refuse!: () => void
    ;(supabaseQueries.reassignSegments as Mock).mockImplementationOnce(() => new Promise((_, reject) => {
      refuse = () => reject({ code: 'SP002' })
    }))
    renderEditorScreen()
    await waitForEditorContent()
    const repairRead = failedRead === 'people' ? supabaseQueries.fetchEditorPeopleContext : supabaseQueries.fetchTranscriptById
    ;(repairRead as Mock).mockRejectedValueOnce({ code: '42501' })

    const [first, second] = screen.getAllByTestId('segment-card')
    fireEvent.click(within(first).getByRole('button', { name: /Change speaker/i }))
    const picker = await screen.findByRole('dialog', { name: 'Speaker assignment' })
    await userEventLib.setup().click(within(picker).getByRole('tab', { name: 'This segment' }))
    fireEvent.click(within(picker).getByRole('option', { name: 'Speaker 2' }))
    await waitFor(() => expect(refuse).toBeDefined())

    fireEvent.click(within(second).getByRole('button', { name: /edit/i }))
    fireEvent.change(within(second).getByRole('textbox'), { target: { value: 'My unsaved edit' } })
    await act(async () => refuse())

    await waitFor(() => expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Your edit wasn’t saved', recovery: expect.anything(),
    })))
    await waitFor(() => expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: STALE_TOAST })))
    expect(mockToast).not.toHaveBeenCalledWith(expect.objectContaining({ title: CONFLICT_TOAST }))
  })

  test('auto-closes speaker popover when opening Find/Replace', async () => {
    const user = userEventLib.setup()
    renderEditorScreen()

    await waitForEditorContent()

    await user.click(screen.getAllByRole('button', { name: /Change speaker/i })[0])
    await screen.findByRole('dialog', { name: /Speaker assignment/i })

    fireEvent.keyDown(document, { key: 'f', metaKey: true })
    await screen.findByPlaceholderText(/Search text/i)

    expect(screen.queryByRole('dialog', { name: /Speaker assignment/i })).not.toBeInTheDocument()
  })

  test('focuses the speaker search input on open and closes on Escape', async () => {
    const user = userEventLib.setup()
    renderEditorScreen()

    await waitForEditorContent()

    const trigger = screen.getAllByRole('button', { name: /Change speaker/i })[0]
    await user.click(trigger)

    const popover = await screen.findByRole('dialog', { name: /Speaker assignment/i })
    const searchInput = screen.getByRole('combobox', { name: /Search or add a person/i })

    expect(popover).toBeInTheDocument()
    await waitFor(() => {
      expect(searchInput).toHaveFocus()
    })

    fireEvent.keyDown(popover, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /Speaker assignment/i })).not.toBeInTheDocument()
    })
    await waitFor(() => {
      expect(trigger).toHaveFocus()
    })
  })

  test('another speaker name moves the open popover to it; the same name closes it', async () => {
    const user = userEventLib.setup()
    renderEditorScreen()

    await waitForEditorContent()

    const [first, second] = screen.getAllByRole('button', { name: /Change speaker/i })
    const tick = () => act(() => new Promise((resolve) => setTimeout(resolve, 10)))
    // A full mouse press, which reaches Radix's outside-press listener; a
    // user-event click in jsdom does not, so it would pass without the fix.
    const press = async (target: HTMLElement) => {
      fireEvent.pointerDown(target, { button: 0, pointerType: 'mouse' })
      fireEvent.mouseDown(target, { button: 0 })
      fireEvent.pointerUp(target, { button: 0, pointerType: 'mouse' })
      fireEvent.mouseUp(target, { button: 0 })
      fireEvent.click(target, { button: 0 })
      await tick()
    }
    await user.click(first)
    await screen.findByRole('dialog', { name: /Speaker assignment/i })
    await tick() // Radix listens for outside presses from the next tick

    // Radix dismisses an outside press after its click; that must not close
    // the popover the second name's click just opened.
    await press(second)
    expect(screen.getByRole('dialog', { name: /Speaker assignment/i })).toBeInTheDocument()

    await press(second)
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /Speaker assignment/i })).not.toBeInTheDocument()
    })
  })

  test('keeps every segment speaker control keyboard reachable and hides unused local speakers', async () => {
    const user = userEventLib.setup()
    ;(supabaseQueries.fetchSpeakers as Mock).mockResolvedValueOnce([
      {
        id: 'sp1',
        transcript_id: 'p1',
        user_id: 'u1',
        ordinal: 0,
        custom_label: 'Alice',
        person_id: null,
        diarization_index: 0,
        created_at: '2024-01-01T00:00:00Z',
        updated_at: '2024-01-01T00:00:00Z',
      },
    ])

    renderEditorScreen()

    await waitForEditorContent()

    const speakerButtons = screen.getAllByRole('button', { name: /Change speaker/i })
    expect(speakerButtons).toHaveLength(2)
    speakerButtons.forEach((button) => {
      expect(button).toHaveAttribute('aria-haspopup', 'dialog')
      expect(button).toHaveAttribute('tabIndex', '0')
      expect(button).not.toHaveAttribute('aria-hidden')
    })
    expect(speakerButtons[1]).toHaveClass('focus-visible:max-w-48')
    expect(speakerButtons[1]).toHaveClass('focus-visible:opacity-100')
    expect(speakerButtons[1]).toHaveClass('focus-visible:translate-x-0')
    expect(speakerButtons[1]).toHaveClass('focus-visible:pointer-events-auto')

    speakerButtons[1].focus()
    await user.keyboard('{Enter}')
    const dialog = await screen.findByRole('dialog', { name: /Speaker assignment/i })

    expect(within(dialog).queryByRole('option', { name: 'Alice' })).not.toBeInTheDocument()
    expect(within(dialog).getByText('Unknown speaker')).toBeInTheDocument()
    expect(supabaseQueries.setSegmentTexts).not.toHaveBeenCalled()
  })

  test('a meeting date changed in another tab shows on coming back, also in an open calendar', async () => {
    const user = userEventLib.setup()
    const opened = makeTranscript({ meeting_date: '2026-05-06' })
    ;(supabaseQueries.fetchTranscriptById as Mock).mockResolvedValueOnce(opened)
    renderEditorScreen(opened)
    await waitForEditorContent()
    // Everything the page reads as it opens is in.
    await act(async () => {})
    await user.click(screen.getByRole('button', { name: 'Meeting date, May 6, 2026. Change' }))
    expect(screen.getByRole('gridcell', { selected: true })).toHaveTextContent('6')

    ;(supabaseQueries.fetchTranscriptById as Mock).mockResolvedValueOnce(makeTranscript({ meeting_date: '2026-06-07' }))
    act(() => { window.dispatchEvent(new Event('focus')) })

    await waitFor(() => expect(screen.getByRole('gridcell', { selected: true })).toHaveTextContent('7'))
    // The keyboard is on it too: Enter picks the day shown, not another.
    expect(screen.getByRole('button', { name: 'Sunday, June 7, 2026' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(screen.getByRole('button', { name: 'Meeting date, Jun 7, 2026. Change' })).toBeInTheDocument()
    expect(supabaseQueries.setTranscriptMeetingDate).not.toHaveBeenCalled()
  })

  test('labels unassigned segments Unknown speaker', async () => {
    renderEditorScreen()

    await waitForEditorContent()

    const speakerButtons = screen.getAllByRole('button', { name: /Change speaker/i })
    expect(speakerButtons[0]).toHaveTextContent(/Unknown speaker/)
    expect(speakerButtons[0]).toHaveAttribute('aria-label', 'Change speaker (Unknown speaker)')
  })

  test('reports a failed speaker load with Retry instead of showing stale labels', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    ;(supabaseQueries.fetchEditorPeopleContext as Mock).mockRejectedValueOnce(new Error('offline'))
    renderEditorScreen()

    await waitForEditorContent()

    await waitFor(() => expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({
      title: "Couldn't load speakers", variant: 'error',
      action: expect.objectContaining({ label: 'Retry' }),
    })))
    const retry = mockToast.mock.calls.find(([options]) => options.title === "Couldn't load speakers")![0].action.onClick
    // Retry takes its turn in the write queue, and reads speakers with the segments naming them.
    const save = deferred<unknown[]>()
    ;(supabaseQueries.setSegmentTexts as Mock).mockReturnValueOnce(save.promise)
    fireEvent.click(within(screen.getAllByTestId('segment-card')[0]).getByRole('button', { name: /edit/i }))
    fireEvent.change(screen.getAllByRole('textbox').at(-1)!, { target: { value: 'Typed' } })
    await waitFor(() => expect(supabaseQueries.setSegmentTexts).toHaveBeenCalled(), { timeout: 2500 })
    ;(supabaseQueries.fetchEditorSegmentSnapshot as Mock).mockRejectedValueOnce({ code: '42501' })
    mockToast.mockClear()
    act(() => retry())
    await act(async () => {})
    expect(supabaseQueries.fetchEditorSegmentSnapshot).not.toHaveBeenCalled()
    await act(async () => save.resolve([]))
    // Refused again: Retry is offered again.
    await waitFor(() => expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Couldn't load speakers" })))
    act(() => mockToast.mock.calls[0][0].action.onClick())
    await waitFor(() => expect(supabaseQueries.fetchEditorPeopleContext).toHaveBeenCalledTimes(2))
    expect(supabaseQueries.fetchSpeakers).toHaveBeenCalledTimes(1)
    consoleErrorSpy.mockRestore()
  })

  // These two reloads read segments and speakers only.
  test.each(['a refused text save', 'word timings out of step'] as const)(
    'after %s, a person linked elsewhere is named once people arrive', async (reason) => {
      const stamp = '2024-01-01T00:00:00Z'
      const row = {
        transcript_id: 'p1', user_id: 'u1', diarization_index: 0, is_edited: false, is_filler: false,
        algo_version: 'test', revision: 0, created_at: stamp, updated_at: stamp,
      }
      const detected = { id: 'sp1', transcript_id: 'p1', user_id: 'u1', ordinal: 1, custom_label: null,
        person_id: null, diarization_index: 0, created_at: stamp, updated_at: stamp }
      const linked = { ...detected, id: 'sp2', ordinal: 2, person_id: 'person-1', diarization_index: null }
      const rows = [
        { ...row, id: 's1', speaker_id: 'sp1', start_ms: 0, end_ms: 2000, text: 'First' },
        { ...row, id: 's2', speaker_id: 'sp1', start_ms: 2000, end_ms: 4000, text: 'Second' },
      ]
      ;(supabaseQueries.fetchTranscriptData as Mock).mockResolvedValueOnce({ items: rows })
      ;(supabaseQueries.fetchSpeakers as Mock).mockResolvedValueOnce([detected])
      ;(supabaseQueries.fetchEditorSegmentSnapshot as Mock).mockResolvedValue({
        segments: [rows[0], { ...rows[1], speaker_id: 'sp2' }], speakers: [detected, linked],
      })
      const people = deferred<{ people: unknown[] }>()
      ;(supabaseQueries.fetchEditorPeopleContext as Mock)
        .mockResolvedValueOnce({ people: [] }).mockReturnValueOnce(people.promise)
      if (reason === 'word timings out of step') {
        ;(supabaseQueries.fetchSegmentWordSets as Mock).mockResolvedValueOnce([{ id: 's1', revision: 1, words: [] }])
      } else {
        ;(supabaseQueries.setSegmentTexts as Mock).mockRejectedValueOnce({ code: 'SP002' })
      }
      renderEditorScreen()
      await waitForEditorContent()
      if (reason === 'a refused text save') {
        fireEvent.click(within(screen.getAllByTestId('segment-card')[0]).getByRole('button', { name: /edit/i }))
        fireEvent.change(within(screen.getAllByTestId('segment-card')[0]).getByRole('textbox'), { target: { value: 'Typed' } })
      }
      const second = () => within(screen.getAllByTestId('segment-card')[1]).getByRole('button', { name: /Change speaker/i })
      await waitFor(() => expect(supabaseQueries.fetchEditorPeopleContext).toHaveBeenCalledTimes(2), { timeout: 2500 })
      expect(second()).toHaveTextContent('Speaker 2')
      await act(async () => people.resolve({ people: [{
        id: 'person-1', user_id: 'u1', name: 'Blair', organisation_id: null, organisation_name: null,
        preferred_color: '#0D9488', hidden: false, created_at: stamp, updated_at: stamp,
        other_transcript_count: 0, last_other_title: null, last_other_seen_at: null, in_project: false,
      }] }))
      await waitFor(() => expect(second()).toHaveTextContent('Blair'))
      expect(supabaseQueries.fetchEditorPeopleContext).toHaveBeenCalledTimes(2)
    })

  test('persistent search does not steal edit-mode focus after follow is resumed', async () => {
    const user = userEventLib.setup()
    renderEditorScreen()

    await waitForEditorContent()

    const cards = screen.getAllByTestId('segment-card')
    fireEvent.click(cards[0])
    await expectActiveSegmentIndex(0)

    await openFindReplaceModalWithShortcut()

    const findInput = screen.getByPlaceholderText(/Search text/i)
    await user.type(findInput, 'hell')
    await waitForMatchSummary(/1 of 3 matches/i)

    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByPlaceholderText(/Search text/i)).not.toBeInTheDocument()
    })

    await user.click(screen.getByRole('button', { name: /sync to audio/i }))
    scrollToIndexMock.mockClear()

    const editButtons = screen.getAllByRole('button', { name: /Edit transcript text/i })
    await user.click(editButtons[1])

    await waitFor(() => {
      expect(document.querySelector('[data-testid="segment-card"] textarea')).not.toBeNull()
    })
    expect(scrollToIndexMock).not.toHaveBeenCalled()
  })

  test('search keeps the sync button visible after a manual scroll with no active segment', async () => {
    const user = userEventLib.setup()
    renderEditorScreen()

    await waitForEditorContent()

    const scrollContainer = document.querySelector('.overflow-auto') as HTMLElement
    expect(scrollContainer).not.toBeNull()
    Object.defineProperty(scrollContainer, 'scrollTop', {
      configurable: true,
      writable: true,
      value: 120,
    })

    fireEvent.wheel(scrollContainer)
    fireEvent.scroll(scrollContainer)

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /sync to audio/i })).toBeInTheDocument()
    })

    await openFindReplaceModalWithShortcut()

    const findInput = screen.getByPlaceholderText(/Search text/i)
    await user.type(findInput, 'hello')
    await waitForMatchSummary(/1 of 3 matches/i)

    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByPlaceholderText(/Search text/i)).not.toBeInTheDocument()
    })

    expect(screen.getByRole('button', { name: /sync to audio/i })).toBeInTheDocument()
  })

  test('scrubbing while follow mode is active does not show the sync button', async () => {
    renderEditorScreen()

    await waitForEditorContent()
    await collapseWaveform()

    const cards = screen.getAllByTestId('segment-card')
    fireEvent.click(cards[0])
    await expectActiveSegmentIndex(0)

    expect(screen.queryByRole('button', { name: /sync to audio/i })).not.toBeInTheDocument()

    const slider = screen.getByRole('slider', { name: 'Audio scrubber' })
    mockRect(slider, { left: 0, width: 200, height: 6 })
    pointer.down(slider, { clientX: 6 })
    pointer.move(slider, { clientX: 10 })

    expect(screen.queryByRole('button', { name: /sync to audio/i })).not.toBeInTheDocument()
  })

  test('scrub follow uses viewport visibility instead of visible range heuristics', async () => {
    const user = userEventLib.setup()
    ;(supabaseQueries.fetchTranscriptData as Mock).mockResolvedValueOnce({
      items: [
        { id: 's1', start_ms: 0, end_ms: 2000, text: 'one', transcript_id: 'p1', speaker_id: null },
        { id: 's2', start_ms: 2000, end_ms: 4000, text: 'two', transcript_id: 'p1', speaker_id: null },
        { id: 's3', start_ms: 4000, end_ms: 6000, text: 'three', transcript_id: 'p1', speaker_id: null },
      ],
    })

    renderEditorScreen()
    await waitForEditorContent()
    await collapseWaveform()

    const cards = screen.getAllByTestId('segment-card')
    const scrollContainer = cards[0].closest('.overflow-auto') as HTMLElement

    vi.spyOn(scrollContainer, 'getBoundingClientRect').mockReturnValue({
      top: 0,
      bottom: 300,
      left: 0,
      right: 300,
      width: 300,
      height: 300,
      x: 0,
      y: 0,
      toJSON: () => { },
    })

    vi.spyOn(cards[0], 'getBoundingClientRect').mockReturnValue({
      top: 40,
      bottom: 140,
      left: 0,
      right: 300,
      width: 300,
      height: 100,
      x: 0,
      y: 40,
      toJSON: () => { },
    })
    vi.spyOn(cards[1], 'getBoundingClientRect').mockReturnValue({
      top: -20,
      bottom: 80,
      left: 0,
      right: 300,
      width: 300,
      height: 100,
      x: 0,
      y: -20,
      toJSON: () => { },
    })
    vi.spyOn(cards[2], 'getBoundingClientRect').mockReturnValue({
      top: 500,
      bottom: 600,
      left: 0,
      right: 300,
      width: 300,
      height: 100,
      x: 0,
      y: 500,
      toJSON: () => { },
    })

    const slider = screen.getByRole('slider', { name: 'Audio scrubber' })
    mockRect(slider, { left: 0, width: 200, height: 6 })
    pointer.down(slider, { clientX: 1 })

    await act(async () => {
      pointer.move(slider, { clientX: 10 })
    })

    expect(scrollToIndexMock).toHaveBeenCalledWith(expect.objectContaining({
      index: 1,
      behavior: 'auto',
    }))

    scrollToIndexMock.mockClear()

    await act(async () => {
      pointer.move(slider, { clientX: 1 })
    })

    expect(scrollToIndexMock).not.toHaveBeenCalled()

    pointer.up(slider)
  })

  test('mini scrub clears transcript click lock before previewing a new segment', async () => {
    ;(supabaseQueries.fetchTranscriptData as Mock).mockResolvedValueOnce({
      items: [
        { id: 's1', start_ms: 0, end_ms: 2000, text: 'one', transcript_id: 'p1', speaker_id: null },
        { id: 's2', start_ms: 2000, end_ms: 4000, text: 'two', transcript_id: 'p1', speaker_id: null },
        { id: 's3', start_ms: 4000, end_ms: 6000, text: 'three', transcript_id: 'p1', speaker_id: null },
      ],
    })

    renderEditorScreen()
    await waitForEditorContent()
    await collapseWaveform()

    const cards = screen.getAllByTestId('segment-card')
    fireEvent.click(cards[2])
    await expectActiveSegmentIndex(2)

    const slider = screen.getByRole('slider', { name: 'Audio scrubber' })
    mockRect(slider, { left: 0, width: 200, height: 6 })
    pointer.down(slider, { clientX: 0 })
    pointer.move(slider, { clientX: 3 })

    await expectActiveSegmentIndex(0)

    pointer.up(slider)
  })

  test('scrub end performs a final follow correction even when the active segment does not change', async () => {
    ;(supabaseQueries.fetchTranscriptData as Mock).mockResolvedValueOnce({
      items: [
        { id: 's1', start_ms: 0, end_ms: 2000, text: 'one', transcript_id: 'p1', speaker_id: null },
        { id: 's2', start_ms: 2000, end_ms: 4000, text: 'two', transcript_id: 'p1', speaker_id: null },
      ],
    })

    renderEditorScreen()
    await waitForEditorContent()
    await collapseWaveform()

    const cards = screen.getAllByTestId('segment-card')
    const scrollContainer = cards[0].closest('.overflow-auto') as HTMLElement

    vi.spyOn(scrollContainer, 'getBoundingClientRect').mockReturnValue({
      top: 0,
      bottom: 300,
      left: 0,
      right: 300,
      width: 300,
      height: 300,
      x: 0,
      y: 0,
      toJSON: () => { },
    })

    vi.spyOn(cards[0], 'getBoundingClientRect').mockReturnValue({
      top: 40,
      bottom: 140,
      left: 0,
      right: 300,
      width: 300,
      height: 100,
      x: 0,
      y: 40,
      toJSON: () => { },
    })
    vi.spyOn(cards[1], 'getBoundingClientRect').mockReturnValue({
      top: -10,
      bottom: 90,
      left: 0,
      right: 300,
      width: 300,
      height: 100,
      x: 0,
      y: -10,
      toJSON: () => { },
    })

    const slider = screen.getByRole('slider', { name: 'Audio scrubber' })
    mockRect(slider, { left: 0, width: 200, height: 6 })
    pointer.down(slider, { clientX: 6 })
    pointer.move(slider, { clientX: 10 })
    scrollToIndexMock.mockClear()

    await act(async () => {
      pointer.up(slider)
    })

    expect(scrollToIndexMock).toHaveBeenCalledWith(expect.objectContaining({
      index: 1,
      behavior: 'auto',
    }))
  })

  test('the highlighted card and the playing word move together, even while a seek lock holds the scroll', async () => {
    const s1 = '11111111-1111-4111-8111-111111111111'
    const s2 = '22222222-2222-4222-8222-222222222222'
    ;(supabaseQueries.fetchTranscriptData as Mock).mockResolvedValueOnce({
      items: [
        { id: s1, start_ms: 0, end_ms: 4000, text: 'one two', transcript_id: 'p1', speaker_id: null, revision: 0 },
        { id: s2, start_ms: 4000, end_ms: 9000, text: 'three four', transcript_id: 'p1', speaker_id: null, revision: 0 },
      ],
    })
    const word = (n: number, segment_id: string, text: string, start_ms: number, end_ms: number, order_index: number) => ({
      id: `00000000-0000-4000-8000-00000000000${n}`, segment_id, text, punctuated_text: text, start_ms, end_ms, order_index,
    })
    ;(supabaseQueries.fetchSegmentWordSets as Mock).mockResolvedValueOnce([
      { id: s1, revision: 0, words: [word(1, s1, 'one', 0, 1500, 0), word(2, s1, 'two', 2000, 4000, 1)] },
      { id: s2, revision: 0, words: [word(3, s2, 'three', 4000, 6000, 0), word(4, s2, 'four', 6500, 9000, 1)] },
    ])

    renderEditorScreen()
    await waitForEditorContent()

    // A word click locks the scroll machine onto s1 for a few seconds.
    fireEvent.click(screen.getByText('two'))
    await expectActiveSegmentIndex(0)
    expect(document.querySelector('.text-ember-red')?.textContent).toBe('two')

    // The audio moves on into s2 while that lock still holds.
    fireEvent.click(screen.getByRole('button', { name: 'Forward 5 seconds' }))

    await expectActiveSegmentIndex(1)
    const current = document.querySelector('.text-ember-red')
    expect(current?.textContent).toBe('four')
    expect(current?.closest('[data-testid="segment-card"]')).toBe(screen.getAllByTestId('segment-card')[1])
  })

  test('active segment lookup stays on the earliest overlapping segment', async () => {
    ;(supabaseQueries.fetchTranscriptData as Mock).mockResolvedValueOnce({
      items: [
        { id: 's1', start_ms: 0, end_ms: 10000, text: 'long', transcript_id: 'p1', speaker_id: null },
        { id: 's2', start_ms: 2000, end_ms: 3000, text: 'short one', transcript_id: 'p1', speaker_id: null },
        { id: 's3', start_ms: 4000, end_ms: 5000, text: 'short two', transcript_id: 'p1', speaker_id: null },
      ],
    })

    renderEditorScreen()
    await waitForEditorContent()
    await collapseWaveform()

    const slider = screen.getByRole('slider', { name: 'Audio scrubber' })
    mockRect(slider, { left: 0, width: 200, height: 6 })

    pointer.down(slider, { clientX: 10 })
    pointer.move(slider, { clientX: 15 })

    await expectActiveSegmentIndex(0)

    pointer.up(slider)
  })
})
