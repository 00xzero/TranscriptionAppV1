/** @vitest-environment node */
import { describe, expect, test, vi } from 'vitest'

import { transitionJob, forceJobError } from '@/lib/transcription/transition'

const VALID_JOB_ID = '11111111-1111-1111-1111-111111111111'

function createMockSupabase(rpcResult: unknown, reReadStatus?: string) {
  const singleMock = vi.fn(async () => ({
    data: reReadStatus ? { status: reReadStatus } : null,
    error: null,
  }))
  const eqMock = vi.fn(() => ({ single: singleMock }))
  const selectMock = vi.fn(() => ({ eq: eqMock }))

  return {
    client: {
      rpc: vi.fn(async () => ({ data: rpcResult, error: null })),
      from: vi.fn(() => ({
        select: selectMock,
        update: vi.fn(() => ({
          eq: vi.fn(() => ({
            in: vi.fn(async () => ({ error: null })),
          })),
        })),
      })),
    } as any,
    rpcMock: undefined as any,
  }
}

describe('transitionJob', () => {
  test('valid transition returns applied', async () => {
    const { client } = createMockSupabase({ outcome: 'applied', previous_status: 'queued' })

    const result = await transitionJob({
      supabase: client,
      jobId: VALID_JOB_ID,
      to: 'processing',
      context: 'test',
    })

    expect(result).toEqual({ outcome: 'applied', previousStatus: 'queued', error: undefined })
    expect(client.rpc).toHaveBeenCalledWith('transition_job_status', {
      p_job_id: VALID_JOB_ID,
      p_to_status: 'processing',
      p_extra_fields: {},
      p_metadata: {},
      p_context: 'test',
    })
  })

  test('idempotent call (already at target) returns noop', async () => {
    const { client } = createMockSupabase({ outcome: 'noop', previous_status: 'completed' })

    const result = await transitionJob({
      supabase: client,
      jobId: VALID_JOB_ID,
      to: 'completed',
    })

    expect(result).toEqual({ outcome: 'noop', previousStatus: 'completed', error: undefined })
  })

  test('invalid transition returns invalid', async () => {
    const { client } = createMockSupabase({
      outcome: 'invalid',
      error: 'Invalid transition: completed -> queued',
      previous_status: 'completed',
    })

    const result = await transitionJob({
      supabase: client,
      jobId: VALID_JOB_ID,
      to: 'queued',
    })

    expect(result.outcome).toBe('invalid')
    expect(result.error).toContain('Invalid transition')
  })

  test('conflict + re-read at target → noop (duplicate replay)', async () => {
    const { client } = createMockSupabase(
      { outcome: 'conflict', previous_status: 'processing' },
      'completed' // re-read returns target status
    )

    const result = await transitionJob({
      supabase: client,
      jobId: VALID_JOB_ID,
      to: 'completed',
    })

    expect(result).toEqual({ outcome: 'noop', previousStatus: 'processing' })
  })

  test('conflict + re-read not at target → conflict', async () => {
    const { client } = createMockSupabase(
      { outcome: 'conflict', previous_status: 'processing' },
      'error' // re-read shows different status
    )

    const result = await transitionJob({
      supabase: client,
      jobId: VALID_JOB_ID,
      to: 'completed',
    })

    expect(result).toEqual({ outcome: 'conflict', previousStatus: 'processing' })
  })

  test('metadata and context passed through to RPC', async () => {
    const { client } = createMockSupabase({ outcome: 'applied', previous_status: 'processing' })

    await transitionJob({
      supabase: client,
      jobId: VALID_JOB_ID,
      to: 'completed',
      metadata: { segmentCount: 5 },
      context: 'handleTranscriptionCompleted',
      extraJobFields: { finished_at: '2026-01-01T00:00:00Z' },
    })

    expect(client.rpc).toHaveBeenCalledWith('transition_job_status', {
      p_job_id: VALID_JOB_ID,
      p_to_status: 'completed',
      p_extra_fields: { finished_at: '2026-01-01T00:00:00Z' },
      p_metadata: { segmentCount: 5 },
      p_context: 'handleTranscriptionCompleted',
    })
  })

  test('RPC error returns invalid with message', async () => {
    const client = {
      rpc: vi.fn(async () => ({ data: null, error: { message: 'RPC failed' } })),
      from: vi.fn(),
    } as any

    const result = await transitionJob({
      supabase: client,
      jobId: VALID_JOB_ID,
      to: 'processing',
    })

    expect(result).toEqual({ outcome: 'invalid', error: 'RPC failed' })
  })

  test('invalid to status returns { outcome: invalid } without throwing', async () => {
    const client = { rpc: vi.fn(), from: vi.fn() } as any

    const result = await transitionJob({
      supabase: client,
      jobId: VALID_JOB_ID,
      to: 'bad_status' as any,
    })

    expect(result.outcome).toBe('invalid')
    expect(client.rpc).not.toHaveBeenCalled()
  })

  test('malformed jobId (non-UUID) returns { outcome: invalid } without throwing', async () => {
    const client = { rpc: vi.fn(), from: vi.fn() } as any

    const result = await transitionJob({
      supabase: client,
      jobId: 'not-a-uuid',
      to: 'processing',
    })

    expect(result.outcome).toBe('invalid')
    expect(result.error).toContain('UUID')
    expect(client.rpc).not.toHaveBeenCalled()
  })
})

