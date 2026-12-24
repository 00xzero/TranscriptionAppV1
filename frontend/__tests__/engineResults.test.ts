/** @vitest-environment node */
import { beforeEach, describe, expect, test, vi } from 'vitest'

/**
 * Storing and failing act on the exact job attempt a callback names, never a
 * newer one, and their checks hold in the write itself. The same races against
 * a real database are in scripts/concurrency-test-engine-results.ts.
 */

const mockUpload = vi.fn(async (): Promise<void> => undefined)
const mockRemove = vi.fn(async () => undefined)

vi.mock('@/infra/supabase/transcription-results.server', () => ({
  uploadTranscriptionResult: (...a: unknown[]) => mockUpload(...(a as [])),
  removeTranscriptionResult: (...a: unknown[]) => mockRemove(...(a as [])),
}))

import { failAttempt, failRequest, failUnstartedJob, storeEngineResult } from '@/lib/transcription/engine-results.server'
import { FakeAdmin, type Row } from './helpers/fakeAdmin'

const userId = '22222222-2222-4222-8222-222222222222'
const transcriptId = '11111111-1111-4111-8111-111111111111'
const jobA = '33333333-3333-4333-8333-33333333333a'
const jobB = '33333333-3333-4333-8333-33333333333b'
const requestA = 'request-a'
const requestB = 'request-b'
const keyA = `${userId}/${transcriptId}/${jobA}.json.gz`

function setup(jobs: Array<Partial<Row> & { id: string }>) {
  const db = new FakeAdmin()
  db.tables.transcripts.push({ id: transcriptId, user_id: userId })
  for (const job of jobs) {
    db.tables.jobs.push({
      transcript_id: transcriptId,
      status: 'processing',
      engine_request_id: requestA,
      result_object_key: null,
      ...job,
    })
  }
  return db
}

const job = (db: FakeAdmin, id = jobA) => db.rows('jobs').find((row) => row.id === id)!
const callback = { transcriptId, jobId: jobA, requestId: requestA }
const fetchBody = vi.fn(async () => '{"result":true}')
const store = (db: FakeAdmin) => storeEngineResult({ supabase: db.asClient(), callback, fetchBody })
const fail = (db: FakeAdmin) =>
  failAttempt({ supabase: db.asClient(), callback, message: 'Told to the person', detail: 'the cause' })

