/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { InngestTestEngine } from '@inngest/test'
import { FakeAdmin, type Row } from './helpers/fakeAdmin'

const jobQueuedMock = vi.fn()
const getMediaUrlForEngineMock = vi.fn()
const startAsyncTranscriptionMock = vi.fn()
const receiverReadyMock = vi.fn()
const transitionJobMock = vi.fn()
const mockAdmin: { db: FakeAdmin } = { db: new FakeAdmin() }
const mockFiles = { upload: vi.fn(), download: vi.fn(), remove: vi.fn() }
const mockSoniox = { start: vi.fn(), transcription: vi.fn(), transcript: vi.fn() }
const mockAssembly = { start: vi.fn(), transcript: vi.fn() }

vi.mock('@/lib/inngest/job-checks', () => ({
    jobQueued: (...a: unknown[]) => jobQueuedMock(...a),
}))
vi.mock('@/infra/supabase/admin', () => ({ createAdminClient: () => mockAdmin.db.asClient() }))
vi.mock('@/infra/supabase/storage', async () => ({
    ...(await vi.importActual('@/infra/supabase/storage')),
    getMediaUrlForEngine: (...a: unknown[]) => getMediaUrlForEngineMock(...a),
}))
vi.mock('@/infra/supabase/transcription-results.server', () => ({
    uploadTranscriptionResult: (_db: unknown, key: string, body: string) => mockFiles.upload(key, body),
    downloadTranscriptionResult: (_db: unknown, key: string) => mockFiles.download(key),
    removeTranscriptionResult: (_db: unknown, key: string) => mockFiles.remove(key),
}))
vi.mock('@/infra/deepgram', () => ({
    startAsyncTranscription: (...a: unknown[]) => startAsyncTranscriptionMock(...a),
    getCallbackUrl: () => 'https://project.test/functions/v1/engine-results/deepgram',
    assertReceiverReady: () => receiverReadyMock(),
}))
vi.mock('@/infra/soniox', () => ({
    startSonioxTranscription: (...a: unknown[]) => mockSoniox.start(...a),
    fetchSonioxTranscription: (...a: unknown[]) => mockSoniox.transcription(...a),
    fetchSonioxTranscript: (...a: unknown[]) => mockSoniox.transcript(...a),
}))
vi.mock('@/infra/assemblyai', () => ({
    startAssemblyAITranscription: (...a: unknown[]) => mockAssembly.start(...a),
    fetchAssemblyAITranscript: (...a: unknown[]) => mockAssembly.transcript(...a),
    deleteAssemblyAITranscript: vi.fn(),
}))
vi.mock('@/lib/transcription/transition', () => ({
    transitionJob: (...a: unknown[]) => transitionJobMock(...a),
}))

import { handleTranscriptionRequested } from '@/lib/inngest/functions/handle-transcription-requested'
import { EngineJobMissingError } from '@/infra/engine-errors'
import { DEFAULT_TRANSCRIPTION_OPTIONS } from '@/contracts/transcription-options'

const transcriptId = '11111111-1111-4111-8111-111111111111'
const userId = '22222222-2222-4222-8222-222222222222'
const jobId = '33333333-3333-4333-8333-333333333333'
const preparedKey = `${userId}/${transcriptId}/${jobId}.m4a`

const folder = `${userId}/${transcriptId}`
const resultKey = (job: string) => `${folder}/${job}.json.gz`
const transcript = () => mockAdmin.db.rows('transcripts')[0]
const job = () => mockAdmin.db.rows('jobs')[0]
const sent = vi.fn()

function execute(extra: Record<string, unknown> = {}, steps: { id: string; handler: () => unknown }[] = []) {
    const engine = new InngestTestEngine({ function: handleTranscriptionRequested })
    return engine.execute({
        events: [{ name: 'transcription/requested', data: { transcriptId, jobId, userId, keyTerms: ['Northwind'], ...extra } }],
        steps: [{ id: 'hand-off-reused-result', handler: () => sent() }, ...steps],
    })
}