describe('forceJobError', () => {
  test('updates with WHERE status IN (queued, processing)', async () => {
    const inMock = vi.fn(async () => ({ error: null }))
    const eqMock = vi.fn(() => ({ in: inMock }))
    const updateMock = vi.fn(() => ({ eq: eqMock }))
    const client = {
      from: vi.fn(() => ({ update: updateMock })),
    } as any

    const saved = await forceJobError({
      supabase: client,
      jobId: VALID_JOB_ID,
      extraJobFields: {
        error_message: 'Transcription timed out',
        error_type: 'transcription_error',
        error_detail: 'x'.repeat(600),
      },
      context: 'test',
    })

    expect(saved).toBe(true)
    expect(client.from).toHaveBeenCalledWith('jobs')
    expect(updateMock).toHaveBeenCalled()
    const [updateArg] = updateMock.mock.calls[0] as unknown as [Record<string, unknown>]
    expect(updateArg.status).toBe('error')
    expect(updateArg).toMatchObject({
      error_message: 'Transcription timed out',
      error_type: 'transcription_error',
      error_detail: 'x'.repeat(500),
    })
    expect(updateArg).not.toHaveProperty('payload')
    expect(eqMock).toHaveBeenCalledWith('id', VALID_JOB_ID)
    expect(inMock).toHaveBeenCalledWith('status', ['queued', 'processing'])
  })

  test('never throws even on error', async () => {
    const client = {
      from: vi.fn(() => ({
        update: vi.fn(() => ({
          eq: vi.fn(() => ({
            in: vi.fn(async () => ({ error: { message: 'db error' } })),
          })),
        })),
      })),
    } as any

    // Should not throw, and says the write did not go through
    await expect(
      forceJobError({ supabase: client, jobId: VALID_JOB_ID, context: 'test' })
    ).resolves.toBe(false)
  })

  test('does not overwrite completed jobs (WHERE clause guards)', async () => {
    const inMock = vi.fn(async () => ({ error: null }))
    const eqMock = vi.fn(() => ({ in: inMock }))
    const updateMock = vi.fn(() => ({ eq: eqMock }))
    const client = {
      from: vi.fn(() => ({ update: updateMock })),
    } as any

    await forceJobError({ supabase: client, jobId: VALID_JOB_ID })

    // Verify the IN clause excludes completed/error
    expect(inMock).toHaveBeenCalledWith('status', ['queued', 'processing'])
  })
})