/** Changes the database while the upload is under way. */
const duringUpload = (change: () => void) => mockUpload.mockImplementationOnce(async () => change())
const deleteTranscript = (db: FakeAdmin) => () => {
  db.tables.transcripts.length = 0
  db.tables.jobs.length = 0
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('storeEngineResult', () => {
  test('stores the body at the job\'s own key and links it', async () => {
    const db = setup([{ id: jobA }])

    await expect(store(db)).resolves.toBe('stored')
    expect(mockUpload).toHaveBeenCalledWith(expect.anything(), keyA, '{"result":true}')
    expect(job(db).result_object_key).toBe(keyA)
  })

  test('a result linked already is neither fetched nor stored again', async () => {
    const db = setup([{ id: jobA, result_object_key: keyA }])

    await expect(store(db)).resolves.toBe('stored')
    expect(fetchBody).not.toHaveBeenCalled()
    expect(mockUpload).not.toHaveBeenCalled()
  })

  test('a file at the job\'s key already (Deepgram\'s) is only linked', async () => {
    const db = setup([{ id: jobA }])

    await expect(storeEngineResult({ supabase: db.asClient(), callback, fetchBody: null })).resolves.toBe('stored')
    expect(mockUpload).not.toHaveBeenCalled()
    expect(job(db).result_object_key).toBe(keyA)
  })

  test.each([
    ['queued', { status: 'queued', engine_request_id: null }],
    ['without its request id', { engine_request_id: null }],
  ])('a job still %s throws, to be tried again, writing nothing', async (_label, state) => {
    const db = setup([{ id: jobA, ...state }])

    await expect(store(db)).rejects.toThrow('has not saved request')
    expect(mockUpload).not.toHaveBeenCalled()
  })

  test.each([
    ['done', { status: 'completed' }],
    ['failed', { status: 'error' }],
    ['orphaned', { engine_request_id: requestB }],
    ['stale', { transcript_id: 'another' }],
  ])('a job that is %s is left alone', async (outcome, state) => {
    const db = setup([{ id: jobA, ...state }])

    await expect(store(db)).resolves.toBe(outcome)
    expect(fetchBody).not.toHaveBeenCalled()
    expect(job(db).result_object_key).toBeNull()
  })

  test('a result for attempt A never lands on a newer attempt B', async () => {
    const db = setup([{ id: jobA, status: 'error' }, { id: jobB, engine_request_id: requestB }])

    await expect(store(db)).resolves.toBe('failed')
    expect(job(db, jobB)).toEqual(expect.objectContaining({ status: 'processing', result_object_key: null }))
  })

  test('the link holds its checks itself: an attempt that failed during the upload is not linked, and its file is kept', async () => {
    const db = setup([{ id: jobA }])
    duringUpload(() => { job(db).status = 'error' })

    await expect(store(db)).resolves.toBe('failed')
    expect(job(db).result_object_key).toBeNull()
    expect(mockRemove).not.toHaveBeenCalled()
  })

  test('a transcript deleted during the upload loses the file its delete could not sweep', async () => {
    const db = setup([{ id: jobA }])
    duringUpload(deleteTranscript(db))

    await expect(store(db)).resolves.toBe('gone')
    expect(mockRemove).toHaveBeenCalledWith(expect.anything(), keyA, 'storeEngineResult')
  })

  test('a failed removal of that file is logged, not thrown, since no retry could find it', async () => {
    const db = setup([{ id: jobA }])
    duringUpload(deleteTranscript(db))
    mockRemove.mockRejectedValueOnce(new Error('storage down'))
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    await expect(store(db)).resolves.toBe('gone')
    expect(logged).toHaveBeenCalledWith(expect.stringContaining(`${jobA}.json.gz may be left behind`), 'storage down')
    logged.mockRestore()
  })

  test('a refused link whose job cannot then be read throws, and the retry succeeds at once', async () => {
    const db = setup([{ id: jobA }])
    duringUpload(() => {
      job(db).status = 'queued'
      db.failingReads.add('jobs')
    })

    await expect(store(db)).rejects.toThrow('read failed')
    expect(job(db).result_object_key).toBeNull()

    job(db).status = 'processing'
    db.failingReads.delete('jobs')
    await expect(store(db)).resolves.toBe('stored')
  })

  test('a link that fails throws', async () => {
    const db = setup([{ id: jobA }])
    db.failingUpdates.add('jobs')

    await expect(store(db)).rejects.toThrow('Failed to link')
  })
})

describe('failAttempt', () => {
  test('fails the attempt it names, with what the person is told apart from the cause', async () => {
    const db = setup([{ id: jobA }])

    await expect(fail(db)).resolves.toBe('recorded')
    expect(job(db)).toEqual(expect.objectContaining({
      status: 'error',
      error_message: 'Told to the person',
      error_detail: 'the cause',
      error_type: 'transcription_error',
    }))
  })

  test('a job whose result is linked is never failed', async () => {
    const db = setup([{ id: jobA, result_object_key: keyA }])

    await expect(fail(db)).resolves.toBe('linked')
    expect(job(db).status).toBe('processing')
  })

  test.each([
    ['not_ready', { status: 'queued', engine_request_id: null }],
    ['done', { status: 'completed' }],
    ['failed', { status: 'error', error_message: 'first' }],
    ['orphaned', { engine_request_id: requestB }],
    ['stale', { transcript_id: 'another' }],
  ])('a job that is %s is left alone', async (outcome, state) => {
    const db = setup([{ id: jobA, ...state }])
    const before = { ...job(db) }

    await expect(fail(db)).resolves.toBe(outcome)
    expect(job(db)).toEqual(before)
  })

  test('a late failure for attempt A leaves the newer attempt B alone', async () => {
    const db = setup([{ id: jobA, status: 'error' }, { id: jobB, engine_request_id: requestB }])

    await expect(fail(db)).resolves.toBe('failed')
    expect(job(db, jobB).status).toBe('processing')
  })

  test('a result linked after the job was read wins: the write is refused, and the retry leaves the job alone', async () => {
    const db = setup([{ id: jobA }])
    const from = db.from.bind(db)
    let reads = 0
    // The job is read once, then written: the link lands in between.
    db.from = (table: string) => {
      if (table === 'jobs' && ++reads === 2) job(db).result_object_key = keyA
      return from(table)
    }

    await expect(fail(db)).rejects.toThrow('changed while it was being failed')
    expect(job(db).status).toBe('processing')
    await expect(fail(db)).resolves.toBe('linked')
  })

  test('an owner who is not the transcript\'s fails nothing', async () => {
    const db = setup([{ id: jobA }])

    await expect(failAttempt({
      supabase: db.asClient(), callback: { ...callback, userId: 'someone-else' }, message: 'm', detail: 'd',
    })).resolves.toBe('stale')
    expect(job(db).status).toBe('processing')
  })

  test('a deleted transcript is gone, and a write that fails throws', async () => {
    await expect(fail(new FakeAdmin())).resolves.toBe('gone')

    const db = setup([{ id: jobA }])
    db.failingUpdates.add('jobs')
    await expect(fail(db)).rejects.toThrow('Failed to fail job')
  })
})

describe('failUnstartedJob', () => {
  const failQueued = (db: FakeAdmin) =>
    failUnstartedJob({ supabase: db.asClient(), jobId: jobA, status: 'queued', message: 'Told', detail: 'timeout' })

  test('fails a job still queued', async () => {
    const db = setup([{ id: jobA, status: 'queued', engine_request_id: null }])

    await expect(failQueued(db)).resolves.toBe(true)
    expect(job(db)).toEqual(expect.objectContaining({ status: 'error', error_message: 'Told', error_detail: 'timeout' }))
    expect(db.rows('job_events')).toEqual([expect.objectContaining({
      job_id: jobA, from_status: 'queued', to_status: 'error', metadata: { context: 'failUnstartedJob', detail: 'timeout' },
    })])
  })

  test.each(['processing', 'completed', 'error'])('leaves one that is %s by now alone', async (status) => {
    const db = setup([{ id: jobA, status }])
    const before = { ...job(db) }

    await expect(failQueued(db)).resolves.toBe(false)
    expect(job(db)).toEqual(before)
    expect(db.rows('job_events')).toEqual([])
  })

  test('a write that fails throws', async () => {
    const db = setup([{ id: jobA, status: 'queued' }])
    db.failingUpdates.add('jobs')
    await expect(failQueued(db)).rejects.toThrow('Failed to fail job')
  })
})

describe('failRequest', () => {
  const failBy = (db: FakeAdmin, requestId: string) =>
    failRequest({ supabase: db.asClient(), requestId, message: 'Told', detail: 'cause' })

  test('fails the job that carries the request, and no other', async () => {
    const db = setup([{ id: jobA }, { id: jobB, engine_request_id: requestB }])

    await expect(failBy(db, requestB)).resolves.toBe('recorded')
    expect(job(db).status).toBe('processing')
    expect(job(db, jobB).status).toBe('error')
  })

  test('a request no job carries yet is not ready, whatever else is running', async () => {
    const db = setup([{ id: jobA }])

    await expect(failBy(db, 'unknown')).resolves.toBe('not_ready')
    expect(job(db).status).toBe('processing')
  })

  test('a lookup that fails throws', async () => {
    const db = setup([{ id: jobA }])
    db.failingReads.add('jobs')

    await expect(failBy(db, requestA)).rejects.toThrow('Failed to find the job')
  })
})
