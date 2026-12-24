/** @vitest-environment node */
import { beforeEach, describe, expect, type Mock, test, vi } from 'vitest'

import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { InngestTestEngine } from '@inngest/test'

const finalizeSingleMock = vi.fn()
const reconcileMaybeSingleMock = vi.fn()
const reconcileSelectMock = vi.fn()
const referenceMaybeSingleMock = vi.fn()
const uploadMock = vi.fn()
const removeMock = vi.fn()
const computePeaksMock = vi.fn()
const claimMock = vi.fn()
const currentSourceMock = vi.fn()
const transcriptSingleMock = vi.fn()
const failureUpdateMock = vi.fn()
const updates: { patch: unknown; filters: unknown[] }[] = []

vi.mock('@/infra/supabase/storage', () => ({
  getSignedMediaUrl: vi.fn(async () => ({ url: 'https://example.test/media', error: null })),
}))

vi.mock('@/lib/audio/ffmpeg', () => ({
  probeMedia: vi.fn(async () => ({ durationSeconds: 2, totalSamples: 100 })),
  spawnPcmStream: vi.fn(async () => {
    const process = new EventEmitter() as EventEmitter & {
      stdout: Readable
      stderr: EventEmitter
      exitCode: number | null
      killed: boolean
      kill: Mock
    }
    process.stdout = Readable.from([])
    process.stderr = new EventEmitter()
    process.exitCode = 0
    process.killed = false
    process.kill = vi.fn()
    return process
  }),
}))

vi.mock('@/lib/audio/compute-peaks', async () => {
  const actual = await vi.importActual('@/lib/audio/compute-peaks')
  return { ...actual, computePeaks: (...args: unknown[]) => computePeaksMock(...args) }
})

vi.mock('@/infra/supabase/admin', () => ({
  createAdminClient: () => ({
    storage: {
      from: () => ({ upload: uploadMock, remove: removeMock }),
    },
    from: () => ({
      update: (patch: unknown) => {
        const filters: unknown[] = []
        updates.push({ patch, filters })
        const query = {
          eq: (...filter: unknown[]) => { filters.push(filter); return query },
          in: () => Object.assign(Promise.resolve(failureUpdateMock()), query),
          select: () => ({ single: finalizeSingleMock, maybeSingle: claimMock }),
        }
        return query
      },
      select: (columns: string) => {
        if (columns === 'id') {
          return {
            eq: () => ({
              eq: () => ({
                limit: () => ({ maybeSingle: referenceMaybeSingleMock }),
              }),
            }),
          }
        }
        if (columns === 'source_object_key') return { eq: () => ({ maybeSingle: currentSourceMock }) }
        reconcileSelectMock(columns)
        return {
          eq: () => ({ maybeSingle: reconcileMaybeSingleMock, single: transcriptSingleMock }),
        }
      },
    }),
  }),
}))

import { handleWaveformRequested } from '@/lib/inngest/functions/handle-waveform-requested'

const transcriptId = '11111111-1111-4111-8111-111111111111'
const userId = '22222222-2222-4222-8222-222222222222'
const sourceObjectKey = `${userId}/${transcriptId}/audio.webm`
const waveformObjectKey = `${userId}/${transcriptId}/waveform.json`
const event = {
  name: 'waveform/requested',
  data: { transcriptId, userId, sourceObjectKey },
} as const

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (error && typeof error === 'object' && 'message' in error) {
    return String(error.message)
  }
  return String(error)
}

async function execute() {
  const engine = new InngestTestEngine({ function: handleWaveformRequested })
  return engine.execute({
    events: [event],
    steps: [{
      id: 'mark-processing',
      handler: () => ({ shouldGenerate: true, verifiedSourceObjectKey: sourceObjectKey }),
    }],
  })
}

