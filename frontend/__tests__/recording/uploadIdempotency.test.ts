type SupabaseMutationResult = {
  data: { id: string } | null
  error: null | { code?: string; message: string }
}

type SupabaseReconcileResult = {
  data: { source_object_key: string } | null
  error: null | { message: string }
}

const uploadMock = jest.fn(async () => ({ error: null }))
const removeMock = jest.fn(async () => ({ error: null }))
const updateSingleMock = jest.fn(async (): Promise<SupabaseMutationResult> => ({
  data: { id: 'p1' },
  error: null,
}))
const updateAbortSignalMock = jest.fn(() => ({ single: updateSingleMock }))
const updateSelectMock = jest.fn(() => ({
  single: updateSingleMock,
  abortSignal: updateAbortSignalMock,
}))
const updateEqMock = jest.fn(() => ({ select: updateSelectMock }))
const updateMock = jest.fn(() => ({ eq: updateEqMock }))
const reconcileMaybeSingleMock = jest.fn(async (): Promise<SupabaseReconcileResult> => ({
  data: { source_object_key: 'u/p1/rec.webm' },
  error: null,
}))
const reconcileEqMock = jest.fn(() => ({ maybeSingle: reconcileMaybeSingleMock }))
const reconcileSelectMock = jest.fn(() => ({ eq: reconcileEqMock }))
// The browser can no longer delete transcript rows; rollback goes through the delete route.
const fromMock = jest.fn(() => ({
  update: updateMock,
  select: reconcileSelectMock,
}))
const deleteRequestMock = jest.fn(async (_id: string, _userId: string): Promise<void> => undefined)

jest.mock('@/lib/transcripts/delete-client', () => ({
  deleteTranscriptRequest: (id: string, userId: string) => deleteRequestMock(id, userId),
}))

jest.mock('@/infra/supabase/client', () => ({
  createClientForUser: () => ({
    storage: { from: () => ({ upload: uploadMock, remove: removeMock }) },
    from: fromMock,
  }),
}))

jest.mock('@/infra/workos/access-token', () => ({
  getAccessToken: jest.fn(async () => 'token-for-u'),
  notifyAccountChanged: jest.fn(),
}))

import { runCaptureUpload } from '@/lib/capture/upload'
import { getAccessToken } from '@/infra/workos/access-token'
import { ACCOUNT_CHANGED_CODE, AccountChangedError } from '@/lib/auth/account-boundary'

interface FakeResponse {
  ok: boolean
  status: number
  json: () => Promise<unknown>
  clone: () => FakeResponse
}

function jsonResponse(status: number, body: unknown): FakeResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    clone: () => jsonResponse(status, body),
  }
}

const fetchMock = jest.fn()

function makeFile(): File {
  return new File([new Uint8Array(16)], 'rec.webm', { type: 'audio/webm' })
}

function startCallHeaders(callIndex: number): Record<string, string> {
  const call = fetchMock.mock.calls[callIndex]
  return Object.fromEntries(new Headers(call[1]?.headers))
}

