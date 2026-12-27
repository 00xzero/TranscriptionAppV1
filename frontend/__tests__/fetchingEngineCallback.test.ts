/** @vitest-environment node */
import { beforeEach, describe, expect, type Mock, test, vi } from 'vitest'

/**
 * The callback handler every fetching engine shares, against an in-memory
 * database: our records are read before anything is fetched, the engine's copy
 * is deleted only once ours is linked and handed off, and running out of
 * retries never deletes it.
 */

import { InngestTestEngine } from '@inngest/test'
import { FakeAdmin, type Row } from './helpers/fakeAdmin'

const mockAdmin: { db: FakeAdmin } = { db: new FakeAdmin() }
const mockUpload = vi.fn()
const mockSoniox = { transcription: vi.fn(), transcript: vi.fn(), forget: vi.fn() }
const mockEleven = { transcript: vi.fn(), forget: vi.fn() }
const mockSpeechmatics = { job: vi.fn(), transcript: vi.fn(), forget: vi.fn() }
const mockAssembly = { transcript: vi.fn(), forget: vi.fn() }

vi.mock('@/infra/supabase/admin', () => ({ createAdminClient: () => mockAdmin.db.asClient() }))
vi.mock('@/infra/supabase/transcription-results.server', () => ({
  uploadTranscriptionResult: (...a: unknown[]) => mockUpload(...a),
  removeTranscriptionResult: vi.fn(async () => undefined),
}))
vi.mock('@/infra/soniox', () => ({
  startSonioxTranscription: vi.fn(),
  fetchSonioxTranscription: (...a: unknown[]) => mockSoniox.transcription(...a),
  fetchSonioxTranscript: (...a: unknown[]) => mockSoniox.transcript(...a),
  deleteSonioxTranscription: (...a: unknown[]) => mockSoniox.forget(...a),
}))
vi.mock('@/infra/assemblyai', () => ({
  startAssemblyAITranscription: vi.fn(),
  fetchAssemblyAITranscript: (...a: unknown[]) => mockAssembly.transcript(...a),
  deleteAssemblyAITranscript: (...a: unknown[]) => mockAssembly.forget(...a),
}))

vi.mock('@/infra/elevenlabs', () => ({
  startElevenLabsTranscription: vi.fn(),
  fetchElevenLabsTranscript: (...a: unknown[]) => mockEleven.transcript(...a),
  hasElevenLabsTranscript: vi.fn(),
  deleteElevenLabsTranscript: (...a: unknown[]) => mockEleven.forget(...a),
}))

vi.mock('@/infra/speechmatics', () => ({
  startSpeechmaticsTranscription: vi.fn(),
  fetchSpeechmaticsJob: (...a: unknown[]) => mockSpeechmatics.job(...a),
  fetchSpeechmaticsTranscript: (...a: unknown[]) => mockSpeechmatics.transcript(...a),
  deleteSpeechmaticsJob: (...a: unknown[]) => mockSpeechmatics.forget(...a),
}))

import { EngineJobMissingError } from '@/infra/engine-errors'
import type { FetchingEngineId } from '@/core/transcription/engines/types'
import { onFetchingEngineCallbackFailure } from '@/lib/inngest/fetching-engine-callback'
import { handleFetchingEngineCallbacks } from '@/lib/inngest/functions'
import { getFetchingEngine } from '@/lib/transcription/engines.server'

/** The handler that is served for this engine. */
const handlerOf = (engine: FetchingEngineId) => handleFetchingEngineCallbacks.find(({ opts }) => opts.id === `handle-${engine}-callback`)!

const userId = '22222222-2222-4222-8222-222222222222'
const transcriptId = '11111111-1111-4111-8111-111111111111'
const jobId = '33333333-3333-4333-8333-333333333333'
const requestId = 'engine-job-1'
const key = `${userId}/${transcriptId}/${jobId}.json.gz`
const callback = { transcriptId, jobId, requestId }
const handOff = { name: 'transcription/webhook', id: `transcription-webhook:${jobId}`, data: { transcriptId, jobId, requestId } }

