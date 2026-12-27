/** @vitest-environment node */
import { beforeEach, expect, test, vi } from 'vitest'

/**
 * A result that can't be processed fails its own attempt and no other: the
 * person may have started the transcript again, and that attempt is running.
 */

import { InngestTestEngine } from '@inngest/test'
import { FakeAdmin, type Row } from './helpers/fakeAdmin'

const mockAdmin: { db: FakeAdmin } = { db: new FakeAdmin() }
const mockSend = vi.fn()

vi.mock('@/infra/supabase/admin', () => ({ createAdminClient: () => mockAdmin.db.asClient() }))
vi.mock('@/infra/inngest/client', async () => ({
  ...(await vi.importActual('@/infra/inngest/client')),
  sendInngestEvent: (...a: unknown[]) => mockSend(...a),
}))

import { handleTranscriptionFailed, handleTranscriptionRequested, handleTranscriptionWebhook } from '@/lib/inngest/functions'

const transcriptId = '11111111-1111-4111-8111-111111111111'
const oldJob = '33333333-3333-4333-8333-33333333333a'
const newJob = '33333333-3333-4333-8333-33333333333b'

function setup(jobs: Row[]) {
  const db = new FakeAdmin()
  db.tables.transcripts.push({ id: transcriptId, status: 'processing' })
  db.tables.jobs.push(...jobs.map((job) => ({ transcript_id: transcriptId, ...job })))
  // transition_job_status, as far as failing goes.
  Object.assign(db, {
    rpc: async (_fn: string, args: { p_job_id: string; p_to_status: string; p_extra_fields: Row }) => {
      const job = db.rows('jobs').find((row) => row.id === args.p_job_id)!
      if (job.status === args.p_to_status) return { data: { outcome: 'noop' }, error: null }
      Object.assign(job, args.p_extra_fields, { status: args.p_to_status })
      return { data: { outcome: 'applied' }, error: null }
    },
  })
  mockAdmin.db = db
}
const statuses = () => Object.fromEntries(mockAdmin.db.rows('jobs').map((job) => [job.id, job.status]))
const transcript = () => mockAdmin.db.rows('transcripts')[0]

const fail = (data: Row = {}) =>
  new InngestTestEngine({ function: handleTranscriptionFailed }).execute({
    events: [{ name: 'transcription/failed', data: { transcriptId, jobId: oldJob, error: 'save failed', errorType: 'transcription_error', ...data } }],
  })

/** Processing the old attempt's result has run out of retries. */
const outOfRetries = () =>
  (handleTranscriptionWebhook as unknown as { opts: { onFailure: (ctx: unknown) => Promise<void> } }).opts.onFailure({
    event: { data: { event: { data: { transcriptId, jobId: oldJob, requestId: 'old-request' } } } },
    error: new Error('save failed'),
  })

beforeEach(() => {
  vi.clearAllMocks()
  mockSend.mockResolvedValue({ ids: ['evt'] })
})

test('running out of retries names the attempt, whatever state the database is in', async () => {
  setup([{ id: newJob, status: 'processing' }])
  mockAdmin.db.failingReads.add('jobs')

  await outOfRetries()

  expect(mockSend).toHaveBeenCalledWith(expect.objectContaining({
    name: 'transcription/failed',
    data: expect.objectContaining({ transcriptId, jobId: oldJob, error: 'save failed' }),
  }))
})

test('when the failure cannot even be sent, only that attempt is failed', async () => {
  setup([{ id: oldJob, status: 'processing' }, { id: newJob, status: 'queued' }])
  mockSend.mockRejectedValue(new Error('no Inngest'))

  await outOfRetries()

  expect(statuses()).toEqual({ [oldJob]: 'error', [newJob]: 'queued' })
})

test('an old attempt that failed already leaves the newer one running', async () => {
  setup([{ id: oldJob, status: 'error' }, { id: newJob, status: 'processing' }])

  await fail()

  expect(statuses()).toEqual({ [oldJob]: 'error', [newJob]: 'processing' })
})

test('a job that cannot be read is tried again, and nothing is failed meanwhile', async () => {
  setup([{ id: oldJob, status: 'processing' }, { id: newJob, status: 'queued' }])
  mockAdmin.db.failingReads.add('jobs')

  const { error } = await fail()

  expect((error as { message?: string }).message).toContain(`Failed to read job ${oldJob}`)
  expect(statuses()).toEqual({ [oldJob]: 'processing', [newJob]: 'queued' })
})

test.each([
  ['is gone', []],
  ["is another transcript's", [{ id: oldJob, status: 'processing', transcript_id: 'another' }]],
])('a job that %s is recorded for us, and nothing is failed', async (_case, others) => {
  setup([{ id: newJob, status: 'processing' }, ...others])
  const before = statuses()

  const { result } = await fail()

  expect(result).toEqual(expect.objectContaining({ status: 'missing', jobId: oldJob }))
  expect(statuses()).toEqual(before)
  expect(transcript().status).toBe('processing')
  expect(mockAdmin.db.rows('failed_events')).toEqual([expect.objectContaining({
    event_name: 'transcription/failed', error_message: 'save failed',
    event_data: { transcriptId, jobId: oldJob, errorType: 'transcription_error' },
  })])
})

test.each([
  ['the sentence its sender chose', 'Too many key terms.', 'Too many key terms.'],
  ['a general sentence when none came', undefined, 'Something went wrong while transcribing. Please try again.'],
])('tells the person %s and keeps the cause apart', async (_case, message, told) => {
  setup([{ id: oldJob, status: 'processing' }])

  await fail({ error: 'PGRST301: connection refused', message })

  expect(mockAdmin.db.rows('jobs')[0]).toEqual(expect.objectContaining({
    status: 'error', error_message: told, error_detail: 'PGRST301: connection refused',
  }))
})

test('a start that never worked is reported and saved without the signed link its cause may repeat', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  setup([{ id: oldJob, status: 'queued' }])
  // Also when it can't be sent, and is written to the job directly.
  mockSend.mockRejectedValue(new Error('inngest down'))

  await (handleTranscriptionRequested as unknown as { opts: { onFailure: (ctx: unknown) => Promise<void> } }).opts.onFailure({
    event: { data: { event: { data: { transcriptId, jobId: oldJob } } } },
    error: new Error('could not read https://storage.test/media.m4a?token=signed'),
  })

  expect(mockAdmin.db.rows('jobs')[0]).toMatchObject({ status: 'error', error_detail: 'could not read storage.test/…' })
  expect(JSON.stringify([mockSend.mock.calls, vi.mocked(console.error).mock.calls])).not.toContain('signed')
})