describe('waveform finalization reconciliation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    updates.length = 0
    failureUpdateMock.mockReturnValue({ error: null })
    computePeaksMock.mockResolvedValue({ peaks: new Float32Array([0.1, 0.2]), pointsPerSecond: 1 })
    uploadMock.mockResolvedValue({ error: null })
    currentSourceMock.mockResolvedValue({ data: { source_object_key: sourceObjectKey }, error: null })
    removeMock.mockResolvedValue({ data: [{ name: waveformObjectKey }], error: null })
    referenceMaybeSingleMock.mockResolvedValue({ data: null, error: null })
    finalizeSingleMock.mockResolvedValue({ data: { id: transcriptId }, error: null })
    reconcileMaybeSingleMock.mockResolvedValue({
      data: {
        waveform_object_key: waveformObjectKey,
        waveform_status: 'ready',
        waveform_points_per_second: 1,
        waveform_version: 1,
      },
      error: null,
    })
  })

  test('finalizes only for the file the waveform was made from', async () => {
    await execute()
    expect(updates).toEqual([expect.objectContaining({ filters: [['id', transcriptId], ['source_object_key', sourceObjectKey]] })])
  })

  test.each([
    ['replaced', { source_object_key: `${userId}/${transcriptId}/prepared.m4a` }],
    ['deleted', null],
  ])('a file %s meanwhile: its waveform overwrites nothing', async (_case, data) => {
    currentSourceMock.mockResolvedValue({ data, error: null })
    const { error } = await execute()
    expect((error as { name?: string })?.name).toBe('NonRetriableError')
    expect(uploadMock).not.toHaveBeenCalled()
    expect(removeMock).not.toHaveBeenCalled()
  })

  test.each([[{}, 0], [{ retry: 2 }, 2]])('a request %j claims and fails only its own retry of its own file', async (extra, retry) => {
    const own = [['id', transcriptId], ['source_object_key', sourceObjectKey], ['waveform_retries', retry]]
    const data = { ...event.data, ...extra }
    reconcileMaybeSingleMock.mockResolvedValue({ data: null, error: null })
    claimMock.mockResolvedValue({ data: null, error: null })
    const row = { user_id: userId, source_object_key: sourceObjectKey, waveform_status: 'pending', waveform_version: null }
    transcriptSingleMock.mockResolvedValue({ data: row, error: null })

    const { result } = await new InngestTestEngine({ function: handleWaveformRequested }).execute({ events: [{ ...event, data }] })
    expect(result).toEqual({ status: 'skipped', transcriptId })
    expect(updates).toEqual([{ patch: { waveform_status: 'processing' }, filters: own }])

    updates.length = 0
    const onFailure = handleWaveformRequested.opts.onFailure as unknown as (input: unknown) => Promise<void>
    await onFailure({ event: { data: { event: { data } } } })
    expect(updates).toEqual([{ patch: { waveform_status: 'error' }, filters: own }])
  })

  test('a failure that cannot be recorded throws, so it is retried', async () => {
    failureUpdateMock.mockReturnValue({ error: { message: 'write failed' } })
    const onFailure = handleWaveformRequested.opts.onFailure as unknown as (input: unknown) => Promise<void>
    await expect(onFailure({ event: { data: { event } } })).rejects.toThrow('write failed')
  })

  test('serializes waveform processing per transcript', () => {
    expect(handleWaveformRequested.opts.concurrency).toEqual({
      limit: 1,
      key: 'event.data.transcriptId',
    })
  })

  test.each(['PJ002', 'PGRST116'])('compensates and fails non-retriably for %s', async (code) => {
    finalizeSingleMock.mockResolvedValue({
      data: null,
      error: { code, message: 'link rejected' },
    })

    const { error } = await execute()

    expect(getErrorMessage(error)).toContain('link rejected')
    expect((error as { name?: string })?.name).toBe('NonRetriableError')
    expect(removeMock).toHaveBeenCalledWith([waveformObjectKey])
    expect(reconcileMaybeSingleMock).not.toHaveBeenCalled()
  })

  test('treats an ambiguous response as success when reconciliation finds the key', async () => {
    finalizeSingleMock.mockResolvedValue({
      data: null,
      error: { code: 'ETIMEDOUT', message: 'response lost' },
    })

    const { result, error } = await execute()

    expect(error).toBeUndefined()
    expect(result).toMatchObject({ status: 'ready', transcriptId })
    expect(reconcileMaybeSingleMock).toHaveBeenCalled()
    expect(reconcileSelectMock).toHaveBeenCalledWith(
      'waveform_object_key, waveform_status, waveform_points_per_second, waveform_version'
    )
    expect(removeMock).not.toHaveBeenCalled()
  })

  test.each([
    ['status', { waveform_status: 'processing' }],
    ['version', { waveform_version: 2 }],
    ['points per second', { waveform_points_per_second: 2 }],
  ])('does not accept a matching key with different %s', async (_field, override) => {
    finalizeSingleMock.mockResolvedValue({
      data: null,
      error: { code: 'ETIMEDOUT', message: 'response lost' },
    })
    reconcileMaybeSingleMock.mockResolvedValue({
      data: {
        waveform_object_key: waveformObjectKey,
        waveform_status: 'ready',
        waveform_points_per_second: 1,
        waveform_version: 1,
        ...override,
      },
      error: null,
    })

    const { error } = await execute()

    expect(getErrorMessage(error)).toContain('response lost')
    expect(removeMock).toHaveBeenCalledWith([waveformObjectKey])
  })

  test('removes the upload and preserves a retriable error when reconciliation differs', async () => {
    finalizeSingleMock.mockResolvedValue({
      data: null,
      error: { code: 'ETIMEDOUT', message: 'response lost' },
    })
    reconcileMaybeSingleMock.mockResolvedValue({
      data: {
        waveform_object_key: 'different-key',
        waveform_status: 'ready',
        waveform_points_per_second: 1,
        waveform_version: 1,
      },
      error: null,
    })

    const { error } = await execute()

    expect(getErrorMessage(error)).toContain('response lost')
    expect((error as { name?: string })?.name).not.toBe('NonRetriableError')
    expect(removeMock).toHaveBeenCalledWith([waveformObjectKey])
  })

  test('preserves a waveform object still referenced by a ready transcript', async () => {
    finalizeSingleMock.mockResolvedValue({
      data: null,
      error: { code: 'ETIMEDOUT', message: 'response lost' },
    })
    reconcileMaybeSingleMock.mockResolvedValue({
      data: {
        waveform_object_key: waveformObjectKey,
        waveform_status: 'ready',
        waveform_points_per_second: 2,
        waveform_version: 1,
      },
      error: null,
    })
    referenceMaybeSingleMock.mockResolvedValue({
      data: { id: transcriptId },
      error: null,
    })

    const { error } = await execute()

    expect(getErrorMessage(error)).toContain('response lost')
    expect(referenceMaybeSingleMock).toHaveBeenCalled()
    expect(removeMock).not.toHaveBeenCalled()
  })

  test('preserves the waveform object when its reference check fails', async () => {
    finalizeSingleMock.mockResolvedValue({
      data: null,
      error: { code: 'ETIMEDOUT', message: 'response lost' },
    })
    reconcileMaybeSingleMock.mockResolvedValue({
      data: null,
      error: null,
    })
    referenceMaybeSingleMock.mockResolvedValue({
      data: null,
      error: { message: 'reference read failed' },
    })

    const { error } = await execute()

    expect(getErrorMessage(error)).toContain('response lost')
    expect(removeMock).not.toHaveBeenCalled()
  })

  test('does not touch storage when reconciliation itself fails', async () => {
    finalizeSingleMock.mockResolvedValue({
      data: null,
      error: { code: 'ETIMEDOUT', message: 'response lost' },
    })
    reconcileMaybeSingleMock.mockResolvedValue({
      data: null,
      error: { message: 'read failed' },
    })

    const { error } = await execute()

    expect(getErrorMessage(error)).toContain('reconciliation failed: read failed')
    expect(removeMock).not.toHaveBeenCalled()
  })
})