function setUp() {
    vi.resetAllMocks()
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const db = new FakeAdmin()
    mockAdmin.db = db
    db.tables.transcripts.push({ id: transcriptId, user_id: userId, source_object_key: preparedKey, waveform_status: 'ready' })
    db.tables.jobs.push({ id: jobId, transcript_id: transcriptId, status: 'queued', engine_request_id: null, result_object_key: null })
    jobQueuedMock.mockImplementation(async () => job()?.status === 'queued')
    getMediaUrlForEngineMock.mockResolvedValue({ url: 'https://storage.test/prepared', error: null })
    startAsyncTranscriptionMock.mockResolvedValue({ requestId: 'dg-1' })
    mockFiles.upload.mockImplementation(async (key: string) => { if (!db.files.includes(key)) db.files.push(key) })
    mockFiles.download.mockImplementation(async (key: string) => `body of ${key}`)
    mockFiles.remove.mockImplementation(async (key: string) => { db.files = db.files.filter((file) => file !== key) })
    transitionJobMock.mockImplementation(async ({ to, extraJobFields }) => {
        if (job()?.status !== 'queued') return { outcome: job() ? 'noop' : 'invalid' }
        Object.assign(job(), extraJobFields, { status: to })
        return { outcome: 'applied' }
    })
}

const { fn, opts } = handleTranscriptionRequested as unknown as {
    fn: (ctx: unknown) => Promise<unknown>
    opts: { retries: number }
}
/**
 * Runs the handler as Inngest does, which the test engine doesn't: each
 * step is saved, a saved step isn't run again, and the attempts of a step
 * are counted for that step alone.
 */
async function runToTheEnd({ attempt = 0, ...extra }: { attempt?: number; [data: string]: unknown } = {}): Promise<{ result?: unknown; error?: Error; steps: string[] }> {
    const saved = new Map<string, unknown>()
    const stepSaved = Symbol('step saved')
    const save = async (id: string, work: () => unknown) => {
        if (saved.has(id)) return saved.get(id)
        saved.set(id, await work())
        throw stepSaved
    }
    const step = { run: save, sleep: (id: string) => save(id, () => null), sendEvent: vi.fn() }
    const event = { data: { transcriptId, jobId, userId, keyTerms: ['Northwind'], ...extra } }
    for (;;) {
        try {
            return { result: await fn({ event, step, attempt }), steps: [...saved.keys()] }
        } catch (thrown) {
            if (thrown === stepSaved) { attempt = 0; continue }
            const error = thrown as Error
            if (error.name === 'NonRetriableError' || attempt >= opts.retries) return { error, steps: [...saved.keys()] }
            attempt += 1
        }
    }
}

