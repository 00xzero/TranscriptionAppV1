import { describe, expect, test } from 'vitest'
import { classifyAttempt, type AttemptRows } from '@/core/transcription/attempt'

const callback = { transcriptId: 't1', jobId: 'j1', requestId: 'r1' }
const rows = (job: Partial<NonNullable<AttemptRows['job']>> = {}): AttemptRows => ({
  transcript: { user_id: 'owner' },
  job: { transcript_id: 't1', status: 'processing', engine_request_id: 'r1', result_object_key: null, ...job },
})

describe('classifyAttempt', () => {
  test('ours and running, before and after its result is linked', () => {
    expect(classifyAttempt(rows(), callback)).toEqual({ state: 'active', ownerId: 'owner', resultObjectKey: null })
    expect(classifyAttempt(rows({ result_object_key: 'key' }), callback))
      .toEqual({ state: 'active', ownerId: 'owner', resultObjectKey: 'key' })
  })

  test.each([
    ['the transcript was deleted', { transcript: null, job: null }, 'gone'],
    ['the job is missing', { ...rows(), job: null }, 'stale'],
    ['the job is another transcript\'s', rows({ transcript_id: 't2' }), 'stale'],
    ['the job runs another request', rows({ engine_request_id: 'r2' }), 'orphaned'],
    ['another request\'s job has failed', rows({ engine_request_id: 'r2', status: 'error' }), 'orphaned'],
    ['another request\'s job is completed', rows({ engine_request_id: 'r2', status: 'completed' }), 'orphaned'],
    ['the job is completed', rows({ status: 'completed' }), 'done'],
    ['the job failed', rows({ status: 'error' }), 'failed'],
    ['the job failed before it saved a request', rows({ status: 'error', engine_request_id: null }), 'orphaned'],
    ['the job is queued', rows({ status: 'queued', engine_request_id: null }), 'not_ready'],
    ['the request id is not saved yet', rows({ engine_request_id: null }), 'not_ready'],
  ])('%s', (_label, state, expected) => {
    expect(classifyAttempt(state, callback)).toEqual({ state: expected })
  })

  test('a callback that names an owner must name the transcript\'s, whatever else fits', () => {
    expect(classifyAttempt(rows(), { ...callback, userId: 'owner' }).state).toBe('active')
    expect(classifyAttempt(rows(), { ...callback, userId: 'someone-else' })).toEqual({ state: 'stale' })
    expect(classifyAttempt(rows({ status: 'completed' }), { ...callback, userId: 'someone-else' })).toEqual({ state: 'stale' })
  })
})
