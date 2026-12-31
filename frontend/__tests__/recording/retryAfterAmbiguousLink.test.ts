import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { Upload } from 'tus-js-client'
import { store } from '@/lib/recording/sessionStore'
import { deleteTranscriptRequest } from '@/lib/transcripts/delete-client'
vi.mock('tus-js-client', () => ({ Upload: vi.fn() }))
/**
 * A stopped recording whose upload landed but whose link to the transcript was
 * lost (and could not be checked) must be savable by Retry upload, not only by
 * reloading the page. Runs the real session and the real capture upload against
 * a small fake of the server: the create route dedupes on upload_intent_id, and
 * storage refuses to replace an object unless asked to (`upsert`), as Supabase does.
 */

type DbError = { code: string; message: string }

const server = {
  transcripts: new Map<string, { id: string; uploadIntentId: string | null; sourceObjectKey: string | null; title: string }>(),
  objects: new Map<string, number>(),
  uploads: [] as Array<{ path: string; upsert: boolean; result: 'stored' | 'already exists' }>,
  // Network faults for the browser's direct PostgREST calls, consumed in order.
  failNextLink: 0,
  failNextRead: 0,
}

const NETWORK_DROP: DbError = { code: '', message: 'TypeError: Failed to fetch' }

function fakeSupabase() {
  return {
    storage: {
      from: () => ({
        upload: async (path: string, file: File, opts: { upsert?: boolean }) => {
          const upsert = opts?.upsert === true
          if (server.objects.has(path) && !upsert) {
            server.uploads.push({ path, upsert, result: 'already exists' })
            return { data: null, error: { message: 'The resource already exists', statusCode: '409' } }
          }
          server.objects.set(path, file.size)
          server.uploads.push({ path, upsert, result: 'stored' })
          return { data: { path }, error: null }
        },
        info: async (path: string) => server.objects.has(path)
          ? { data: { size: server.objects.get(path) }, error: null }
          : { data: null, error: { message: 'Object not found', code: 'NoSuchKey' } },
        remove: async (paths: string[]) => {
          paths.forEach((p) => server.objects.delete(p))
          return { data: [], error: null }
        },
      }),
    },
    // link_transcript_source, as the database runs it.
    rpc: (_name: string, args: { p_transcript_id: string; p_key: string; p_title?: string; p_expected_title?: string }) => ({
      abortSignal: async () => {
        if (server.failNextLink > 0) {
          // The request never reached the database: nothing was written.
          server.failNextLink--
          return { data: null, error: NETWORK_DROP }
        }
        const row = server.transcripts.get(args.p_transcript_id)
        if (!row) return { data: null, error: { code: 'SP001', message: 'transcript not found' } }
        if (row.sourceObjectKey === args.p_key) return { data: null, error: null }
        if (row.sourceObjectKey !== null) return { data: null, error: { code: 'SP002', message: 'other media' } }
        if (!server.objects.has(args.p_key)) return { data: null, error: { code: 'SP001', message: 'media not uploaded' } }
        row.sourceObjectKey = args.p_key
        if (args.p_title !== undefined && row.title === (args.p_expected_title ?? null)) row.title = args.p_title
        return { data: null, error: null }
      },
    }),
    from: () => ({
      select: (columns: string) => ({
        eq: (_col: string, id: string) => ({
          abortSignal: () => ({ maybeSingle: async () => {
            const row = server.transcripts.get(id)
            // First read is the safety preflight; only reconciliation consumes the injected fault.
            if (server.failNextRead > 0 && server.failNextLink === 0) {
              server.failNextRead--
              return { data: null, error: NETWORK_DROP }
            }
            return { data: row ? { id: row.id, user_id: 'user-123', upload_intent_id: row.uploadIntentId,
              source_object_key: row.sourceObjectKey, project_id: null, title: row.title } : null, error: null }
          } }),
          maybeSingle: async () => {
            if (server.failNextRead > 0) {
              server.failNextRead--
              return { data: null, error: NETWORK_DROP }
            }
            const row = server.transcripts.get(id)
            if (!row) return { data: null, error: null }
            return columns === 'id'
              ? { data: { id: row.id }, error: null }
              : { data: { source_object_key: row.sourceObjectKey }, error: null }
          },
        }),
      }),
    }),
  }
}