describe('handleTranscriptionRequested', () => {
    beforeEach(setUp)

    afterEach(() => vi.restoreAllMocks())

    test('keeps both ids of an engine whose failures name another one', async () => {
        startAsyncTranscriptionMock.mockResolvedValue({ requestId: 'dg-1', failureId: 'failure-1', error: null })
        await runToTheEnd()
        expect(job()).toMatchObject({ status: 'processing', engine_request_id: 'dg-1', engine_failure_id: 'failure-1' })
    })

    test("signs the row's current key, which preparation may have replaced", async () => {
        const { result } = await execute()

        expect(getMediaUrlForEngineMock).toHaveBeenCalledWith(expect.anything(), preparedKey)
        expect(startAsyncTranscriptionMock).toHaveBeenCalledWith(expect.objectContaining({
            mediaUrl: 'https://storage.test/prepared',
            transcriptId,
            keyTerms: ['Northwind'],
        }))
        expect(result).toMatchObject({ status: 'processing', requestId: 'dg-1' })
    })

    test.each([
        ["another user's row", { user_id: '44444444-4444-4444-8444-444444444444', source_object_key: preparedKey }],
        ["a key outside the transcript's folder", { user_id: userId, source_object_key: `${userId}/other/${jobId}.m4a` }],
        ['no media', { user_id: userId, source_object_key: null }],
    ])('does not send %s to Deepgram', async (_name, row) => {
        Object.assign(transcript(), row)

        const { error } = await runToTheEnd()

        expect(getMediaUrlForEngineMock).not.toHaveBeenCalled()
        expect(startAsyncTranscriptionMock).not.toHaveBeenCalled()
        expect(error).toBeDefined()
    })

    test('does not call Deepgram for a job that is no longer queued', async () => {
        jobQueuedMock.mockResolvedValue(false)

        const { result } = await execute()

        expect(startAsyncTranscriptionMock).not.toHaveBeenCalled()
        expect(transitionJobMock).not.toHaveBeenCalled()
        expect(result).toEqual({ status: 'skipped', transcriptId, jobId })
    })

    test('hands Deepgram the options the event carries', async () => {
        const options = { engine: 'deepgram', language: 'hi', detect_speakers: false, keep_filler_words: false, mask_profanity: true }

        await execute({ transcriptionOptions: options })

        expect(startAsyncTranscriptionMock).toHaveBeenCalledWith(expect.objectContaining({
            transcription: options,
            callbackUrl: 'https://project.test/functions/v1/engine-results/deepgram',
        }))
    })

    test('sends no key terms to a model that would refuse the job over them', async () => {
        const options = { engine: 'deepgram', model: 'whisper-large', language: 'en', detect_speakers: false, keep_filler_words: false, mask_profanity: false }

        await execute({ transcriptionOptions: options })

        expect(startAsyncTranscriptionMock).toHaveBeenCalledWith(expect.objectContaining({ transcription: options, keyTerms: undefined }))
    })

    test('sends Universal-2 only the key terms it has room for', async () => {
        const options = { engine: 'assemblyai', model: 'universal-2', language: 'en', detect_speakers: true, keep_filler_words: true, mask_profanity: false }
        const keyTerms = Array.from({ length: 100 }, (_, i) => `Name${i} of Place`)
        mockAssembly.start.mockResolvedValue({ requestId: 'aai-1', error: null })

        await execute({ transcriptionOptions: options, keyTerms })

        expect(mockAssembly.start).toHaveBeenCalledWith(expect.objectContaining({ keyTerms: keyTerms.slice(0, 66) }))
    })

    test('an event sent before the engine could be chosen goes to Deepgram', async () => {
        const options = { language: 'fr', detect_speakers: true, keep_filler_words: false, mask_profanity: false }

        await execute({ transcriptionOptions: options })

        expect(startAsyncTranscriptionMock).toHaveBeenCalledWith(
            expect.objectContaining({ transcription: { ...options, engine: 'deepgram' } })
        )
    })

    test('an event sent before options existed gets what every transcript got then', async () => {
        await execute()

        expect(startAsyncTranscriptionMock).toHaveBeenCalledWith(
            expect.objectContaining({ transcription: DEFAULT_TRANSCRIPTION_OPTIONS })
        )
    })
})