describe('runCaptureUpload upload idempotency', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(getAccessToken).mockReset().mockResolvedValue('token-for-u')
    uploadMock.mockResolvedValue({ error: null })
    removeMock.mockResolvedValue({ error: null })
    updateSingleMock.mockResolvedValue({ data: { id: 'p1' }, error: null })
    reconcileMaybeSingleMock.mockResolvedValue({
      data: { source_object_key: 'u/p1/rec.webm' },
      error: null,
    })
    deleteRequestMock.mockResolvedValue(undefined)
    ;(global as unknown as { fetch: typeof fetchMock }).fetch = fetchMock
  })

  test('dedup hit with linked media skips upload/link and keys the start request', async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(200, {
          transcript: { id: 'p1' },
          storagePath: 'u/p1/rec.webm',
          deduped: true,
          sourceObjectKey: 'u/p1/rec.webm',
          status: 'created',
        })
      )
      .mockResolvedValueOnce(jsonResponse(200, { message: 'ok', jobId: 'j1' }))

    const result = await runCaptureUpload(makeFile(), 'Title', [], {
      userId: 'u',
      uploadIntentId: 'intent-1',
    })

    expect(result.kind).toBe('success')
    // Media was already linked, so neither storage upload nor the transcript update ran.
    expect(uploadMock).not.toHaveBeenCalled()
    expect(updateMock).not.toHaveBeenCalled()
    // Start is keyed off the intent id for cross-attempt dedup.
    expect(startCallHeaders(1)['x-idempotency-key']).toBe('start:intent-1')
  })

  test('honors cancel during create when the response confirms an existing media link', async () => {
    const controller = new AbortController()
    fetchMock.mockImplementationOnce(async () => {
      controller.abort()
      return jsonResponse(200, {
        transcript: { id: 'p1' },
        storagePath: 'u/p1/rec.webm',
        deduped: true,
        sourceObjectKey: 'u/p1/rec.webm',
      })
    })

    const result = await runCaptureUpload(makeFile(), 'Title', [], {
      userId: 'u',
      uploadIntentId: 'intent-1',
      signal: controller.signal,
    })

    expect(result).toMatchObject({ kind: 'success', outcome: 'saved_needs_retry', transcriptId: 'p1' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(uploadMock).not.toHaveBeenCalled()
    expect(removeMock).not.toHaveBeenCalled()
    expect(deleteRequestMock).not.toHaveBeenCalled()
  })

  test.each(['signal is aborted without reason', 'Fetch is aborted'])('normalizes a real create AbortError: %s', async (message) => {
    fetchMock.mockRejectedValueOnce(new DOMException(message, 'AbortError'))
    const result = await runCaptureUpload(makeFile(), 'Title', [], {
      userId: 'u', uploadIntentId: 'intent-1',
    })
    expect(result).toMatchObject({ kind: 'failure', message: 'Upload canceled.' })
    expect(uploadMock).not.toHaveBeenCalled()
    expect(deleteRequestMock).not.toHaveBeenCalled()
  })

  test('an errored prior start leaves linked media for an explicit Transcribe action', async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(200, {
          transcript: { id: 'p1' },
          storagePath: 'u/p1/rec.webm',
          deduped: true,
          sourceObjectKey: 'u/p1/rec.webm',
          status: 'created',
        })
      )
      .mockResolvedValueOnce(jsonResponse(409, { error: 'failed', status: 'error', jobId: 'j0' }))

    const result = await runCaptureUpload(makeFile(), 'Title', [], {
      userId: 'u',
      uploadIntentId: 'intent-1',
    })

    expect(result).toMatchObject({ kind: 'success', outcome: 'saved_needs_retry' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(startCallHeaders(1)['x-idempotency-key']).toBe('start:intent-1')
    expect(deleteRequestMock).not.toHaveBeenCalled()
  })

  test('plain conflict 409 (no status) is not retried', async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(200, {
          transcript: { id: 'p1' },
          storagePath: 'u/p1/rec.webm',
          deduped: true,
          sourceObjectKey: 'u/p1/rec.webm',
          status: 'created',
        })
      )
      .mockResolvedValueOnce(jsonResponse(409, { error: 'Transcription already in progress' }))

    const result = await runCaptureUpload(makeFile(), 'Title', [], {
      userId: 'u',
      uploadIntentId: 'intent-1',
    })

    expect(result.kind).toBe('success') // already-in-progress is a benign conflict-ish
    // No retry beyond create + the single start attempt.
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  test('the file-upload path (no intent id) sends no idempotency key', async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(200, {
          transcript: { id: 'p1' },
          storagePath: 'u/p1/rec.webm',
          deduped: false,
          sourceObjectKey: null,
          status: 'created',
        })
      )
      .mockResolvedValueOnce(jsonResponse(200, { message: 'ok', jobId: 'j1' }))

    const result = await runCaptureUpload(makeFile(), 'Title', [], { userId: 'u' })

    expect(result.kind).toBe('success')
    // Fresh transcript with no linked media → upload + link ran.
    expect(uploadMock).toHaveBeenCalledTimes(1)
    expect(uploadMock).toHaveBeenCalledWith('u/p1/rec.webm', expect.any(File), expect.objectContaining({ upsert: false }))
    expect(updateMock).toHaveBeenCalledTimes(1)
    expect(startCallHeaders(1)['x-idempotency-key']).toBeUndefined()
  })

  test('sends the project id and preserves a project-missing warning', async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(200, {
          transcript: { id: 'p1' },
          storagePath: 'u/p1/rec.webm',
          deduped: false,
          sourceObjectKey: null,
          status: 'created',
          warning: 'project_missing',
        })
      )
      .mockResolvedValueOnce(jsonResponse(500, { error: 'start failed' }))

    const result = await runCaptureUpload(makeFile(), 'Title', [], {
      userId: 'u',
      projectId: '00000000-0000-0000-0000-000000000003',
    })

    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toMatchObject({
      project_id: '00000000-0000-0000-0000-000000000003',
    })
    expect(result).toMatchObject({
      kind: 'success',
      outcome: 'saved_needs_retry',
      warning: 'project_missing',
    })
  })

  test('cancel after linking a fresh transcript but before start rolls back media and transcript', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, {
        transcript: { id: 'p1' },
        storagePath: 'u/p1/rec.webm',
        deduped: false,
        sourceObjectKey: null,
        status: 'created',
      })
    )
    const controller = new AbortController()

    const result = await runCaptureUpload(makeFile(), 'Title', [], {
      userId: 'u',
      signal: controller.signal,
      onProgress: (progress) => {
        if (progress === 'starting') controller.abort()
      },
    })

    expect(result.kind).toBe('failure')
    expect(result.message).toContain('Upload canceled')
    expect(uploadMock).toHaveBeenCalledTimes(1)
    expect(updateMock).toHaveBeenCalledTimes(1)
    expect(removeMock).toHaveBeenCalledWith(['u/p1/rec.webm'])
    expect(deleteRequestMock).toHaveBeenCalledWith('p1', 'u')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  test('cancellation during the first start preflight rolls back a fresh upload that was never dispatched', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, {
      transcript: { id: 'p1' }, storagePath: 'u/p1/rec.webm', deduped: false, sourceObjectKey: null,
    }))
    let release!: (token: string) => void
    let entered!: () => void
    const inPreflight = new Promise<void>((resolve) => { entered = resolve })
    jest.mocked(getAccessToken).mockResolvedValueOnce('token-for-u').mockImplementationOnce(() => {
      entered()
      return new Promise((resolve) => { release = resolve })
    })
    const controller = new AbortController()
    const pending = runCaptureUpload(makeFile(), 'Title', [], { userId: 'u', signal: controller.signal })
    await inPreflight
    controller.abort()
    release('token-for-u')

    expect(await pending).toMatchObject({ kind: 'failure' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(deleteRequestMock).toHaveBeenCalledWith('p1', 'u')
  })

  test('losing the response after start dispatch preserves the unknown-state outcome without cleanup', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, {
      transcript: { id: 'p1' }, storagePath: 'u/p1/rec.webm', deduped: true, sourceObjectKey: 'u/p1/rec.webm',
    })).mockRejectedValueOnce(new TypeError('Connection lost'))
    const result = await runCaptureUpload(makeFile(), 'Title', [], { userId: 'u', uploadIntentId: 'intent-1' })
    expect(result).toMatchObject({ kind: 'success', outcome: 'saved_status_unknown' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(deleteRequestMock).not.toHaveBeenCalled()
  })

  test('an account switch before start preserves an already-confirmed link', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, {
      transcript: { id: 'p1' }, storagePath: 'u/p1/rec.webm', deduped: true, sourceObjectKey: 'u/p1/rec.webm',
    }))
    jest.mocked(getAccessToken).mockResolvedValueOnce('token-for-u')
      .mockRejectedValueOnce(new AccountChangedError())
    const result = await runCaptureUpload(makeFile(), 'Title', [], { userId: 'u', uploadIntentId: 'intent-1' })
    expect(result).toMatchObject({ kind: 'success', outcome: 'saved_needs_retry', transcriptId: 'p1' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(deleteRequestMock).not.toHaveBeenCalled()
  })

  test('an explicit account-change rejection still preserves the known link', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, {
      transcript: { id: 'p1' }, storagePath: 'u/p1/rec.webm', deduped: true, sourceObjectKey: 'u/p1/rec.webm',
    })).mockResolvedValueOnce(jsonResponse(409, { status: 'error', code: ACCOUNT_CHANGED_CODE }))
    const result = await runCaptureUpload(makeFile(), 'Title', [], { userId: 'u', uploadIntentId: 'intent-1' })
    expect(result).toMatchObject({ kind: 'success', outcome: 'saved_needs_retry', transcriptId: 'p1' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(deleteRequestMock).not.toHaveBeenCalled()
  })

  test('a lost link response preserves an intent-keyed object even if the reconcile read sees no link', async () => {
    updateSingleMock.mockResolvedValueOnce({
      data: null,
      error: { message: 'link failed' },
    })
    reconcileMaybeSingleMock.mockResolvedValueOnce({ data: null, error: null })
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, {
        transcript: { id: 'p1' },
        storagePath: 'u/p1/rec.webm',
        deduped: true,
        sourceObjectKey: null,
        status: 'created',
      })
    )

    const result = await runCaptureUpload(makeFile(), 'Title', [], {
      userId: 'u',
      uploadIntentId: 'intent-1',
    })

    expect(result).toEqual({
      kind: 'failure',
      message: 'Failed to update transcript: link failed',
    })
    expect(uploadMock).toHaveBeenCalledTimes(1)
    // Same intent, same path: the upload may replace what an earlier attempt left.
    expect(uploadMock).toHaveBeenCalledWith('u/p1/rec.webm', expect.any(File), expect.objectContaining({ upsert: true }))
    expect(removeMock).not.toHaveBeenCalled()
    expect(deleteRequestMock).not.toHaveBeenCalled()
  })

  test('removes the caller signal from linking and start after transfer completes', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, {
        transcript: { id: 'p1' }, storagePath: 'u/p1/rec.webm',
      }))
      .mockResolvedValueOnce(jsonResponse(200, { jobId: 'j1' }))
    const controller = new AbortController()
    const phases: string[] = []
    const result = await runCaptureUpload(makeFile(), 'Title', [], {
      userId: 'u', uploadIntentId: 'intent-1', signal: controller.signal,
      onTransferPhase: (phase) => {
        phases.push(phase)
        if (phase === 'linking') controller.abort()
      },
    })

    expect(phases).toEqual(['single_transfer', 'linking', 'starting'])
    expect(result).toMatchObject({ kind: 'success', outcome: 'started' })
    expect(updateAbortSignalMock).not.toHaveBeenCalled()
    expect(fetchMock.mock.calls[1][1].signal).toBeUndefined()
    expect(removeMock).not.toHaveBeenCalled()
  })

  test('continues when an ambiguous link failure reconciles to the uploaded key', async () => {
    updateSingleMock.mockResolvedValueOnce({
      data: null,
      error: { code: 'ETIMEDOUT', message: 'response lost' },
    })
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(200, {
          transcript: { id: 'p1' },
          storagePath: 'u/p1/rec.webm',
          deduped: false,
          sourceObjectKey: null,
          status: 'created',
        })
      )
      .mockResolvedValueOnce(jsonResponse(200, { message: 'ok', jobId: 'j1' }))

    const result = await runCaptureUpload(makeFile(), 'Title', [], { userId: 'u' })

    expect(result).toMatchObject({ kind: 'success', outcome: 'started' })
    expect(reconcileSelectMock).toHaveBeenCalledWith('source_object_key')
    expect(removeMock).not.toHaveBeenCalled()
    expect(deleteRequestMock).not.toHaveBeenCalled()
  })

  test('preserves storage and the transcript when ambiguous link reconciliation fails', async () => {
    updateSingleMock.mockResolvedValueOnce({
      data: null,
      error: { code: 'ETIMEDOUT', message: 'response lost' },
    })
    reconcileMaybeSingleMock.mockResolvedValueOnce({
      data: null,
      error: { message: 'read failed' },
    })
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, {
        transcript: { id: 'p1' },
        storagePath: 'u/p1/rec.webm',
        deduped: false,
        sourceObjectKey: null,
        status: 'created',
      })
    )

    const result = await runCaptureUpload(makeFile(), 'Title', [], { userId: 'u' })

    expect(result).toEqual({
      kind: 'failure',
      message: 'Failed to update transcript: response lost; reconciliation failed: read failed',
    })
    expect(removeMock).not.toHaveBeenCalled()
    expect(deleteRequestMock).not.toHaveBeenCalled()
  })

  test('zero affected rows enters rollback after upload', async () => {
    updateSingleMock.mockResolvedValueOnce({
      data: null,
      error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' },
    })
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, {
        transcript: { id: 'p1' },
        storagePath: 'u/p1/rec.webm',
        deduped: false,
        sourceObjectKey: null,
        status: 'created',
      })
    )

    const result = await runCaptureUpload(makeFile(), 'Title', [], { userId: 'u' })

    expect(result).toEqual({
      kind: 'failure',
      message: 'Failed to update transcript: the transcript is no longer available',
    })
    expect(removeMock).toHaveBeenCalledWith(['u/p1/rec.webm'])
    expect(deleteRequestMock).toHaveBeenCalledWith('p1', 'u')
    expect(reconcileMaybeSingleMock).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  test('reports the project-deleting message and enters rollback on PJ002', async () => {
    updateSingleMock.mockResolvedValueOnce({
      data: null,
      error: { code: 'PJ002', message: 'project is being deleted' },
    })
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, {
        transcript: { id: 'p1' },
        storagePath: 'u/p1/rec.webm',
        deduped: false,
        sourceObjectKey: null,
        status: 'created',
      })
    )

    const result = await runCaptureUpload(makeFile(), 'Title', [], { userId: 'u' })

    expect(result).toEqual({ kind: 'failure', message: 'That project is being deleted.' })
    expect(removeMock).toHaveBeenCalledWith(['u/p1/rec.webm'])
    expect(deleteRequestMock).toHaveBeenCalledWith('p1', 'u')
    expect(reconcileMaybeSingleMock).not.toHaveBeenCalled()
  })

  test('a sweep that removes the upload supersedes a failed browser removal', async () => {
    removeMock.mockResolvedValueOnce({ error: { message: 'remove failed' } } as never)
    updateSingleMock.mockResolvedValueOnce({
      data: null,
      error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' },
    })
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, {
        transcript: { id: 'p1' },
        storagePath: 'u/p1/rec.webm',
        deduped: false,
        sourceObjectKey: null,
        status: 'created',
      })
    )

    const result = await runCaptureUpload(makeFile(), 'Title', [], { userId: 'u' })

    expect(deleteRequestMock).toHaveBeenCalledWith('p1', 'u')
    expect(result).toEqual({
      kind: 'failure',
      message: 'Failed to update transcript: the transcript is no longer available',
    })
  })

  test('reports the transcript record when the delete route fails', async () => {
    deleteRequestMock.mockRejectedValueOnce(new Error('route failed'))
    updateSingleMock.mockResolvedValueOnce({
      data: null,
      error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' },
    })
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, {
        transcript: { id: 'p1' },
        storagePath: 'u/p1/rec.webm',
        deduped: false,
        sourceObjectKey: null,
        status: 'created',
      })
    )

    const result = await runCaptureUpload(makeFile(), 'Title', [], { userId: 'u' })

    expect(result.kind).toBe('failure')
    expect(result.message).toContain('Automatic cleanup failed for transcript record.')
    expect(result.message).not.toContain('uploaded media')
  })

  test('sweeps a leftover upload when the reused transcript is already gone', async () => {
    removeMock.mockResolvedValueOnce({ error: { message: 'remove failed' } } as never)
    updateSingleMock.mockResolvedValueOnce({
      data: null,
      error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' },
    })
    // The existence check finds no row.
    reconcileMaybeSingleMock.mockResolvedValueOnce({ data: null, error: null })
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, {
        transcript: { id: 'p1' },
        storagePath: 'u/p1/rec.webm',
        deduped: true,
        sourceObjectKey: null,
        status: 'created',
      })
    )

    const result = await runCaptureUpload(makeFile(), 'Title', [], {
      userId: 'u',
      uploadIntentId: 'intent-1',
    })

    expect(deleteRequestMock).toHaveBeenCalledWith('p1', 'u')
    expect(result.message).not.toContain('Automatic cleanup failed')
  })

  test('never deletes a live reused transcript, even when the upload removal fails', async () => {
    removeMock.mockResolvedValueOnce({ error: { message: 'remove failed' } } as never)
    updateSingleMock.mockResolvedValueOnce({
      data: null,
      error: { message: 'link failed' },
    })
    // Link reconciliation finds another key; the existence check then finds the row.
    reconcileMaybeSingleMock.mockResolvedValueOnce({ data: null, error: null })
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, {
        transcript: { id: 'p1' },
        storagePath: 'u/p1/rec.webm',
        deduped: true,
        sourceObjectKey: null,
        status: 'created',
      })
    )

    const result = await runCaptureUpload(makeFile(), 'Title', [], {
      userId: 'u',
      uploadIntentId: 'intent-1',
    })

    expect(deleteRequestMock).not.toHaveBeenCalled()
    expect(result).toEqual({
      kind: 'failure',
      message: 'Failed to update transcript: link failed',
    })
  })
})

describe('runCaptureUpload title', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(global as unknown as { fetch: typeof fetchMock }).fetch = fetchMock
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(200, {
          transcript: { id: 'p1' },
          storagePath: 'u/p1/rec.webm',
          deduped: true,
          sourceObjectKey: 'u/p1/rec.webm',
          status: 'created',
        })
      )
      .mockResolvedValueOnce(jsonResponse(200, { message: 'ok', jobId: 'j1' }))
  })

  function createRequestTitle(): string {
    return JSON.parse(fetchMock.mock.calls[0][1].body).title
  }

  test('passes an explicit title through unchanged, even over the limit', async () => {
    const title = 'x'.repeat(130)
    await runCaptureUpload(makeFile(), title, [], { userId: 'u' })
    expect(createRequestTitle()).toBe(title)
  })

  test('fits only the filename fallback under the limit', async () => {
    const longName = new File([new Uint8Array(16)], `${'y'.repeat(200)}.webm`, { type: 'audio/webm' })
    await runCaptureUpload(longName, '', [], { userId: 'u' })
    expect(createRequestTitle()).toHaveLength(120)
    expect(createRequestTitle().endsWith('…')).toBe(true)
  })
})
