import { afterAll, beforeEach, describe, expect, type Mock, type Mocked, test, vi } from 'vitest'
/**
 * What the editor renders, and how long it takes, on a 10-hour transcript
 * (5,000 segments, 100,000 words), through the real virtualised list.
 *
 * Card renders are counted where every card render passes: its word-index
 * hook. Set EDITOR_RENDER_REPORT=1 to print the measurements.
 */
import React, { Profiler } from 'react'
import { render, screen, fireEvent, act, within, waitFor } from '@testing-library/react'
import { VirtuosoMockContext } from 'react-virtuoso'
import EditorScreen from '../../app/(app)/editor/[id]/EditorScreen'
import * as supabaseQueries from '../../lib/supabase/queries'
import { TooltipProvider } from '../../components/ui/tooltip'
import { makeTranscript, projectProviderData, transcriptProviderData } from '../projects/fixtures'
import { resetTestAuth, setTestAuth } from '../helpers/auth'
import { updatePreferences } from '../../lib/settings/preferences'
import { LONG_TRANSCRIPT_ID, makeLongTranscript } from '../helpers/longTranscript'

// The real list, not the render-everything mock: virtualisation is what keeps
// a long transcript cheap, so the count must go through it.
vi.mock('@/lib/auth/AuthProvider', async () => (await import('@/__tests__/helpers/auth')).authProviderMock)
vi.mock('react-virtuoso', async () => (await vi.importActual('../../node_modules/react-virtuoso/dist/index.cjs')))

const mockCounts = { cards: 0, screen: 0, speakersPanel: 0, byStartMs: new Map<number, number>() }
vi.mock('@/app/(app)/editor/[id]/hooks/useEditorKeyboardShortcuts', async () => {
  const actual = await vi.importActual<typeof import('@/app/(app)/editor/[id]/hooks/useEditorKeyboardShortcuts')>('@/app/(app)/editor/[id]/hooks/useEditorKeyboardShortcuts')
  return {
    useEditorKeyboardShortcuts: (args: Parameters<typeof actual.useEditorKeyboardShortcuts>[0]) => {
      mockCounts.screen++
      return actual.useEditorKeyboardShortcuts(args)
    },
  }
})
// The real half second: with the tests' 10 ms, a save can land in the middle of
// the typing being counted.
vi.mock('@/app/(app)/editor/[id]/utils', () => vi.importActual('@/app/(app)/editor/[id]/utils'))
// The Speakers panel hands its accordion fresh children on every render.
vi.mock('@/components/ui/accordion', async () => {
  const actual = await vi.importActual<typeof import('@/components/ui/accordion')>('@/components/ui/accordion')
  return {
    ...actual,
    Accordion: (props: React.ComponentProps<typeof actual.Accordion>) => {
      mockCounts.speakersPanel++
      return <actual.Accordion {...props} />
    },
  }
})
vi.mock('@/app/(app)/editor/[id]/hooks/useCurrentWordIndex', async () => {
  const actual = await vi.importActual<typeof import('@/app/(app)/editor/[id]/hooks/useCurrentWordIndex')>('@/app/(app)/editor/[id]/hooks/useCurrentWordIndex')
  return {
    useCurrentWordIndex: (args: Parameters<typeof actual.useCurrentWordIndex>[0]) => {
      mockCounts.cards++
      // In this fixture each segment starts with a timed word at its own start.
      const start = args.tokens[0]?.startMs
      if (start !== undefined) mockCounts.byStartMs.set(start, (mockCounts.byStartMs.get(start) ?? 0) + 1)
      return actual.useCurrentWordIndex(args)
    },
  }
})