describe('how often the engine may be started', () => {
    beforeEach(setUp)
    afterEach(() => vi.restoreAllMocks())

    const signed = { url: 'https://storage.test/prepared', error: null }
    const storageDown = { url: null, error: 'storage down' }
    const answerLost = { requestId: null, error: 'answer lost' }

    test('checks that failed before the engine was asked use up none of its starts', async () => {
        for (let i = 0; i < 3; i++) getMediaUrlForEngineMock.mockResolvedValueOnce(storageDown)

        const { result, steps } = await runToTheEnd()

        expect(result).toMatchObject({ status: 'processing', requestId: 'dg-1' })
        expect(startAsyncTranscriptionMock).toHaveBeenCalledTimes(1)
        // The id a run caught mid-deploy has saved its start under.
        expect(steps[0]).toBe('call-deepgram-async')
    })

    test('Deepgram is not asked, and so not paid, until its result could be received', async () => {
        receiverReadyMock.mockRejectedValueOnce(new Error('not ready')).mockRejectedValueOnce(new Error('not ready'))
        startAsyncTranscriptionMock.mockImplementation(async () => {
            expect(receiverReadyMock).toHaveBeenCalledTimes(3)
            return { requestId: 'dg-1' }
        })
        const { result } = await runToTheEnd()
        expect(result).toMatchObject({ status: 'processing', requestId: 'dg-1' })
        expect(startAsyncTranscriptionMock).toHaveBeenCalledTimes(1)
    })

    test('a receiver that never answers fails the job, and Deepgram is never asked', async () => {
        receiverReadyMock.mockRejectedValue(new Error('not ready'))
        const { error } = await runToTheEnd()
        expect(error?.message).toBe('not ready')
        expect(startAsyncTranscriptionMock).not.toHaveBeenCalled()
    })

    test('an engine that keeps its results does not wait for the receiver', async () => {
        receiverReadyMock.mockRejectedValue(new Error('not ready'))
        mockSoniox.start.mockResolvedValue({ requestId: 'sx-1', error: null })
        const { result } = await runToTheEnd({ transcriptionOptions: { ...DEFAULT_TRANSCRIPTION_OPTIONS, engine: 'soniox' } })
        expect(result).toMatchObject({ status: 'processing', requestId: 'sx-1' })
        expect(receiverReadyMock).not.toHaveBeenCalled()
    })

    test('checks that never pass fail the job with their own reason, and start nothing', async () => {
        getMediaUrlForEngineMock.mockResolvedValue(storageDown)
        const { error } = await runToTheEnd()
        expect(error?.message).toBe('storage down')
        expect(getMediaUrlForEngineMock).toHaveBeenCalledTimes(5)
        expect(startAsyncTranscriptionMock).not.toHaveBeenCalled()
    })

    test.each([
        ['one after another', [signed]],
        ['with failed checks between them', [signed, storageDown, signed, storageDown, storageDown, signed]],
    ])('three starts whose answer was lost are the most there are, %s', async (_case, checks) => {
        checks.forEach((check) => getMediaUrlForEngineMock.mockResolvedValueOnce(check))
        startAsyncTranscriptionMock.mockResolvedValue(answerLost)
        const { error } = await runToTheEnd()
        expect(error?.message).toBe('answer lost')
        expect(startAsyncTranscriptionMock).toHaveBeenCalledTimes(3)
    })

    test('a start that throws counts as one that may have reached the engine', async () => {
        startAsyncTranscriptionMock.mockRejectedValue(new Error('connection cut'))
        const { error } = await runToTheEnd()
        expect(error?.message).toContain('connection cut')
        expect(startAsyncTranscriptionMock).toHaveBeenCalledTimes(3)
    })

    test.each([3, 4])('attempt %i never starts it: the ones before were cut off, perhaps after a start', async (attempt) => {
        const { error } = await runToTheEnd({ attempt })
        expect(error?.name).toBe('NonRetriableError')
        expect(startAsyncTranscriptionMock).not.toHaveBeenCalled()
    })

    test('a run on its third attempt has one start left, also after a failed check', async () => {
        getMediaUrlForEngineMock.mockResolvedValueOnce(storageDown)
        startAsyncTranscriptionMock.mockResolvedValue(answerLost)
        const { error } = await runToTheEnd({ attempt: 2 })
        expect(error?.message).toBe('answer lost')
        expect(startAsyncTranscriptionMock).toHaveBeenCalledTimes(1)
    })

    test('a job that stopped waiting between two checks is not started', async () => {
        getMediaUrlForEngineMock.mockImplementationOnce(async () => { job().status = 'error'; return storageDown })
        const { result } = await runToTheEnd()
        expect(result).toMatchObject({ status: 'skipped' })
        expect(startAsyncTranscriptionMock).not.toHaveBeenCalled()
    })
})

