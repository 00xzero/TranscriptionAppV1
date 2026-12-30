/** @vitest-environment node */
import { beforeEach, describe, expect, test, vi } from 'vitest'

const mockSonioxStatus = vi.fn()
const mockAssemblyAITranscript = vi.fn()

import { DeepgramCallbackDataSchema } from '@/contracts/events'
import { EngineJobMissingError } from '@/infra/engine-errors'

vi.mock('@/infra/soniox', () => ({
  fetchSonioxTranscription: (...a: unknown[]) => mockSonioxStatus(...a),
  startSonioxTranscription: vi.fn(),
}))
vi.mock('@/infra/assemblyai', () => ({
  fetchAssemblyAITranscript: (...a: unknown[]) => mockAssemblyAITranscript(...a),
  startAssemblyAITranscription: vi.fn(),
}))

const mockAdmin: { db: FakeAdmin } = { db: new FakeAdmin() }
vi.mock('@/infra/supabase/admin', () => ({ createAdminClient: () => mockAdmin.db.asClient() }))

import { FakeAdmin } from './helpers/fakeAdmin'
import { decideStaleJob, decideStaleJobs, recoveryEvent, type StaleJob } from '@/lib/inngest/stale-jobs'

const NOW = Date.parse('2026-12-23T12:00:00Z')
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()

const USER = '22222222-2222-4222-8222-222222222222'
const ran = (engine: string) => ({ engine, user_id: USER })
const stale = (over: Partial<StaleJob> = {}): StaleJob => ({
  id: '33333333-3333-4333-8333-333333333333',
  transcript_id: '11111111-1111-4111-8111-111111111111',
  status: 'processing',
  created_at: minutesAgo(60),
  started_at: minutesAgo(50),
  engine_request_id: 'request-1',
  result_object_key: null,
  transcripts: ran('soniox'),
  ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  mockAdmin.db = new FakeAdmin()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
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
      id: 'soniox-callback:request-1:completed:recovered:1',
      data: { transcriptId: job.transcript_id, jobId: job.id, requestId: 'request-1', status: 'completed' },
    })
  })

  test("passes on an engine's own failure, so its reason is read", async () => {
    mockAssemblyAITranscript.mockResolvedValue({ transcript: { status: 'error' } })
    await expect(decideStaleJob(stale({ transcripts: ran('assemblyai') }), NOW)).resolves.toEqual({
      action: 'make-up-callback', engine: 'assemblyai', requestId: 'request-1', status: 'error', period: 1,
    })
  })

  test('waits when the engine cannot be asked: an outage must not throw a paid result away', async () => {
    mockSonioxStatus.mockRejectedValue(new Error('timed out'))
    await expect(decideStaleJob(stale(), NOW)).resolves.toEqual({ action: 'wait' })
  })

  test('fails a job the engine no longer has', async () => {
    mockSonioxStatus.mockRejectedValue(new EngineJobMissingError('404'))
    await expect(decideStaleJob(stale(), NOW)).resolves.toEqual({ action: 'fail' })
  })

  test('fails a job on a reused result that was never linked, without asking: no engine knows it', async () => {
    await expect(decideStaleJob(stale({ engine_request_id: 'reused:job' }), NOW)).resolves.toEqual({ action: 'fail' })
    expect(mockSonioxStatus).not.toHaveBeenCalled()
  })

  test.each(['deepgram', 'soniox'])('processes a stored %s result again without asking', async (engine) => {
    const job = stale({ result_object_key: 'u/t/j.json.gz', transcripts: ran(engine) })
    const decision = await decideStaleJob(job, NOW)

    expect(recoveryEvent(job, decision)).toEqual({
      name: 'transcription/webhook',
      id: `transcription-webhook:${job.id}:recovered:1`,
      data: { transcriptId: job.transcript_id, jobId: job.id, requestId: 'request-1' },
    })
    expect(mockSonioxStatus).not.toHaveBeenCalled()
  })

  test('fails a job never started', async () => {
    const job = stale({ status: 'queued', started_at: null, engine_request_id: null })
    const decision = await decideStaleJob(job, NOW)
    expect(decision).toEqual({ action: 'fail' })
    expect(recoveryEvent(job, decision)).toBeNull()
    expect(mockSonioxStatus).not.toHaveBeenCalled()
  })
})

describe('before the timeout', () => {
  const early = (over: Partial<StaleJob> = {}) => stale({ started_at: minutesAgo(11), ...over })

  test('a job finished at the engine already gets the callback it missed', async () => {
    mockSonioxStatus.mockResolvedValue({ transcription: { status: 'completed' } })
    await expect(decideStaleJob(early(), NOW)).resolves.toEqual({
      action: 'make-up-callback', engine: 'soniox', requestId: 'request-1', status: 'completed', period: 0,
    })
  })

  test('a job the engine says has failed gets the callback it missed too', async () => {
    mockSonioxStatus.mockResolvedValue({ transcription: { status: 'error' } })
    await expect(decideStaleJob(early(), NOW)).resolves.toMatchObject({ action: 'make-up-callback', status: 'error' })
  })

  test('nothing else is failed, not even a job the engine does not have', async () => {
    mockSonioxStatus.mockRejectedValue(new EngineJobMissingError('404'))
    await expect(decideStaleJob(early(), NOW)).resolves.toEqual({ action: 'wait' })
    await expect(decideStaleJob(early({ engine_request_id: 'reused:job' }), NOW)).resolves.toEqual({ action: 'wait' })
  })

  test('a result that is stored is left to the run that is processing it', async () => {
    await expect(decideStaleJob(early({ result_object_key: 'u/t/j.json.gz' }), NOW)).resolves.toEqual({ action: 'wait' })
  })

  test('a Deepgram job waits and is not looked for: its result may still be on its way', async () => {
    const storage = vi.spyOn(mockAdmin.db.storage, 'from')
    await expect(decideStaleJob(early({ transcripts: ran('deepgram') }), NOW)).resolves.toEqual({ action: 'wait' })
    expect(storage).not.toHaveBeenCalled()
  })
})