// A player the test drives: its props are the editor's audio callbacks.
// EDITOR_RENDER_SEGMENTS sizes the transcript (7.2 s per segment, as for 10 hours).
const SEGMENTS = Number(process.env.EDITOR_RENDER_SEGMENTS) || 5000
const DURATION_SECS = SEGMENTS * 7.2
const mockAudio: { props: Record<string, any> | null; time: number } = { props: null, time: 0 }
async function mockPlayerModule() {
  const React = await vi.importActual<typeof import('react')>('react')
  const Player = React.forwardRef(function Player(props: Record<string, any>, ref: React.Ref<unknown>) {
    mockAudio.props = props
    React.useImperativeHandle(ref, () => ({
      getCurrentTime: () => mockAudio.time,
      getDuration: () => DURATION_SECS,
      isPlaying: () => false,
      isReady: () => true,
      getAudioElement: () => null,
      seekToMs: (ms: number) => { mockAudio.time = ms / 1000; props.onTimeUpdate?.(mockAudio.time); props.onSeeked?.() },
      seekToFraction: () => {}, seekRelative: () => {}, setPlaybackRate: () => {},
      play: () => {}, pause: () => {}, togglePlay: () => {},
      beginScrub: () => {}, scrubToFraction: () => {}, endScrub: () => {},
    }), [props])
    React.useEffect(() => {
      props.onDurationChange?.(DURATION_SECS)
      props.onReady?.()
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
    return React.createElement('div', { 'data-testid': 'audio-player' })
  })
  return { __esModule: true, default: Player }
}
vi.mock('@/components/AudioPlayer', mockPlayerModule)

vi.mock('@/lib/projects/ProjectsProvider', () => ({
  useProjectsData: () => projectProviderData([]),
  useTranscriptsData: () => transcriptProviderData([makeTranscript({ id: LONG_TRANSCRIPT_ID, title: 'Long meeting' })]),
}))
vi.mock('@/components/ui/toaster', () => ({ toast: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }))

const REPORT = process.env.EDITOR_RENDER_REPORT === '1'
const fixture = makeLongTranscript({ segmentCount: SEGMENTS, durationSecs: DURATION_SECS })
const report: Record<string, string | number> = {}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]
const round = (n: number) => Math.round(n * 10) / 10

function mockLongTranscript() {
  const q = supabaseQueries as Mocked<typeof supabaseQueries>
  q.fetchTranscriptData.mockResolvedValue({ items: fixture.segments })
  q.fetchSegmentWordSets.mockResolvedValue(fixture.wordSets as never)
  q.fetchSpeakers.mockResolvedValue(fixture.speakers)
  q.fetchTranscriptById.mockResolvedValue(makeTranscript({
    id: LONG_TRANSCRIPT_ID,
    user_id: fixture.speakers[0].user_id,
    title: 'Long meeting',
    duration_seconds: DURATION_SECS,
  }))
  // @ts-expect-error a fetch that answers only the media URL
  global.fetch = vi.fn(async (input: string) => ({
    ok: String(input).includes('/media-url'),
    status: String(input).includes('/media-url') ? 200 : 404,
    json: async () => ({ url: 'http://example.com/long.m4a' }),
  }))
}

// React's own render time for each commit under the editor.
let commitMs = 0
let commits = 0
let longest = 0
const onRender: React.ProfilerOnRenderCallback = (_id, _phase, actualDuration) => {
  commitMs += actualDuration
  commits++
  longest = Math.max(longest, actualDuration)
}

async function renderLongEditor() {
  mockLongTranscript()
  render(
    <VirtuosoMockContext.Provider value={{ viewportHeight: 900, itemHeight: 110 }}>
      <TooltipProvider delayDuration={0}>
        <Profiler id="editor" onRender={onRender}>
          <EditorScreen transcriptId={LONG_TRANSCRIPT_ID} />
        </Profiler>
      </TooltipProvider>
    </VirtuosoMockContext.Provider>
  )
  await screen.findAllByTestId('segment-card')
  // Everything the editor reads arrives before anything is counted.
  await waitFor(() => expect(supabaseQueries.fetchSegmentWordSets).toHaveBeenCalled())
  await act(async () => {
    for (const query of Object.values(supabaseQueries)) {
      if (vi.isMockFunction(query)) await Promise.allSettled(query.mock.results.map((result) => result.value))
    }
    await new Promise((r) => setTimeout(r, 50))
  })
}

/** Card renders and React render time for what `run` does. */
async function measure(run: () => Promise<void> | void) {
  mockCounts.cards = 0
  mockCounts.screen = 0
  mockCounts.byStartMs.clear()
  commitMs = 0
  commits = 0
  longest = 0
  const started = performance.now()
  await run()
  return { cards: mockCounts.cards, screen: mockCounts.screen, byStartMs: new Map(mockCounts.byStartMs), reactMs: commitMs, commits, longestMs: longest, wallMs: performance.now() - started }
}

describe('editor render cost on a 10-hour transcript', () => {
  beforeEach(() => { mockAudio.time = 0 })
  afterAll(() => {
    if (REPORT) console.log(`\nEditor render cost (${fixture.segments.length} segments, ${fixture.wordSets.length * 20} words)\n` +
      Object.entries(report).map(([k, v]) => `  ${k.padEnd(52)} ${v}`).join('\n'))
  })

  test('a new text size, font or width draws no segment again', async () => {
    setTestAuth({ userId: 'reader', ready: true })
    await renderLongEditor()
    const list = screen.getAllByTestId('segment-card')[0].closest<HTMLElement>('[style*="--transcript-size"]')!
    const changed = await measure(() => {
      act(() => { updatePreferences('reader', { textSize: 'large', textFont: 'serif', textWidth: 'wide' }) })
    })
    expect(list.style.getPropertyValue('--transcript-size')).toBe('1.25rem')
    expect(list).toHaveClass('max-w-7xl')
    expect(changed.cards).toBe(0)
    resetTestAuth()
  })

  test('mounted cards', async () => {
    await renderLongEditor()
    report['cards mounted'] = screen.getAllByTestId('segment-card').length
  })

  test('typing in one segment', async () => {
    await renderLongEditor()
    const first = screen.getAllByTestId('segment-card')[0]
    fireEvent.click(within(first).getByRole('button', { name: /Edit transcript text/ }))
    const field = await within(first).findByRole('textbox')
    const perKey: Awaited<ReturnType<typeof measure>>[] = []
    for (let i = 0; i < 20; i++) {
      const value = (field as HTMLTextAreaElement).value + 'x'
      perKey.push(await measure(() => { fireEvent.change(field, { target: { value } }) }))
    }
    expect(perKey.every((key) => key.cards > 0 && [...key.byStartMs.keys()].every((start) => start === 0))).toBe(true)
    report['typing: card renders per keystroke'] = median(perKey.map((m) => m.cards))
    report['typing: EditorScreen calls per keystroke'] = median(perKey.map((m) => m.screen))
    report['typing: subtree commits per keystroke'] = median(perKey.map((m) => m.commits))
    report['typing: React render ms per keystroke (median)'] = round(median(perKey.map((m) => m.reactMs)))
    report['typing: wall ms per keystroke (median, jsdom)'] = round(median(perKey.map((m) => m.wallMs)))
    // The pause after typing: the save goes out, then "Saved", then idle.
    // Only the report reads it, so the wait runs only when reporting.
    if (REPORT) {
      const settle = await measure(async () => {
        await act(async () => { await new Promise((r) => setTimeout(r, 1500)) })
      })
      report['typing: card renders for the save after a pause'] = settle.cards
    }
  })

  test.each([10, 4])('one second of playback at %i ticks', async (ticks) => {
    await renderLongEditor()
    const second = await measure(async () => {
      act(() => { mockAudio.props!.onPlayingChange(true) })
      for (let i = 1; i <= ticks; i++) {
        mockAudio.time = 30 + i / ticks
        act(() => { mockAudio.props!.onTimeUpdate(mockAudio.time) })
        await act(async () => { await new Promise((r) => setTimeout(r, 1000 / ticks)) })
      }
      act(() => { mockAudio.props!.onPlayingChange(false) })
    })
    const playingStart = Math.floor(30 / 7.2) * 7200
    expect([...second.byStartMs.keys()].every((start) => start === 0 || start === playingStart)).toBe(true)
    report['playback ' + ticks + ' Hz: card renders'] = second.cards
    report['playback ' + ticks + ' Hz: React render ms'] = round(second.reactMs)
    report['playback ' + ticks + ' Hz: subtree commits'] = second.commits
    report['playback ' + ticks + ' Hz: EditorScreen calls'] = second.screen
  })

  test('playback leaves an open Speakers panel alone, within a segment and into the next', async () => {
    await renderLongEditor()
    fireEvent.click(screen.getByRole('button', { name: /^Speakers:/ }))
    const panel = screen.getByRole('complementary', { name: 'Speakers' })
    fireEvent.click(within(panel).getAllByRole('button', { name: /of talk time/ })[0])
    expect(within(panel).getByTestId('turn-timeline')).toBeInTheDocument()

    act(() => { mockAudio.props!.onPlayingChange(true) })
    const tick = (seconds: number) => act(() => {
      mockAudio.time = seconds
      mockAudio.props!.onTimeUpdate(seconds)
    })
    // The first position settles what is active before counting starts.
    tick(30)
    mockCounts.speakersPanel = 0
    const played = await measure(() => { for (const seconds of [30.5, 31, 35, 37, 44]) tick(seconds) })
    act(() => { mockAudio.props!.onPlayingChange(false) })
    expect(played.screen).toBeGreaterThan(0)
    expect(mockCounts.speakersPanel).toBe(0)
  })

  test('typing with the Speakers panel open redraws only the excerpt on show', async () => {
    await renderLongEditor()
    fireEvent.click(screen.getByRole('button', { name: /^Speakers:/ }))
    const panel = screen.getByRole('complementary', { name: 'Speakers' })
    const first = screen.getAllByTestId('segment-card')[0]
    // Open the row of whoever speaks first: its first turn holds the card typed in.
    for (const row of within(panel).getAllByRole('button', { name: /of talk time/ })) {
      fireEvent.click(row)
      if (within(panel).queryByRole('button', { name: /^Go to turn 1 at [0:]+: / })) break
    }
    fireEvent.click(within(first).getByRole('button', { name: /Edit transcript text/ }))
    const field = await within(first).findByRole('textbox')

    mockCounts.speakersPanel = 0
    for (const value of ['T', 'Ty', 'Typed']) fireEvent.change(field, { target: { value } })
    expect(mockCounts.speakersPanel).toBe(0)
    expect(within(panel).getByRole('button', { name: /^Go to turn 1 at [0:]+: Typed/ })).toBeInTheDocument()
  })

  test('scrubbing', async () => {
    await renderLongEditor()
    act(() => { mockAudio.props!.onSeekStart?.() })
    const moves: Awaited<ReturnType<typeof measure>>[] = []
    for (let i = 1; i <= 20; i++) {
      const t = 20 + i * 0.5
      moves.push(await measure(() => {
        act(() => {
          mockAudio.props!.onScrubPreviewFraction(t / DURATION_SECS)
          mockAudio.props!.onScrubPreview(t)
        })
      }))
    }
    act(() => { mockAudio.props!.onSeekEnd?.() })
    expect(moves.every((move) => move.cards <= 2)).toBe(true)
    report['scrub: card renders per pointer move'] = median(moves.map((m) => m.cards))
    report['scrub: EditorScreen calls per move'] = median(moves.map((m) => m.screen))
    report['scrub: React render ms per pointer move (median)'] = round(median(moves.map((m) => m.reactMs)))
  })

  test('user scrolling through virtual rows', async () => {
    await renderLongEditor()
    const ids = () => new Set(screen.getAllByTestId('segment-card').map((card) => card.dataset.segmentId))
    const container = screen.getAllByTestId('segment-card')[0].closest<HTMLElement>('.overflow-auto')!
    const moves = []
    for (let i = 1; i <= 10; i++) {
      const before = ids()
      const result = await measure(() => {
        fireEvent.wheel(container, { deltaY: 220 })
        fireEvent.scroll(container, { target: { scrollTop: i * 220 } })
      })
      const after = ids()
      const entered = [...after].filter((id) => !before.has(id)).length
      const retained = fixture.segments.filter((row) => before.has(row.id) && after.has(row.id))
      moves.push({ ...result, entered, retainedRenders: retained.reduce(
        (count, row) => count + (result.byStartMs.get(row.start_ms) ?? 0), 0
      ) })
    }
    report['scroll: EditorScreen calls per move'] = median(moves.map((move) => move.screen))
    report['scroll: new rows across moves'] = moves.reduce((n, move) => n + move.entered, 0)
    report['scroll: retained card renders across moves'] = moves.reduce((n, move) => n + move.retainedRenders, 0)
    expect(report['scroll: new rows across moves']).toBeGreaterThan(0)
    expect(report['scroll: retained card renders across moves']).toBe(0)
  })

  test('Replace All on a common word', async () => {
    await renderLongEditor()
    act(() => { window.dispatchEvent(new CustomEvent('open-find-replace')) })
    const find = await screen.findByPlaceholderText(/Search text/i)
    const search = await measure(() => {
      fireEvent.change(find, { target: { value: 'the' } })
      fireEvent.keyDown(find, { key: 'Enter' })
    })
    await waitFor(() => expect(screen.getByTestId('match-summary')).toHaveTextContent(/of [\d,]+ matches/))
    const summary = screen.getByTestId('match-summary').textContent
    report['find "the": matches'] = summary ?? ''
    const resultButtons = await screen.findAllByTitle(/Current match|Jump to this match/)
    const renderedResults = resultButtons.length
    report['find "the": mounted snippets'] = renderedResults
    expect(renderedResults).toBeLessThan(100)
    if (SEGMENTS === 5000) {
      const scroller = resultButtons[0].closest<HTMLElement>('[data-virtuoso-scroller]')!
      // The mock context supplies row sizes, but imperative scrolling also
      // reads DOM geometry and waits for a browser scroll event.
      Object.defineProperties(scroller, {
        offsetHeight: { value: 900 },
        scrollHeight: { value: 9998 * 110 },
        scrollTo: { value: ({ top }: ScrollToOptions) => {
          scroller.scrollTop = top ?? 0
          fireEvent.scroll(scroller)
        } },
      })
      fireEvent.click(screen.getByRole('button', { name: 'Previous match' }))
      await waitFor(() => expect(screen.getByTestId('match-summary')).toHaveTextContent('9998 of 9998'))
      await waitFor(() => expect(screen.getByTitle('Current match')).toBeInTheDocument())
      fireEvent.click(screen.getByRole('button', { name: 'Next match' }))
      await waitFor(() => expect(screen.getByTestId('match-summary')).toHaveTextContent('1 of 9998'))
    }
    report['find "the": wall ms to show matches (jsdom)'] = round(search.wallMs)
    fireEvent.change(screen.getByPlaceholderText('Replacement'), { target: { value: 'a' } })
    const setTexts = supabaseQueries.setSegmentTexts as Mock
    setTexts.mockClear()
    const replace = await measure(() => {
      fireEvent.click(screen.getByTitle('Replace all matches'))
    })
    report['Replace All: wall ms on the main thread (jsdom)'] = round(replace.wallMs)
    report['Replace All: React render ms'] = round(replace.reactMs)
    report['Replace All: card renders'] = replace.cards
    // The save goes out, then "Saved" shows for 1.2 s per segment, each on
    // its own timer. Only the report reads it, so the wait runs only when reporting.
    if (REPORT) {
      const after = await measure(async () => {
        await act(async () => { await new Promise((r) => setTimeout(r, 8000)) })
      })
      report['Replace All: save requests'] = setTexts.mock.calls.length
      report['Replace All: segments in the save'] = setTexts.mock.calls.reduce((n, [edits]) => n + edits.length, 0)
      report['Replace All: subtree commits in the 8 s after'] = after.commits
      report['Replace All: EditorScreen calls in the 8 s after'] = after.screen
      report['Replace All: React render ms in the 8 s after'] = round(after.reactMs)
      report['Replace All: longest single render in the 8 s after'] = round(after.longestMs)
      report['Replace All: wall ms of the 8 s after (jsdom)'] = round(after.wallMs)
    }
  }, 120000)
})