describe('a failed transcript started again', () => {
    beforeEach(setUp)
    afterEach(() => vi.restoreAllMocks())

    const reused = `reused:${jobId}`
    const sonioxOptions = { transcriptionOptions: { engine: 'soniox', language: 'en', detect_speakers: true, keep_filler_words: false, mask_profanity: false } }
    /** Failed attempts, the newest first. */
    function failed(...attempts: (Partial<Row> & { id: string })[]) {
        attempts.forEach((attempt, i) => mockAdmin.db.rows('jobs').push({
            transcript_id: transcriptId, status: 'error', engine_request_id: `request-${attempt.id}`, created_at: `2026-12-2${4 - i}`, ...attempt,
        }))
    }
    const started = () => startAsyncTranscriptionMock.mock.calls.length + mockSoniox.start.mock.calls.length
    const message = (error: unknown) => String((error as Error)?.message ?? error)

    test('runs on the newest result an earlier attempt stored, and never pays again', async () => {
        failed({ id: 'newer' }, { id: 'old' }, { id: 'oldest' })
        mockAdmin.db.files = [resultKey('oldest'), resultKey('old')]

        const { result, ctx } = await execute()

        expect(started()).toBe(0)
        expect(mockFiles.upload).toHaveBeenCalledWith(resultKey(jobId), `body of ${resultKey('old')}`)
        expect(job()).toEqual(expect.objectContaining({ status: 'processing', engine_request_id: reused, result_object_key: resultKey(jobId) }))
        expect(ctx.step.sendEvent).toHaveBeenCalledWith('hand-off-reused-result', {
            name: 'transcription/webhook', id: `transcription-webhook:${jobId}`, data: { transcriptId, jobId, requestId: reused },
        })
        expect(result).toMatchObject({ status: 'processing', requestId: reused })
    })

    test('a hand-off that fails leaves the job running with its result linked, for the timeout job', async () => {
        failed({ id: 'a' })
        mockAdmin.db.files = [resultKey('a')]
        const { result, error } = await new InngestTestEngine({
            function: handleTranscriptionRequested,
            transformCtx: (ctx) => {
                ctx.step.sendEvent = vi.fn(async () => { throw new Error('inngest down') })
                return ctx
            },
        }).execute({ events: [{ name: 'transcription/requested', data: { transcriptId, jobId, userId, keyTerms: [] } }] })
        expect(error).toBeUndefined()
        expect(result).toMatchObject({ status: 'processing', requestId: reused })
        expect(job()).toEqual(expect.objectContaining({ status: 'processing', result_object_key: resultKey(jobId) }))
    })

    test('finds a stored result however many attempts have failed since, but asks the engine about five at most', async () => {
        failed(...['g', 'f', 'e', 'd', 'c', 'b', 'a'].map((id, i) => ({ id, created_at: `2026-12-${20 - i}` })))
        mockAdmin.db.files = [resultKey('a')]
        await execute(sonioxOptions)
        expect(mockFiles.upload).toHaveBeenCalledWith(resultKey(jobId), `body of ${resultKey('a')}`)
        expect(started()).toBe(0)

        Object.assign(job(), { status: 'queued', engine_request_id: null, result_object_key: null })
        mockAdmin.db.files = []
        mockSoniox.transcription.mockResolvedValue({ raw: {}, transcription: { status: 'error' } })
        mockSoniox.start.mockResolvedValue({ requestId: 'sx-2' })
        await execute(sonioxOptions)
        expect(mockSoniox.transcription).toHaveBeenCalledTimes(5)
    })

    test('uses the copy of a job that timed out before it got a request id', async () => {
        failed({ id: 'a', engine_request_id: null })
        mockAdmin.db.files = [resultKey('a')]
        const { result } = await execute()
        expect(result).toMatchObject({ requestId: reused })
        expect(started()).toBe(0)
    })

    test('a run whose answer was lost after the copy finds its own copy', async () => {
        mockAdmin.db.files = [resultKey(jobId)]
        const { result } = await execute()
        expect(result).toMatchObject({ requestId: reused })
        expect(started()).toBe(0)
        expect(mockFiles.upload).not.toHaveBeenCalled()
    })

    test('takes the result Soniox still holds', async () => {
        failed({ id: 'gone' }, { id: 'held' })
        mockSoniox.transcription.mockImplementation(async (id: string) => {
            if (id === 'request-gone') throw new EngineJobMissingError('404')
            return { raw: { id }, transcription: { status: 'completed' } }
        })
        mockSoniox.transcript.mockResolvedValue({ raw: { text: 'Hi' } })

        const { result } = await execute(sonioxOptions)

        expect(result).toMatchObject({ requestId: reused })
        expect(started()).toBe(0)
        expect(mockFiles.upload).toHaveBeenCalledWith(
            resultKey(jobId), JSON.stringify({ transcription: { id: 'request-held' }, transcript: { text: 'Hi' } })
        )
    })

    test.each([
        ['soniox', () => {
            mockSoniox.transcription.mockResolvedValue({ raw: {}, transcription: { status: 'completed' } })
            mockSoniox.transcript.mockResolvedValue({ raw: {} })
        }],
        ['assemblyai', () => {
            mockAssembly.transcript.mockResolvedValue({ raw: {}, transcript: { status: 'completed' } })
        }],
    ])('once its result is reused, no copy of the transcript is left at %s', async (engine, holds) => {
        failed({ id: 'c', engine_request_id: 'reused:c' }, { id: 'b' }, { id: 'a' }, { id: 'never-started', engine_request_id: null })
        mockAdmin.db.rows('jobs').push({ id: 'z', transcript_id: 'another', status: 'error', engine_request_id: 'request-z' })
        holds()

        const { result } = await execute({ transcriptionOptions: { ...sonioxOptions.transcriptionOptions, engine } })

        expect(result).toMatchObject({ requestId: reused })
        expect(mockAdmin.db.rows('engine_copies_to_delete')).toEqual([
            expect.objectContaining({ engine, request_id: 'request-b' }),
            expect.objectContaining({ engine, request_id: 'request-a' }),
        ])
    })

    test.each(['queued', 'error'])('starts afresh when the engine says %s', async (status) => {
        failed({ id: 'a' })
        mockSoniox.transcription.mockResolvedValue({ raw: {}, transcription: { status } })
        mockSoniox.start.mockResolvedValue({ requestId: 'sx-2' })
        const { result } = await execute(sonioxOptions)
        expect(result).toMatchObject({ requestId: 'sx-2' })
    })

    test.each([
        ['Soniox cannot be asked', () => mockSoniox.transcription.mockRejectedValue(new Error('503'))],
        ['Storage cannot be listed', () => { mockAdmin.db.listError = { message: 'storage down' } }],
        ['the stored result cannot be read', () => {
            mockAdmin.db.files = [resultKey('a')]
            mockFiles.download.mockRejectedValue(new Error('storage down'))
        }],
        ['the copy cannot be stored', () => {
            mockAdmin.db.files = [resultKey('a')]
            mockFiles.upload.mockRejectedValue(new Error('storage down'))
        }],
    ])('never pays while it is unknown: %s', async (_case, breakIt) => {
        failed({ id: 'a' })
        breakIt()
        const { error } = await runToTheEnd(sonioxOptions)
        expect(message(error)).toMatch(/503|storage down/)
        expect(started()).toBe(0)
    })

    test('starts afresh after three reuses in a row that failed', async () => {
        failed(...['c', 'b', 'a'].map((id) => ({ id, engine_request_id: `reused:${id}` })), { id: 'first' })
        mockAdmin.db.files = ['c', 'b', 'a', 'first'].map(resultKey)
        const { result } = await execute()
        expect(result).toMatchObject({ requestId: 'dg-1' })
        expect(startAsyncTranscriptionMock).toHaveBeenCalledTimes(1)
    })

    test.each([
        ['deleted', () => { mockAdmin.db.tables.transcripts = []; mockAdmin.db.tables.jobs = [] }, []],
        ['timed out', () => { job().status = 'error' }, [resultKey('a'), resultKey(jobId)]],
    ])('%s while its result was copied: nothing runs, and a deleted one leaves no file', async (_case, happen, files) => {
        failed({ id: 'a' })
        mockAdmin.db.files = [resultKey('a')]
        mockFiles.download.mockImplementation(async () => {
            happen()
            if (files.length === 0) mockAdmin.db.files = []
            return 'body'
        })
        const { result } = await execute()
        expect(result).toEqual({ status: 'skipped', transcriptId, jobId })
        expect(started()).toBe(0)
        expect(mockAdmin.db.files).toEqual(files)
    })

    test('a copy that could not be removed is removed when it is checked again', async () => {
        mockAdmin.db.tables.transcripts = []
        mockAdmin.db.tables.jobs = []
        mockAdmin.db.files = [resultKey(jobId)]
        mockFiles.remove.mockRejectedValueOnce(new Error('storage down'))

        const { result, steps } = await runToTheEnd()

        expect(steps).toContain('wait-to-check-again-1')
        expect(result).toMatchObject({ status: 'skipped' })
        expect(mockAdmin.db.files).toEqual([])
    })

    test('timed out while the engine was asked: it is not started', async () => {
        failed({ id: 'a' })
        mockSoniox.transcription.mockImplementation(async () => {
            job().status = 'error'
            return { raw: {}, transcription: { status: 'error' } }
        })
        const { result } = await execute(sonioxOptions)
        expect(result).toMatchObject({ status: 'skipped' })
        expect(started()).toBe(0)
    })
})

