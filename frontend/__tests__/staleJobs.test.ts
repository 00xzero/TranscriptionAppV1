/** @jest-environment node */

const mockSonioxStatus = jest.fn()
const mockAssemblyAITranscript = jest.fn()

jest.mock('@/infra/soniox', () => ({
  fetchSonioxTranscription: (...a: unknown[]) => mockSonioxStatus(...a),
  startSonioxTranscription: jest.fn(),
}))
jest.mock('@/infra/assemblyai', () => ({
  fetchAssemblyAITranscript: (...a: unknown[]) => mockAssemblyAITranscript(...a),
  startAssemblyAITranscription: jest.fn(),
}))

import { decideStaleJob, decideStaleJobs, recoveryEvent, type StaleJob } from '@/lib/inngest/stale-jobs'

const NOW = Date.parse('2026-12-23T12:00:00Z')
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()

const stale = (over: Partial<StaleJob> = {}): StaleJob => ({
  id: '33333333-3333-4333-8333-333333333333',
  transcript_id: '11111111-1111-4111-8111-111111111111',
  status: 'processing',
  created_at: minutesAgo(60),
  started_at: minutesAgo(50),
  inngest_event_id: 'request-1',
  result_object_key: null,
  transcripts: { engine: 'soniox' },
  ...over,
})

beforeEach(() => {
  jest.clearAllMocks()
  jest.spyOn(console, 'warn').mockImplementation(() => {})
})

describe('decideStaleJob', () => {
  test.each(['queued', 'processing'])('waits while Soniox says %s', async (status) => {
    mockSonioxStatus.mockResolvedValue({ transcription: { status } })
    await expect(decideStaleJob(stale(), NOW)).resolves.toEqual({ action: 'wait' })
  })

  test('makes up for a callback that never came', async () => {
    mockSonioxStatus.mockResolvedValue({ transcription: { status: 'completed' } })
    const job = stale()
    const decision = await decideStaleJob(job, NOW)

    expect(recoveryEvent(job, decision)).toEqual({
      name: 'soniox/callback',
      id: 'soniox-callback:request-1:completed:recovered',
      data: { transcriptId: job.transcript_id, jobId: job.id, requestId: 'request-1', status: 'completed' },
    })
  })

  test("passes on an engine's own failure, so its reason is read", async () => {
    mockAssemblyAITranscript.mockResolvedValue({ transcript: { status: 'error' } })
    await expect(decideStaleJob(stale({ transcripts: { engine: 'assemblyai' } }), NOW)).resolves.toEqual({
      action: 'make-up-callback', engine: 'assemblyai', requestId: 'request-1', status: 'error',
    })
  })

  test('waits when the engine cannot be asked: an outage must not throw a paid result away', async () => {
    mockSonioxStatus.mockRejectedValue(new Error('timed out'))
    await expect(decideStaleJob(stale(), NOW)).resolves.toEqual({ action: 'wait' })
  })

  test.each(['deepgram', 'soniox'])('processes a stored %s result again without asking', async (engine) => {
    const job = stale({ result_object_key: 'u/t/j.json.gz', transcripts: { engine } })
    const decision = await decideStaleJob(job, NOW)

    expect(recoveryEvent(job, decision)).toEqual({
      name: 'transcription/webhook',
      id: `transcription-webhook:${job.id}:recovered`,
      data: { transcriptId: job.transcript_id, requestId: 'request-1' },
    })
    expect(mockSonioxStatus).not.toHaveBeenCalled()
  })

  test.each([
    ['Deepgram, which cannot be asked', { transcripts: { engine: 'deepgram' } }],
    ['a job never started', { status: 'queued', started_at: null, inngest_event_id: null }],
    ['a job past the final limit, whatever the engine says', { started_at: minutesAgo(181) }],
    ['a stored result past the final limit', { started_at: minutesAgo(181), result_object_key: 'u/t/j.json.gz' }],
  ])('fails %s', async (_case, over) => {
    const decision = await decideStaleJob(stale(over), NOW)
    expect(decision).toEqual({ action: 'fail' })
    expect(recoveryEvent(stale(over), decision)).toBeNull()
    expect(mockSonioxStatus).not.toHaveBeenCalled()
  })
})

test('decides every job, a few at a time', async () => {
  let asking = 0
  let most = 0
  mockSonioxStatus.mockImplementation(async () => {
    most = Math.max(most, ++asking)
    await new Promise((resolve) => setTimeout(resolve, 1))
    asking--
    return { transcription: { status: 'processing' } }
  })
  const recent = new Date().toISOString()
  const jobs = Array.from({ length: 12 }, (_, i) => stale({ id: `job-${i}`, started_at: recent }))

  const decided = await decideStaleJobs(jobs)

  expect(decided.map(({ id }) => id)).toEqual(jobs.map(({ id }) => id))
  expect(most).toBe(5)
})
