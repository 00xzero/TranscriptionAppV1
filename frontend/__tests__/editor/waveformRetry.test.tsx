import { afterEach, beforeEach, expect, it, type Mock, vi } from 'vitest'
/** What the editor shows while there is no waveform, and Retry. */

import { act, fireEvent, render, screen } from '@testing-library/react'
import type { WaveformStatus } from '@/contracts/db'
import type { EditorTranscript } from '@/contracts/editor'
import * as supabaseQueries from '@/lib/supabase/queries'
import { useEditorData } from '@/app/(app)/editor/[id]/hooks/useEditorData'
import { TooltipProvider } from '@/components/ui/tooltip'
import WaveformNotice from '@/app/(app)/editor/[id]/components/WaveformNotice'
import { setTestAuth } from '@/__tests__/helpers/auth'

const mockToast = vi.fn()
vi.mock('@/components/ui/toaster', () => ({ toast: (...args: unknown[]) => mockToast(...args) }))
vi.mock('@/lib/auth/AuthProvider', async () => (await import('@/__tests__/helpers/auth')).authProviderMock)
const mockRetry = vi.fn()
vi.mock('@/lib/auth/account-bound-fetch', () => ({
  accountBoundFetch: (...args: unknown[]) => mockRetry(...args),
  pageAccountFetch: (...args: Parameters<typeof fetch>) => fetch(...args),
}))

const readStatus = supabaseQueries.fetchTranscriptWaveformStatus as Mock
const reloadContent = vi.fn()
const refreshSpeakers = async () => true
const seed = (waveform_status: WaveformStatus): EditorTranscript => ({
  title: 'Title', project_id: null, status: 'completed', waveform_status,
  created_at: '2024-01-01T00:00:00Z', engine: 'deepgram', model: null, engine_model: null, duration_seconds: 60, meeting_date: null,
})
const answer = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => body })
let artifact: unknown

function Editor({ metadata }: { metadata: EditorTranscript }) {
  const data = useEditorData('t1', reloadContent, refreshSpeakers, metadata)
  return data.peaks
    ? <p>waveform shown</p>
    : <TooltipProvider><WaveformNotice status={data.waveformStatus} problem={data.waveformProblem} onRetry={data.retryWaveform} /></TooltipProvider>
}

async function open(status: WaveformStatus) {
  const metadata = seed(status)
  ;(supabaseQueries.fetchTranscriptById as Mock).mockResolvedValue(metadata)
  const view = render(<Editor metadata={metadata} />)
  await act(async () => {})
  return () => view.rerender(<Editor metadata={metadata} />)
}
const icon = () => screen.queryByRole('button', { name: 'Retry waveform' })
/** The arrow, once it can be pressed; null while it spins. */
const retryButton = () => icon()?.getAttribute('aria-disabled') === 'true' ? null : icon()
/** What a screen reader is told, which waits a moment. */
const said = async () => { await wait(100); return screen.getByRole('status').textContent }
const pressed = () => mockRetry.mock.calls.filter(([path]) => !path.endsWith('?on=open'))
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const click = () => act(async () => { fireEvent.click(retryButton()!) })

beforeEach(() => {
  vi.useFakeTimers()
  setTestAuth({ userId: 'u1', ready: true })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  mockToast.mockClear()
  // By default the automatic retries are used up, so opening leaves it failed.
  mockRetry.mockReset().mockImplementation(async (path: string) => answer({ status: path.endsWith('?on=open') ? 'error' : 'pending' }))
  readStatus.mockReset().mockResolvedValue('processing')
  artifact = { version: 1, duration_seconds: 60, points_per_second: 10, peaks: [0.1, 0.5] }
  global.fetch = vi.fn(async (url: string) =>
    answer(url === 'https://files.test/waveform.json' ? artifact : { url: 'https://files.test/waveform.json' })) as unknown as typeof fetch
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it.each(['error', 'skipped'] as const)('a waveform that is %s offers Retry, which brings it', async (status) => {
  await open(status)
  expect(await said()).toBe("Couldn't make the waveform")
  expect(icon()).toHaveClass('text-destructive')

  await click()
  expect(mockRetry).toHaveBeenCalledWith('/api/transcripts/t1/waveform-retry', expect.objectContaining({ method: 'POST' }), 'u1')
  expect(await said()).toBe('Making the waveform…')
  expect(icon()!.querySelector('svg')).toHaveClass('animate-spin')
  expect(icon()).not.toHaveClass('text-destructive')
  expect(retryButton()).toBeNull()

  readStatus.mockResolvedValue('ready')
  await wait(3000)
  expect(screen.getByText('waveform shown')).toBeInTheDocument()
})

it('offers Retry again when the retry fails too, though that takes minutes', async () => {
  await open('error')
  await click()
  await wait(4 * 60_000)
  expect(retryButton()).toBeNull()
  readStatus.mockResolvedValue('error')
  await wait(18_000)
  expect(await said()).toBe("Couldn't make the waveform")

  await click()
  expect(pressed()).toHaveLength(2)
})

it.each(['error', 'skipped'] as const)('opening a transcript whose waveform is %s asks for it by itself, once', async (status) => {
  mockRetry.mockResolvedValue(answer({ status: 'pending' }))
  await open(status)
  expect(mockRetry.mock.calls.map(([path]) => path)).toEqual(['/api/transcripts/t1/waveform-retry?on=open'])
  expect(retryButton()).toBeNull()

  readStatus.mockResolvedValue('error')
  await wait(3000)
  expect(retryButton()).toBeInTheDocument()
  expect(mockRetry).toHaveBeenCalledTimes(1)
})

// The account settles after the page opens, and a write before that is refused.
it('asking on opening waits for the account to be known', async () => {
  setTestAuth({ userId: null, ready: false })
  const rerender = await open('error')
  expect(mockRetry).not.toHaveBeenCalled()

  setTestAuth({ userId: 'u1', ready: true })
  await act(async () => rerender())
  expect(mockRetry).toHaveBeenCalledTimes(1)
})

it('shows a waveform that came meanwhile when the account stays unknown', async () => {
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const controller = new AbortController()
    setTimeout(() => controller.abort(new Error('timed out')), ms)
    return controller.signal
  })
  setTestAuth({ userId: null, ready: false })
  readStatus.mockResolvedValue('ready')
  await open('error')
  await wait(31_000)
  expect(timeout).toHaveBeenCalled()
  expect(mockRetry).not.toHaveBeenCalled()
  expect(screen.getByText('waveform shown')).toBeInTheDocument()
})