describe('a job that moved on while its engine was started', () => {
    beforeEach(setUp)
    afterEach(() => vi.restoreAllMocks())

    const options = { transcriptionOptions: { engine: 'soniox', language: 'en', detect_speakers: true, keep_filler_words: false, mask_profanity: false } }
    // The start as an earlier run saved it.
    const run = () => execute(options, [{ id: 'call-deepgram-async', handler: () => ({ skipped: false, requestId: 'sx-1' }) }])
    const copies = () => mockAdmin.db.rows('engine_copies_to_delete')

    test.each([
        ['its transcript was deleted', () => { mockAdmin.db.tables.transcripts = []; mockAdmin.db.tables.jobs = [] }],
        ['it failed before the id was saved', () => { job().status = 'error' }],
        ['it runs another request', () => { Object.assign(job(), { status: 'processing', engine_request_id: 'other' }) }],
    ])('%s: the copy at the engine is queued for deletion', async (_case, happen) => {
        happen()
        const { result } = await run()
        expect(result).toEqual({ status: 'skipped', transcriptId, jobId })
        expect(copies()).toEqual([expect.objectContaining({ engine: 'soniox', request_id: 'sx-1' })])
    })

    test('saved already by an earlier run: nothing is queued', async () => {
        Object.assign(job(), { status: 'processing', engine_request_id: 'sx-1' })
        const { result } = await run()
        expect(result).toMatchObject({ status: 'processing', requestId: 'sx-1' })
        expect(copies()).toEqual([])
    })

    test.each(['processing', 'completed', 'error'])('a write whose answer was lost counts, on a job now %s', async (status) => {
        transitionJobMock.mockImplementation(async () => {
            Object.assign(job(), { status, engine_request_id: 'sx-1' })
            return { outcome: 'invalid', error: 'answer lost' }
        })
        const { result } = await run()
        expect(result).toMatchObject({ status: 'processing', requestId: 'sx-1' })
        expect(copies()).toEqual([])
    })

    test('a transition that fails for another reason is retried', async () => {
        transitionJobMock.mockResolvedValue({ outcome: 'invalid', error: 'timed out' })
        const { error } = await run()
        expect(error).toBeTruthy()
        expect(copies()).toEqual([])
    })
})