const sonioxJob = { id: requestId, status: 'completed', model: 'stt-async-v5' }
const sonioxText = { id: requestId, text: 'Hello.', tokens: [] }
const assemblyText = { id: requestId, status: 'completed', text: 'Hello.', words: [] }
const elevenText = { transcription_id: requestId, text: 'Hello.', words: [] }
const speechmaticsText = { metadata: {}, results: [] }
const unreadable = (brand: string) =>
  `${brand} couldn't read the sound in this file. Check that it plays, or convert it to MP3 or M4A and upload it again.`

const ENGINES = {
  soniox: {
    fn: handlerOf('soniox'),
    onFailure: onFetchingEngineCallbackFailure(getFetchingEngine('soniox')),
    forget: mockSoniox.forget,
    fetches: [mockSoniox.transcription, mockSoniox.transcript],
    stored: JSON.stringify({ transcription: sonioxJob, transcript: sonioxText }),
    failed: () => mockSoniox.transcription.mockResolvedValue({
      raw: {},
      transcription: { ...sonioxJob, status: 'error', error_type: 'audio_error', error_message: 'Audio could not be decoded' },
    }),
    message: unreadable('Soniox'),
    detail: JSON.stringify({ error_type: 'audio_error', error_message: 'Audio could not be decoded' }),
  },
  assemblyai: {
    fn: handlerOf('assemblyai'),
    onFailure: onFetchingEngineCallbackFailure(getFetchingEngine('assemblyai')),
    forget: mockAssembly.forget,
    fetches: [mockAssembly.transcript],
    stored: JSON.stringify(assemblyText),
    failed: () => {
      const transcript = { id: requestId, status: 'error', error: 'Transcoding failed. File type may be unsupported.' }
      mockAssembly.transcript.mockResolvedValue({ raw: transcript, transcript })
    },
    message: unreadable('AssemblyAI'),
    detail: JSON.stringify({ status: 'error', error: 'Transcoding failed. File type may be unsupported.' }),
  },
  speechmatics: {
    fn: handlerOf('speechmatics'),
    onFailure: onFetchingEngineCallbackFailure(getFetchingEngine('speechmatics')),
    forget: mockSpeechmatics.forget,
    fetches: [mockSpeechmatics.transcript],
    stored: JSON.stringify(speechmaticsText),
    failed: () => mockSpeechmatics.job.mockResolvedValue({ status: 'rejected', errors: ['Audio could not be decoded'], callbackErrors: [] }),
    message: unreadable('Speechmatics'),
    detail: JSON.stringify({ status: 'rejected', errors: ['Audio could not be decoded'] }),
  },
}

function setup(job: Partial<Row> | null = {}) {
  const db = new FakeAdmin()
  if (job) {
    db.tables.transcripts.push({ id: transcriptId, user_id: userId })
    db.tables.jobs.push({
      id: jobId, transcript_id: transcriptId, status: 'processing', engine_request_id: requestId, result_object_key: null, ...job,
    })
  }
  mockAdmin.db = db
  return db
}
const job = () => mockAdmin.db.rows('jobs')[0]