vi.mock('@/infra/supabase/client', () => ({
  createClientForUser: () => fakeSupabase(),
  createClient: () => fakeSupabase(),
}))

vi.mock('@/infra/workos/access-token', () => ({
  getAccessToken: vi.fn(async () => 'token-for-user-123'),
  notifyAccountChanged: vi.fn(),
}))

vi.mock('@/lib/transcripts/delete-client', () => ({
  deleteTranscriptRequest: vi.fn(async () => undefined),
}))

import {
  __resetForTesting,
  cancelRecordingUpload,
  discardRecovered,
  discard,
  subscribe,
  attachAndStart,
  getSnapshot,
  recordChunk,
  retryFinalizedUpload,
  runRecoveryProbe,
  saveRecovered,
  stopAndFinalize,
} from '@/lib/recording/session'
import { setIdentity } from '@/lib/recording/sessionIdentity'
import {
  FakeMediaRecorder,
  createFakeStream,
  dispatchChunk,
  installMediaRecorderMock,
} from '@/__mocks__/MediaRecorder'
import { __setPersistenceForTesting, InMemorySessionPersistence } from '@/lib/recording/persistence'
import { __setSessionLockForTesting, FakeSessionLock } from '@/lib/recording/lock'
import { DEFAULT_TRANSCRIPTION_OPTIONS } from '@/contracts/transcription-options'

function jsonResponse(status: number, body: unknown) {
  const res = {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    clone: () => res,
  }
  return res
}

// The two API routes the upload calls: create (deduped on upload_intent_id) and start.
async function fakeFetch(url: string, init: RequestInit) {
  if (url === '/api/transcripts') {
    const body = JSON.parse(String(init.body)) as { filename: string; upload_intent_id?: string; title?: string }
    const existing = [...server.transcripts.values()].find(
      (t) => body.upload_intent_id && t.uploadIntentId === body.upload_intent_id
    )
    const row = existing ?? {
      id: `transcript-${server.transcripts.size + 1}`,
      uploadIntentId: body.upload_intent_id ?? null,
      sourceObjectKey: null,
      title: body.title ?? '',
    }
    server.transcripts.set(row.id, row)
    return jsonResponse(200, {
      transcript: { id: row.id },
      storagePath: `user-123/${row.id}/${body.filename}`,
      deduped: existing !== undefined,
      sourceObjectKey: row.sourceObjectKey,
      status: 'created',
    })
  }
  if (/^\/api\/transcripts\/[^/]+\/start$/.test(url)) {
    return jsonResponse(200, { message: 'ok', jobId: 'job-1' })
  }
  throw new Error(`unexpected fetch ${url}`)
}

async function recordAndStop(): Promise<void> {
  await attachAndStart({
    stream: createFakeStream(),
    codec: { mime: 'audio/webm', extension: 'webm' },
    title: 'Interview',
    keyTerms: [],
    transcriptionOptions: DEFAULT_TRANSCRIPTION_OPTIONS,
    projectId: null,
    deviceId: null,
    maxBytes: 1024 * 1024,
  })
  recordChunk(new Blob([new Uint8Array(4096)]))
  const startedAt = getSnapshot().startedAt ?? 1_000_000
  vi.spyOn(Date, 'now').mockReturnValue(startedAt + 3_000)
  const stopping = stopAndFinalize()
  const recorder = FakeMediaRecorder.lastInstance as FakeMediaRecorder
  dispatchChunk(recorder, 512)
  dispatchChunk(recorder, 0)
  await stopping
}

function waitForUploading(): Promise<void> {
  if (getSnapshot().uploadPhase === 'uploading') return Promise.resolve()
  return new Promise(resolve => {
    const unsubscribe = subscribe(() => {
      if (getSnapshot().uploadPhase !== 'uploading') return
      unsubscribe()
      resolve()
    })
  })
}

function screen() {
  const s = getSnapshot()
  return s.state === 'error'
    ? { state: s.state, errorMessage: s.errorMessage, canRetryUpload: s.canRetryUpload }
    : { state: s.state }
}