// Deepgram has no job to ask about: what counts is whether its result is in Storage.
describe.each([['past the timeout', 50, 1], ['past the limit for waiting', 181, 4]])('a Deepgram job %s', (_when, minutes, period) => {
  const job = stale({ transcripts: ran('deepgram'), started_at: minutesAgo(minutes) })

  test('is carried on when its result is stored and only the note was lost', async () => {
    mockAdmin.db.files = [`${USER}/${job.transcript_id}/${job.id}.json.gz`]

    const event = recoveryEvent(job, await decideStaleJob(job, NOW))

    expect(event).toEqual({
      name: 'deepgram/callback',
      id: `deepgram-callback:${job.id}:stored:recovered:${period}`,
      data: { transcriptId: job.transcript_id, jobId: job.id, userId: USER, outcome: 'stored' },
    })
    expect(DeepgramCallbackDataSchema.safeParse(event?.data).success).toBe(true)
  })

  test('fails when there is none, and says that it never reached us', async () => {
    // Another attempt's is not this one's.
    mockAdmin.db.files = [`${USER}/${job.transcript_id}/another.json.gz`]
    const decision = await decideStaleJob(job, NOW)
    expect(decision).toEqual({ action: 'fail', message: "Deepgram's transcript never reached us. Please try again." })
    expect(recoveryEvent(job, decision)).toBeNull()
  })

  test('waits while Storage cannot say', async () => {
    mockAdmin.db.infoError = { message: 'storage down' }
    await expect(decideStaleJob(job, NOW)).resolves.toEqual({ action: 'wait' })
  })
})

describe('past the limit for waiting (3 hours)', () => {
  const late = (over: Partial<StaleJob> = {}) => stale({ started_at: minutesAgo(181), ...over })

  test('a stored result is still processed', async () => {
    await expect(decideStaleJob(late({ result_object_key: 'u/t/j.json.gz' }), NOW))
      .resolves.toEqual({ action: 'process-stored', requestId: 'request-1', period: 4 })
    expect(mockSonioxStatus).not.toHaveBeenCalled()
  })

  test('a job finished at the engine still gets its callback', async () => {
    mockSonioxStatus.mockResolvedValue({ transcription: { status: 'completed' } })
    await expect(decideStaleJob(late(), NOW)).resolves.toEqual({
      action: 'make-up-callback', engine: 'soniox', requestId: 'request-1', status: 'completed', period: 4,
    })
  })

  test('an engine still working is no longer waited for', async () => {
    mockSonioxStatus.mockResolvedValue({ transcription: { status: 'processing' } })
    await expect(decideStaleJob(late(), NOW)).resolves.toEqual({ action: 'fail' })
  })

  test('nor is one that cannot be asked', async () => {
    mockSonioxStatus.mockRejectedValue(new Error('timed out'))
    await expect(decideStaleJob(late(), NOW)).resolves.toEqual({ action: 'fail' })
  })
})

test('a recovery keeps its id within a timeout period, and gets a new one in the next', async () => {
  const idAt = async (minutes: number) => {
    const job = stale({ started_at: minutesAgo(minutes), result_object_key: 'u/t/j.json.gz' })
    return recoveryEvent(job, await decideStaleJob(job, NOW))?.id
  }

  expect(await idAt(50)).toBe(await idAt(80))
  expect(await idAt(50)).not.toBe(await idAt(95))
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

test('out of time to ask engines, it still settles every job it needn\'t ask about', async () => {
  const start = Date.now()
  const recent = new Date(start - 50 * 60_000).toISOString()
  // The first five answers take the whole budget.
  mockSonioxStatus.mockImplementation(async () => {
    clock.mockReturnValue(start + 201_000)
    return { transcription: { status: 'processing' } }
  })
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start)
  const asked = Array.from({ length: 5 }, (_, i) => stale({ id: `asked-${i}`, started_at: recent }))
  const rest = [
    stale({ id: 'soniox', started_at: recent }),
    stale({ id: 'stored', started_at: recent, result_object_key: 'u/t/j.json.gz' }),
    stale({ id: 'deepgram', started_at: recent, transcripts: ran('deepgram') }),
    stale({ id: 'queued', started_at: null, status: 'queued', engine_request_id: null }),
  ]

  const decided = await decideStaleJobs([...asked, ...rest])
  clock.mockRestore()

  expect(mockSonioxStatus).toHaveBeenCalledTimes(5)
  expect(decided.slice(5).map(({ id, decision }) => `${id}: ${decision.action}`))
    .toEqual(['soniox: wait', 'stored: process-stored', 'deepgram: wait', 'queued: fail'])
})