beforeEach(() => {
  vi.resetAllMocks()
  setup()
  mockUpload.mockResolvedValue(undefined)
  mockSoniox.transcription.mockResolvedValue({ raw: sonioxJob, transcription: sonioxJob })
  mockSoniox.transcript.mockResolvedValue({ raw: sonioxText, transcript: sonioxText })
  mockAssembly.transcript.mockResolvedValue({ raw: assemblyText, transcript: assemblyText })
  mockEleven.transcript.mockResolvedValue({ raw: elevenText, transcript: elevenText })
  mockSpeechmatics.job.mockResolvedValue({ status: 'rejected', errors: [], callbackErrors: [] })
  mockSpeechmatics.transcript.mockResolvedValue(speechmaticsText)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

describe.each(['soniox', 'assemblyai', 'speechmatics'] as const)('%s callback', (name) => {
  const engine = ENGINES[name]
  const send = vi.fn()

  async function run(status: 'completed' | 'error' = 'completed', savedCheck?: string, handedOff = false) {
    const out = await new InngestTestEngine({ function: engine.fn }).execute({
      events: [{ name: `${name}/callback`, data: { ...callback, status } }],
      steps: [
        { id: 'hand-off', handler: () => { if (!handedOff) send() } },
        ...(handedOff ? [{ id: 'store-result', handler: () => ({ state: 'stored' }) }] : []),
        ...(savedCheck ? [{ id: 'check', handler: () => ({ state: savedCheck }) }] : []),
      ],
    })
    return { ...out, sendEvent: out.ctx.step.sendEvent as unknown as Mock }
  }
  const fetched = () => engine.fetches.some((fetch) => fetch.mock.calls.length > 0)

  test('a completed job: stored as the engine sent it, linked, handed off, and only then deleted there', async () => {
    const order: string[] = []
    mockUpload.mockImplementation(async () => { order.push('store') })
    send.mockImplementation(() => { order.push(`hand-off, linked=${job().result_object_key === key}`) })
    engine.forget.mockImplementation(async () => { order.push('forget') })

    const { result, sendEvent } = await run()

    expect(mockUpload).toHaveBeenCalledWith(expect.anything(), key, engine.stored)
    expect(sendEvent).toHaveBeenCalledWith('hand-off', handOff)
    expect(order).toEqual(['store', 'hand-off, linked=true', 'forget'])
    expect(engine.forget).toHaveBeenCalledWith(requestId)
    expect(result).toEqual({ status: 'completed', transcriptId, jobId })
  })

  test('its result makes the copies of earlier failed attempts useless, so they are queued for deletion, also when its own can\'t be deleted', async () => {
    engine.forget.mockRejectedValue(new Error('503'))
    mockAdmin.db.rows('jobs').push({ id: 'given-up', transcript_id: transcriptId, status: 'error', engine_request_id: 'engine-job-0' })
    await run()
    expect(mockAdmin.db.rows('engine_copies_to_delete')).toEqual([expect.objectContaining({ engine: name, request_id: 'engine-job-0' })])
  })

  test('a failed job: its reason goes on the exact attempt, nothing is handed off, and it is deleted there', async () => {
    engine.failed()

    const { result } = await run('error')

    expect(job()).toEqual(expect.objectContaining({ status: 'error', error_message: engine.message, error_detail: engine.detail }))
    expect(send).not.toHaveBeenCalled()
    expect(mockUpload).not.toHaveBeenCalled()
    expect(engine.forget).toHaveBeenCalledWith(requestId)
    expect(result).toEqual({ status: 'error', transcriptId, jobId })
  })

  // Whatever the callback says, a job that is not running is only cleaned up after, or left alone.
  describe.each(['completed', 'error'] as const)('when the callback says %s', (status) => {
    test.each([
      ['a finished job', { status: 'completed' }, status],
      ['an orphaned start', { engine_request_id: 'another-request' }, 'stale'],
      ['an orphaned start whose job failed', { engine_request_id: 'another-request', status: 'error' }, 'stale'],
      ['a start whose answer was lost, on a job that then failed', { engine_request_id: null, status: 'error' }, 'stale'],
      ['a deleted transcript', null, 'forgotten'],
    ])('%s: fetches and writes nothing, and deletes the engine\'s copy', async (_label, state, reported) => {
      const db = setup(state)
      const before = JSON.stringify(db.tables)

      const { result } = await run(status)

      expect(fetched()).toBe(false)
      expect(JSON.stringify(db.tables)).toBe(before)
      expect(send).not.toHaveBeenCalled()
      expect(engine.forget).toHaveBeenCalledWith(requestId)
      expect(result).toEqual({ status: reported, transcriptId, jobId })
    })

    test.each([
      // Only a finished one has a result, for the next start to use.
      ...(status === 'completed' ? [['a failed job', { status: 'error' }] as const] : []),
      ['another transcript\'s job', { transcript_id: 'another' }] as const,
    ])('%s: touches nothing, and keeps the engine\'s copy', async (_label, state) => {
      setup(state)

      const { result } = await run(status)

      expect(fetched()).toBe(false)
      expect(send).not.toHaveBeenCalled()
      expect(engine.forget).not.toHaveBeenCalled()
      expect(result).toEqual({ status: 'stale', transcriptId, jobId })
    })

    test('before the request id is saved it throws, so Inngest retries', async () => {
      setup({ status: 'queued', engine_request_id: null })

      const { error } = await run(status)

      expect(String((error as Error)?.message ?? error)).toContain('has not saved request')
      expect(engine.forget).not.toHaveBeenCalled()
    })
  })

  test('a hand-off that fails keeps the engine\'s copy; the retry fetches nothing and sends the same event', async () => {
    // The test engine swallows an error from a mocked step; Inngest throws it, as here.
    const first = await new InngestTestEngine({
      function: engine.fn,
      transformCtx: (ctx) => {
        ctx.step.sendEvent = vi.fn(async () => { throw new Error('answer lost') })
        return ctx
      },
    }).execute({ events: [{ name: `${name}/callback`, data: { ...callback, status: 'completed' } }] })

    expect(first.error).toEqual(expect.objectContaining({ message: 'answer lost' }))
    expect(engine.forget).not.toHaveBeenCalled()
    expect(job().result_object_key).toBe(key)

    engine.fetches.forEach((fetch) => fetch.mockClear())
    mockUpload.mockClear()
    const second = await run('completed', 'active')

    expect(fetched()).toBe(false)
    expect(mockUpload).not.toHaveBeenCalled()
    expect(second.sendEvent).toHaveBeenCalledWith('hand-off', handOff)
    expect(engine.forget).toHaveBeenCalledWith(requestId)
  })

  test('a store that fails hands off and deletes nothing', async () => {
    mockUpload.mockRejectedValue(new Error('storage down'))

    const { error } = await run()

    expect(error).toBeTruthy()
    expect(send).not.toHaveBeenCalled()
    expect(engine.forget).not.toHaveBeenCalled()
  })

  test('a job that failed after the check: nothing is handed off, and the engine\'s copy is kept', async () => {
    mockUpload.mockImplementation(async () => { job().status = 'error' })

    const { result } = await run()

    expect(send).not.toHaveBeenCalled()
    expect(engine.forget).not.toHaveBeenCalled()
    expect(result).toEqual(expect.objectContaining({ status: 'stale' }))
  })

  test('an error callback for a job whose result is linked fails nothing, and the engine\'s copy can go', async () => {
    setup({ result_object_key: key })
    engine.failed()

    await run('error')

    expect(job().status).toBe('processing')
    expect(engine.forget).toHaveBeenCalledWith(requestId)
  })

  test('a job that failed on both sides is deleted there, as after a write whose answer was lost, and keeps its first cause', async () => {
    engine.failed()
    setup({ status: 'error', error_detail: 'saved before' })

    const { result } = await run('error')

    expect(job().error_detail).toBe('saved before')
    expect(engine.forget).toHaveBeenCalledWith(requestId)
    expect(result).toEqual({ status: 'error', transcriptId, jobId })
  })

  test('a failure that cannot be recorded is retried, deleting nothing', async () => {
    engine.failed()
    mockAdmin.db.failingUpdates.add('jobs')

    const { error } = await run('error')

    expect(error).toBeTruthy()
    expect(engine.forget).not.toHaveBeenCalled()
  })

  test('a delete the engine refuses is retried, without storing or handing off again', async () => {
    engine.forget.mockRejectedValueOnce(new Error('503'))
    expect((await run()).error).toBeTruthy()

    // The retry finds the steps that worked already done.
    const { error } = await run('completed', 'active', true)

    expect(error).toBeUndefined()
    expect(engine.forget).toHaveBeenCalledTimes(2)
    expect(mockUpload).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledTimes(1)
  })

  describe('out of retries', () => {
    const giveUp = (status: 'completed' | 'error' = 'completed') => engine.onFailure({
      event: { data: { event: { data: { ...callback, status } } } },
      error: new Error('engine down'),
    })

    test('with nothing linked it fails the exact job, and never deletes at the engine', async () => {
      await giveUp()

      expect(job()).toEqual(expect.objectContaining({
        status: 'error',
        error_message: 'Something went wrong while transcribing. Please try again.',
        error_detail: 'engine down',
      }))
      expect(mockAdmin.db.rows('failed_events')).toEqual([])
      expect(mockAdmin.db.rows('engine_copies_to_delete')).toEqual([])
      expect(engine.forget).not.toHaveBeenCalled()
    })

    const queued = [expect.objectContaining({ engine: name, request_id: requestId })]
    test.each([
      ['a linked result', { result_object_key: key }, queued],
      ['a finished job', { status: 'completed' }, queued],
      ['a job that has not started', { status: 'queued', engine_request_id: null }, []],
      ['another request\'s job', { engine_request_id: 'another-request' }, queued],
    ])('%s is left alone, the trouble recorded, and a copy nothing needs queued for deletion', async (_label, state, copies) => {
      setup(state)
      const before = { ...job() }

      await giveUp()

      expect(job()).toEqual(before)
      expect(mockAdmin.db.rows('failed_events')).toEqual([expect.objectContaining({
        event_name: `${name}/callback_unfinished`, transcript_id: transcriptId, job_id: jobId, error_message: 'engine down',
      })])
      expect(mockAdmin.db.rows('engine_copies_to_delete')).toEqual(copies)
      expect(engine.forget).not.toHaveBeenCalled()
    })

    // It has no result, so nothing will ever ask for it again.
    test.each([
      ['its failure recorded and only the delete refused', { status: 'error' }],
      ['its failure never recorded', {}],
    ])('a job that failed at the engine, %s, is queued for deletion', async (_label, state) => {
      setup(state)
      await giveUp('error')
      expect(mockAdmin.db.rows('engine_copies_to_delete')).toEqual(queued)
    })

    test('a finished one whose job failed here is kept, for the next start', async () => {
      setup({ status: 'error' })
      await giveUp()
      expect(mockAdmin.db.rows('engine_copies_to_delete')).toEqual([])
    })

    test('a cause is kept and logged without the signed link an engine may repeat', async () => {
      const linkInCause = () => engine.onFailure({
        event: { data: { event: { data: { ...callback, status: 'completed' } } } },
        error: new Error('could not read https://storage.test/media.m4a?token=signed'),
      })
      await linkInCause()
      expect(job().error_detail).toBe('could not read storage.test/…')

      setup({ result_object_key: key })
      await linkInCause()
      expect(mockAdmin.db.rows('failed_events')).toEqual([expect.objectContaining({ error_message: 'could not read storage.test/…' })])
      expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('signed')
    })

    test('a copy that cannot be queued makes it throw, so it is retried', async () => {
      setup({ status: 'completed' })
      mockAdmin.db.failingUpdates.add('engine_copies_to_delete')
      await expect(giveUp()).rejects.toThrow('write failed')
    })

    test('for a deleted transcript the record points at no rows', async () => {
      setup(null)
      await giveUp()
      expect(mockAdmin.db.rows('failed_events')).toEqual([expect.objectContaining({ transcript_id: null, job_id: null })])
    })

    test('records it cannot read make it throw, so it is retried rather than guess', async () => {
      setup({ result_object_key: key })
      mockAdmin.db.failingReads.add('jobs')
      await expect(giveUp()).rejects.toThrow('read failed')
    })
  })
})

/**
 * ElevenLabs differs in two ways: a failure names another id than the one its
 * transcript is fetched and deleted by, and it can't say whether a transcript
 * is gone or still being made.
 */
describe('elevenlabs callback', () => {
  const failureId = 'failure-1'
  const copies = () => mockAdmin.db.rows('engine_copies_to_delete')
  const run = (data: object) => new InngestTestEngine({ function: handlerOf('elevenlabs') }).execute({
    events: [{ name: 'elevenlabs/callback', data: { ...callback, status: 'completed', ...data } }],
    steps: [{ id: 'hand-off', handler: () => undefined }],
  })
  const failure = { requestId: failureId, status: 'error', reason: 'Unsupported audio.' }

  beforeEach(() => { setup({ engine_failure_id: failureId }) })

  test('a completed transcript is stored as it came, linked, and deleted there', async () => {
    const { result } = await run({})
    expect(mockUpload).toHaveBeenCalledWith(expect.anything(), key, JSON.stringify(elevenText))
    expect(job().result_object_key).toBe(key)
    expect(mockEleven.forget).toHaveBeenCalledWith(requestId)
    expect(copies()).toEqual([])
    expect(result).toEqual({ status: 'completed', transcriptId, jobId })
  })

  test('a failure fails the job that has its id, with the reason it brought; there is nothing to delete', async () => {
    const { result } = await run(failure)
    expect(job()).toMatchObject({
      status: 'error', engine_request_id: requestId,
      error_message: unreadable('ElevenLabs'), error_detail: JSON.stringify({ error_message: 'Unsupported audio.' }),
    })
    expect(mockEleven.transcript).not.toHaveBeenCalled()
    expect(mockEleven.forget).not.toHaveBeenCalled()
    expect(copies()).toEqual([])
    expect(result).toEqual({ status: 'error', transcriptId, jobId })
  })

  test('the failure of another start of the same job leaves the running one alone', async () => {
    const before = { ...job() }
    const { result } = await run({ ...failure, requestId: 'failure-of-a-lost-start' })
    expect(job()).toEqual(before)
    expect(mockEleven.forget).not.toHaveBeenCalled()
    expect(copies()).toEqual([])
    expect(result).toEqual({ status: 'stale', transcriptId, jobId })
  })

  test('a transcript deleted here while it was being made is deleted there when it is done', async () => {
    setup(null)
    await run({})
    expect(mockEleven.transcript).not.toHaveBeenCalled()
    expect(mockEleven.forget).toHaveBeenCalledWith(requestId)
  })

  test('told there is nothing to delete, it does not believe it, and the copy is looked for again later', async () => {
    mockEleven.forget.mockRejectedValue(new EngineJobMissingError('404'))
    const { error } = await run({})
    expect(error).toBeUndefined()
    expect(copies()).toEqual([expect.objectContaining({ engine: 'elevenlabs', request_id: requestId })])
  })

  test('any other refusal to delete is tried again', async () => {
    mockEleven.forget.mockRejectedValue(new Error('503'))
    expect((await run({})).error).toBeTruthy()
    expect(copies()).toEqual([])
  })

  // The id a failure names is no id to delete by.
  test.each([
    ['a finished job', { status: 'completed' }],
    ['another request\'s job', { engine_request_id: 'another-request', engine_failure_id: 'another-failure' }],
  ])('out of retries over a failure, for %s, it queues nothing', async (_label, state) => {
    setup({ engine_failure_id: failureId, ...state })
    const giveUp = (data: object) => onFetchingEngineCallbackFailure(getFetchingEngine('elevenlabs'))({
      event: { data: { event: { data: { ...callback, status: 'completed', ...data } as never } } }, error: new Error('down'),
    })
    await giveUp(failure)
    expect(copies()).toEqual([])
    // Over a completed transcript there is a copy, under the right id.
    await giveUp({})
    expect(copies()).toEqual([expect.objectContaining({ engine: 'elevenlabs', request_id: requestId })])
  })

  test('out of retries over a failure, the running job is failed all the same', async () => {
    await onFetchingEngineCallbackFailure(getFetchingEngine('elevenlabs'))({
      event: { data: { event: { data: { ...callback, requestId: failureId, status: 'error' } } } }, error: new Error('down'),
    })
    expect(job()).toMatchObject({ status: 'error', error_detail: 'down' })
  })
})

// Inngest knows a run by these names. Changing one lets a run caught mid-deploy
// repeat what it did, or leaves its event with nobody to handle it.
test('the names of what is deployed stay as they are', async () => {
  const names: unknown[] = []
  for (const fn of handleFetchingEngineCallbacks) {
    const [{ event }] = fn.opts.triggers as [{ event: { name: string } }]
    const steps = new Set<string>()
    for (const status of ['completed', 'error']) {
      setup()
      await new InngestTestEngine({
        function: fn,
        transformCtx: (ctx) => {
          const { run } = ctx.step
          ctx.step.run = ((id: string, ...rest: unknown[]) => {
            steps.add(id)
            return (run as Mock)(id, ...rest)
          }) as never
          return ctx
        },
        steps: [{ id: 'hand-off', handler: () => undefined }],
      }).execute({ events: [{ name: event.name, data: { ...callback, status } }] })
    }
    names.push([fn.opts.id, event.name, [...steps]])
  }
  expect(names).toEqual([
    ['handle-soniox-callback', 'soniox/callback', ['check', 'store-result', 'queue-earlier-copies', 'forget-at-soniox', 'record-failure']],
    ['handle-assemblyai-callback', 'assemblyai/callback', ['check', 'store-result', 'queue-earlier-copies', 'forget-at-assemblyai', 'record-failure']],
    ['handle-elevenlabs-callback', 'elevenlabs/callback', ['check', 'store-result', 'queue-earlier-copies', 'forget-at-elevenlabs', 'record-failure']],
    ['handle-speechmatics-callback', 'speechmatics/callback', ['check', 'store-result', 'queue-earlier-copies', 'forget-at-speechmatics', 'record-failure']],
  ])
})

test('Soniox: a failed job\'s transcript is never asked for, since only completed jobs have one', async () => {
  ENGINES.soniox.failed()
  await new InngestTestEngine({ function: handlerOf('soniox') }).execute({
    events: [{ name: 'soniox/callback', data: { ...callback, status: 'error' } }],
  })
  expect(mockSoniox.transcript).not.toHaveBeenCalled()
})

test('AssemblyAI: a "completed" callback for a transcript that is not completed stores and deletes nothing', async () => {
  const processing = { ...assemblyText, status: 'processing' }
  mockAssembly.transcript.mockResolvedValue({ raw: processing, transcript: processing })
  const { error } = await new InngestTestEngine({ function: handlerOf('assemblyai') }).execute({
    events: [{ name: 'assemblyai/callback', data: { ...callback, status: 'completed' } }],
  })
  expect(error).toBeTruthy()
  expect(mockUpload).not.toHaveBeenCalled()
  expect(mockAssembly.forget).not.toHaveBeenCalled()
})

test('AssemblyAI: a failure without a reason says it could not transcribe the file', async () => {
  const failed = { id: requestId, status: 'error', error: null }
  mockAssembly.transcript.mockResolvedValue({ raw: failed, transcript: failed })
  await new InngestTestEngine({ function: handlerOf('assemblyai') }).execute({
    events: [{ name: 'assemblyai/callback', data: { ...callback, status: 'error' } }],
  })
  expect(job().error_message).toBe("AssemblyAI couldn't transcribe this file. Try again, or upload it again and choose another engine.")
})