describe('Retry upload after an ambiguous media link failure', () => {
  let persistence: InMemorySessionPersistence

  beforeEach(() => {
    server.transcripts.clear()
    server.objects.clear()
    server.uploads = []
    server.failNextLink = 0
    server.failNextRead = 0
    __resetForTesting()
    installMediaRecorderMock()
    FakeMediaRecorder.autoDispatchStop = true
    setIdentity({ userId: 'user-123', ready: true })
    persistence = new InMemorySessionPersistence()
    __setPersistenceForTesting(persistence)
    ;(global as unknown as { fetch: typeof fakeFetch }).fetch = fakeFetch
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  function installLargeTransfer(complete: boolean, onStart: () => void = () => {}) {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321'
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon'
    vi.mocked(Upload).mockImplementation((function (file: File, options: NonNullable<ConstructorParameters<typeof Upload>[1]>) { return {
      options, url: 'http://localhost:54321/storage/v1/upload/resumable/fixture',
      abort: vi.fn(async () => {}),
      start: () => {
        onStart()
        options.onUploadUrlAvailable?.()
        if (complete) {
          server.objects.set(options.metadata!.objectName, file.size)
          options.onAfterResponse?.({ getMethod: () => 'PATCH' } as never,
            { getStatus: () => 204, getHeader: () => String(file.size) } as never)
          options.onSuccess?.({} as never)
        }
      },
    } }) as never)
  }
  async function beginLargeLive() {
    await attachAndStart({ stream: createFakeStream(), codec: { mime: 'audio/webm', extension: 'webm' },
      title: 'Large capture', keyTerms: [], transcriptionOptions: DEFAULT_TRANSCRIPTION_OPTIONS,
      projectId: null, deviceId: null, maxBytes: 16 * 1024 * 1024 })
    recordChunk(new Blob([new Uint8Array(7 * 1024 * 1024)]))
    const startedAt = getSnapshot().startedAt!
    vi.spyOn(Date, 'now').mockReturnValue(startedAt + 3000)
    const stopped = stopAndFinalize()
    dispatchChunk(FakeMediaRecorder.lastInstance as FakeMediaRecorder, 512)
    dispatchChunk(FakeMediaRecorder.lastInstance as FakeMediaRecorder, 0)
    await waitForUploading()
    expect(getSnapshot().uploadPhase).toBe('uploading')
    return { stopped }
  }
  async function recoverLargeWithoutCanonical() {
    installLargeTransfer(false)
    const { stopped } = await beginLargeLive()
    cancelRecordingUpload(); await stopped
    const [saved] = await persistence.listSessions()
    __resetForTesting()
    setIdentity({ userId: 'user-123', ready: true })
    __setPersistenceForTesting(persistence)
    __setSessionLockForTesting(new FakeSessionLock())
    server.transcripts.clear()
    expect(await runRecoveryProbe()).toBe(true)
    return saved.sessionId
  }
  test('live Cancel then immediate Retry retains canonical row, persisted intent and claim without delete', async () => {
    vi.mocked(deleteTranscriptRequest).mockClear()
    installLargeTransfer(false)
    const { stopped } = await beginLargeLive()
    const claim = store.runtime.sessionClaim
    const context = store.runtime.uploadSubmission!
    const canonical = context.canonical
    const intent = context.uploadIntentId
    cancelRecordingUpload(); await stopped
    expect(store.runtime.sessionClaim).toBe(claim)
    expect(context.canonical).toBe(canonical)
    expect(context.uploadIntentId).toBe(intent)
    expect(context.transfer).toBeUndefined()
    installLargeTransfer(true, () => {
      expect(store.runtime.sessionClaim).toBe(claim)
      expect(store.runtime.uploadSubmission?.canonical).toBe(canonical)
      expect(store.runtime.uploadSubmission?.uploadIntentId).toBe(intent)
    })
    await retryFinalizedUpload()
    expect(getSnapshot().state).toBe('submitted')
    expect(server.transcripts.size).toBe(1)
    expect(server.transcripts.has(canonical!.id)).toBe(true)
    expect(vi.mocked(deleteTranscriptRequest)).not.toHaveBeenCalled()
  })
  test('live Discard after Cancel deletes its own unlinked row exactly once', async () => {
    vi.mocked(deleteTranscriptRequest).mockClear()
    const deleted = Promise.withResolvers<void>()
    vi.mocked(deleteTranscriptRequest).mockImplementationOnce(async () => { deleted.resolve() })
    installLargeTransfer(false)
    const { stopped } = await beginLargeLive()
    const canonical = store.runtime.uploadSubmission!.canonical!
    cancelRecordingUpload(); await stopped
    expect(vi.mocked(deleteTranscriptRequest)).not.toHaveBeenCalled()
    expect(discard()).toBe(true)
    await deleted.promise
    expect(vi.mocked(deleteTranscriptRequest)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(deleteTranscriptRequest)).toHaveBeenCalledWith(canonical.id, 'user-123')
    discard()
    expect(vi.mocked(deleteTranscriptRequest)).toHaveBeenCalledTimes(1)
  })

  test('live Discard preserves the canonical row after an uncertain link', async () => {
    vi.mocked(deleteTranscriptRequest).mockClear()
    installLargeTransfer(false)
    const { stopped } = await beginLargeLive()
    cancelRecordingUpload(); await stopped
    installLargeTransfer(true)
    server.failNextLink = 1; server.failNextRead = 1
    await retryFinalizedUpload()
    const context = store.runtime.uploadSubmission!
    expect(context.linkingBegan).toBe(true)
    const canonical = context.canonical!
    cancelRecordingUpload()
    expect(discard()).toBe(true)
    expect(context.cleanupStarted).not.toBe(true)
    expect(server.transcripts.has(canonical.id)).toBe(true)
    expect(vi.mocked(deleteTranscriptRequest)).not.toHaveBeenCalled()
  })

  test('recovered Cancel then immediate Save retains canonical row, intent and claim without delete', async () => {
    const id = await recoverLargeWithoutCanonical()
    vi.mocked(deleteTranscriptRequest).mockClear()
    const saving = saveRecovered('Recovered', id)
    await waitForUploading()
    const claim = store.runtime.recoveryClaim
    const context = store.runtime.uploadSubmission!
    const canonical = context.canonical
    const intent = context.uploadIntentId
    cancelRecordingUpload(id)
    expect(await saving).toMatchObject({ ok: false, message: 'Upload canceled.' })
    expect(store.runtime.recoveryClaim).toBe(claim)
    expect(context.canonical).toBe(canonical)
    expect(context.uploadIntentId).toBe(intent)
    expect(context.transfer).toBeUndefined()
    installLargeTransfer(true, () => {
      expect(store.runtime.recoveryClaim).toBe(claim)
      expect(store.runtime.uploadSubmission?.canonical).toBe(canonical)
      expect(store.runtime.uploadSubmission?.uploadIntentId).toBe(intent)
    })
    expect(await saveRecovered('Recovered', id)).toEqual({ ok: true })
    expect(server.transcripts.size).toBe(1)
    expect(server.transcripts.has(canonical!.id)).toBe(true)
    expect(vi.mocked(deleteTranscriptRequest)).not.toHaveBeenCalled()
  })
  test('failed Save, failed first Discard batch, then Save succeeds with the same intent and no remote delete', async () => {
    const id = await recoverLargeWithoutCanonical()
    vi.mocked(deleteTranscriptRequest).mockClear()
    const saving = saveRecovered('Recovered', id)
    await waitForUploading()
    cancelRecordingUpload(id)
    expect(await saving).toMatchObject({ ok: false })
    const context = store.runtime.uploadSubmission!
    const intent = context.uploadIntentId
    const claim = store.runtime.recoveryClaim
    vi.spyOn(persistence, 'deleteSession').mockRejectedValueOnce(new Error('first batch failed'))
    await expect(discardRecovered(id)).rejects.toThrow('first batch failed')
    expect(context.abandoned).toBe(false)
    expect(store.runtime.recoveryClaim).toBe(claim)
    expect(vi.mocked(deleteTranscriptRequest)).not.toHaveBeenCalled()
    installLargeTransfer(true)
    expect(await saveRecovered('Recovered', id)).toEqual({ ok: true })
    expect([...server.transcripts.values()][0].uploadIntentId).toBe(intent)
    expect(vi.mocked(deleteTranscriptRequest)).not.toHaveBeenCalled()
  })

  test('restoring original recovery title after creating with an edit links the restored title', async () => {
    const id = await recoverLargeWithoutCanonical()
    const saving = saveRecovered('Edited X', id, true)
    await waitForUploading()
    cancelRecordingUpload(id)
    expect(await saving).toMatchObject({ ok: false })
    expect([...server.transcripts.values()][0].title).toBe('Edited X')
    installLargeTransfer(true)
    expect(await saveRecovered('Large capture', id, false)).toEqual({ ok: true })
    expect([...server.transcripts.values()][0].title).toBe('Large capture')
  })
  test('untouched recovery title still preserves an external canonical rename', async () => {
    const id = await recoverLargeWithoutCanonical()
    const saving = saveRecovered('Large capture', id, false)
    await waitForUploading()
    cancelRecordingUpload(id)
    expect(await saving).toMatchObject({ ok: false })
    ;[...server.transcripts.values()][0].title = 'External rename'
    installLargeTransfer(true)
    expect(await saveRecovered('Large capture', id, false)).toEqual({ ok: true })
    expect([...server.transcripts.values()][0].title).toBe('External rename')
  })

  test('the network drops after the upload; Retry upload then saves the recording', async () => {
    // First attempt: the file reaches storage, then the link and its check both fail.
    server.failNextLink = 1
    server.failNextRead = 1
    await recordAndStop()

    expect(screen()).toEqual({
      state: 'error',
      errorMessage: expect.stringContaining('The media link could not be confirmed. Retry to check the same transcript.'),
      canRetryUpload: true,
    })
    expect(screen()).toMatchObject({ errorMessage: expect.stringContaining('Delete that transcript in Library') })
    // Kept on purpose: the file in storage and a transcript row with no file linked.
    expect([...server.objects.keys()]).toEqual([expect.stringMatching(/^user-123\/transcript-1\/recording-.+\.webm$/)])
    expect(server.transcripts.get('transcript-1')?.sourceObjectKey).toBeNull()

    // The network is back. The person presses Retry upload, up to three times.
    const afterEachRetry: ReturnType<typeof screen>[] = []
    for (let press = 0; press < 3 && getSnapshot().state === 'error'; press++) {
      await retryFinalizedUpload()
      afterEachRetry.push(screen())
    }

    expect(afterEachRetry).toEqual([{ state: 'submitted' }])
    expect(server.transcripts.size).toBe(1)
    expect(server.transcripts.get('transcript-1')?.sourceObjectKey).toMatch(/^user-123\/transcript-1\//)
  })

  test('a page reload (crash recovery) saves the same recording', async () => {
    server.failNextLink = 1
    server.failNextRead = 1
    await recordAndStop()
    expect(getSnapshot().state).toBe('error')

    // Reload: the in-memory session and its locks are gone; the recording is still in IndexedDB.
    __resetForTesting()
    __setPersistenceForTesting(persistence)
    __setSessionLockForTesting(new FakeSessionLock())
    setIdentity({ userId: 'user-123', ready: true })
    expect(await runRecoveryProbe()).toBe(true)

    await expect(saveRecovered('Interview')).resolves.toMatchObject({ ok: true })
    expect(screen()).toEqual({ state: 'submitted' })
    expect(server.transcripts.get('transcript-1')?.sourceObjectKey).toMatch(/^user-123\/transcript-1\//)
  })

  test('a crash that lost the end of the recording on this device doesn’t cost the full one already stored', async () => {
    server.failNextLink = 1
    server.failNextRead = 1
    await recordAndStop()
    const [[path, size]] = [...server.objects]
    expect(size).toBe(4096 + 512)

    __resetForTesting()
    __setSessionLockForTesting(new FakeSessionLock())
    setIdentity({ userId: 'user-123', ready: true })
    // Only the first piece was written before the crash.
    const [{ sessionId }] = await persistence.listSessions()
    const [first] = await persistence.readChunks(sessionId)
    vi.spyOn(persistence, 'listChunkSeqs').mockResolvedValue([0])
    vi.spyOn(persistence, 'readChunks').mockResolvedValue([first])
    __setPersistenceForTesting(persistence)
    expect(await runRecoveryProbe()).toBe(true)

    await expect(saveRecovered('Interview')).resolves.toMatchObject({ ok: true })
    expect([...server.objects]).toEqual([[path, size]])
    expect(server.transcripts.get('transcript-1')?.sourceObjectKey).toBe(path)
  })
})
