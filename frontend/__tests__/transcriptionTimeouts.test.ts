/** @vitest-environment node */
import { beforeEach, expect, type Mock, test, vi } from 'vitest'

/**
 * The timeout job against an in-memory database: it settles jobs past the
 * timeout, and never one that has moved on since it was read. What it decides
 * for each job is tested in staleJobs.test.ts.
 */

import { InngestTestEngine } from '@inngest/test'
import { FakeAdmin, type Row } from './helpers/fakeAdmin'

const mockAdmin: { db: FakeAdmin } = { db: new FakeAdmin() }

vi.mock('@/infra/supabase/admin', () => ({ createAdminClient: () => mockAdmin.db.asClient() }))
const elevenLabsHas = vi.fn()
vi.mock('@/infra/elevenlabs', async (original) => ({ ...await original<object>(), hasElevenLabsTranscript: (id: string) => elevenLabsHas(id) }))

import { handleTranscriptionTimeouts } from '@/lib/inngest/functions'

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
const processing = (id: string, over: Partial<Row> = {}): Row => ({
  id, transcript_id: 't-1', status: 'processing', created_at: minutesAgo(50), started_at: minutesAgo(50),
  engine_request_id: `request-${id}`, result_object_key: null, transcripts: { engine: 'deepgram', user_id: 'owner' }, ...over,
})
const queued = (id: string, over: Partial<Row> = {}) =>
  processing(id, { status: 'queued', started_at: null, engine_request_id: null, ...over })

function setup(jobs: Row[]) {
  mockAdmin.db = new FakeAdmin()
  mockAdmin.db.tables.transcripts.push({ id: 't-1', user_id: 'owner' })
  mockAdmin.db.tables.jobs.push(...jobs)
}
const statuses = () => Object.fromEntries(mockAdmin.db.rows('jobs').map((job) => [job.id, job.status]))

const recover = vi.fn()
/** `sinceRead` changes the database after the jobs were read, before they are settled. */
async function run(sinceRead?: () => void) {
  const found = sinceRead && mockAdmin.db.rows('jobs').map((job) => ({ ...job }))
  sinceRead?.()
  const out = await new InngestTestEngine({ function: handleTranscriptionTimeouts }).execute({
    events: [{ name: 'inngest/scheduled.timer', data: { cron: '*/10 * * * *' } }],
    steps: [
      { id: 'recover-stale-jobs', handler: () => recover() },
      ...(found ? [{ id: 'find-stale-jobs', handler: () => found }] : []),
    ],
  })
  return { ...out, sendEvent: out.ctx.step.sendEvent as unknown as Mock }
}

beforeEach(() => {
  vi.clearAllMocks()
})

test('fails jobs past the timeout, queued or running, and leaves the rest', async () => {
  setup([
    processing('running'), queued('waiting'), processing('no-start', { started_at: null }),
    processing('recent', { started_at: minutesAgo(5) }), queued('just-queued', { created_at: minutesAgo(5) }),
    processing('done', { status: 'completed' }),
  ])

  const { result } = await run()

  expect(result).toEqual({ timedOutJobs: 3, recoveredJobs: 0, timeoutMinutes: 45 })
  expect(statuses()).toEqual({
    'running': 'error', 'waiting': 'error', 'no-start': 'error',
    'recent': 'processing', 'just-queued': 'queued', 'done': 'completed',
  })
  for (const [id, error_message] of [
    ['running', "Deepgram's transcript never reached us. Please try again."],
    ['waiting', 'Transcription timed out. Please try again.'],
  ]) {
    expect(mockAdmin.db.rows('jobs').find((job) => job.id === id)).toEqual(expect.objectContaining({
      error_message,
      error_type: 'transcription_error',
      error_detail: 'timeout',
    }))
  }
})

test('carries on a job whose result is stored instead of failing it', async () => {
  setup([processing('job-1', { result_object_key: 'u/t/j.json.gz' })])

  const { result, sendEvent } = await run()

  expect(result).toEqual(expect.objectContaining({ timedOutJobs: 0, recoveredJobs: 1 }))
  expect(sendEvent).toHaveBeenCalledWith('recover-stale-jobs', [expect.objectContaining({ name: 'transcription/webhook' })])
  expect(recover).toHaveBeenCalledTimes(1)
  expect(statuses()).toEqual({ 'job-1': 'processing' })
})

test('carries on a Deepgram job whose result is stored and whose note was lost', async () => {
  setup([processing('job-1')])
  mockAdmin.db.files = ['owner/t-1/job-1.json.gz']

  const { sendEvent } = await run()

  expect(sendEvent).toHaveBeenCalledWith('recover-stale-jobs', [expect.objectContaining({
    name: 'deepgram/callback', data: { transcriptId: 't-1', jobId: 'job-1', userId: 'owner', outcome: 'stored' },
  })])
  expect(statuses()).toEqual({ 'job-1': 'processing' })
})

test('an ElevenLabs transcript whose callback was lost is fetched long before the timeout', async () => {
  const elevenlabs = { transcripts: { engine: 'elevenlabs', user_id: 'owner' } }
  setup([
    processing('finished', { ...elevenlabs, started_at: minutesAgo(11) }),
    processing('running', { ...elevenlabs, started_at: minutesAgo(12) }),
    processing('too-soon', { ...elevenlabs, started_at: minutesAgo(9) }),
    processing('deepgram', { started_at: minutesAgo(44) }),
  ])
  elevenLabsHas.mockImplementation(async (id) => id !== 'request-running')

  const { result, sendEvent } = await run()

  expect(result).toEqual(expect.objectContaining({ timedOutJobs: 0, recoveredJobs: 1 }))
  expect(sendEvent).toHaveBeenCalledWith('recover-stale-jobs', [expect.objectContaining({
    name: 'elevenlabs/callback', data: { transcriptId: 't-1', jobId: 'finished', requestId: 'request-finished', status: 'completed' },
  })])
  expect(new Set(Object.values(statuses()))).toEqual(new Set(['processing']))
})

test('a job that moved on after it was read is left alone', async () => {
  const jobs = [processing('linked'), queued('started'), queued('finished'), queued('still-waiting')]
  setup(jobs)

  const { result, error } = await run(() => {
    jobs[0].result_object_key = 'owner/t-1/linked.json.gz'
    Object.assign(jobs[1], { status: 'processing', engine_request_id: 'request-new', started_at: minutesAgo(0) })
    jobs[2].status = 'completed'
  })

  expect(error).toBeUndefined()
  expect(result).toEqual(expect.objectContaining({ timedOutJobs: 1 }))
  expect(statuses()).toEqual({ 'linked': 'processing', 'started': 'processing', 'finished': 'completed', 'still-waiting': 'error' })
})

test('writes that fail are reported together, so the step is retried', async () => {
  setup([processing('job-1'), queued('job-2')])
  mockAdmin.db.failingUpdates.add('jobs')

  const { error } = await run()

  const message = (error as { message?: string }).message
  expect(message).toContain('Failed to mark 2 job(s)')
  expect(message).toContain('job-1')
  expect(message).toContain('job-2')
})