it('says nothing extra when asking on opening fails', async () => {
  mockRetry.mockRejectedValueOnce(new Error('offline'))
  readStatus.mockResolvedValue('error')
  await open('error')
  expect(retryButton()).toBeInTheDocument()
  expect(mockToast).not.toHaveBeenCalled()
})

it('a waveform that is ready is not asked for on opening', async () => {
  await open('ready')
  expect(mockRetry).not.toHaveBeenCalled()
  expect(screen.getByText('waveform shown')).toBeInTheDocument()
})

it('opening asks for a ready waveform that does not load, and shows the one made again', async () => {
  const made = artifact
  artifact = { version: 0 }
  mockRetry.mockResolvedValue(answer({ status: 'pending' }))
  await open('ready')
  expect(mockRetry.mock.calls.map(([path]) => path)).toEqual(['/api/transcripts/t1/waveform-retry?on=open'])
  expect(icon()!.querySelector('svg')).toHaveClass('animate-spin')

  artifact = made
  readStatus.mockResolvedValue('ready')
  await wait(3000)
  expect(screen.getByText('waveform shown')).toBeInTheDocument()
})

it('goes on waiting for one being made when asking on opening fails', async () => {
  mockRetry.mockRejectedValueOnce(new Error('offline'))
  await open('processing')
  expect(icon()!.querySelector('svg')).toHaveClass('animate-spin')
  readStatus.mockResolvedValue('ready')
  await wait(3000)
  expect(screen.getByText('waveform shown')).toBeInTheDocument()
})

it('asks once, however often Retry is pressed', async () => {
  await open('error')
  const button = retryButton()!
  await act(async () => { fireEvent.click(button); fireEvent.click(button) })
  expect(pressed()).toHaveLength(1)
})

it('says so and keeps Retry when the request itself fails', async () => {
  await open('error')
  mockRetry.mockResolvedValueOnce(answer({}, false))
  await click()
  expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Couldn't retry the waveform" }))
  expect(retryButton()).toBeInTheDocument()
})

it('reads less often after two minutes, and stops with a message after fifteen', async () => {
  mockRetry.mockResolvedValueOnce(answer({ status: 'processing' }))
  await open('processing')
  await wait(2 * 60_000)
  const early = readStatus.mock.calls.length
  await wait(60_000)
  expect(readStatus.mock.calls.length - early).toBeGreaterThanOrEqual(3)
  expect(readStatus.mock.calls.length - early).toBeLessThanOrEqual(5)
  await wait(11 * 60_000)
  let answerLate!: (status: WaveformStatus) => void
  readStatus.mockReturnValue(new Promise((resolve) => { answerLate = resolve }))
  await wait(60_000 + 3000)
  expect(await said()).toBe('The waveform is taking longer than usual')
  const reads = readStatus.mock.calls.length
  await act(async () => answerLate('processing'))
  await wait(60_000)
  expect(readStatus).toHaveBeenCalledTimes(reads)
  expect(retryButton()).toBeInTheDocument()
})

it('a waveform that is there but will not load can be loaded again', async () => {
  const good = artifact
  artifact = { version: 0 }
  readStatus.mockResolvedValue('ready')
  mockRetry.mockResolvedValueOnce(answer({ status: 'ready' }))
  await open('ready')
  await wait(2 * 60_000 + 3000)
  expect(await said()).toBe("Couldn't load the waveform")

  artifact = good
  mockRetry.mockResolvedValueOnce(answer({ status: 'ready' }))
  await click()
  expect(screen.getByText('waveform shown')).toBeInTheDocument()
})
