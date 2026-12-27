/** @vitest-environment node */
import { beforeEach, describe, expect, test, vi } from 'vitest'

import { DEFAULT_TRANSCRIPTION_OPTIONS, type TranscriptionOptions } from '@/contracts/transcription-options'
import { EngineJobMissingError } from '@/infra/engine-errors'
import { deleteSpeechmaticsJob, fetchSpeechmaticsJob, startSpeechmaticsTranscription } from '@/infra/speechmatics'
import { getFetchingEngine } from '@/lib/transcription/engines.server'

const transcriptId = '11111111-1111-4111-8111-111111111111'
const jobId = '33333333-3333-4333-8333-333333333333'
const enhanced: TranscriptionOptions = { ...DEFAULT_TRANSCRIPTION_OPTIONS, engine: 'speechmatics' }
const melia: Partial<TranscriptionOptions> = { model: 'melia-1', language: 'multi' }
const SECRET = 'callback-secret'
const MEDIA_URL = 'https://storage.test/media.m4a?token=signed'
const JOBS = 'https://eu1.asr.api.speechmatics.com/v2/jobs'
const speechmatics = getFetchingEngine('speechmatics')

/** What it answers about a job: everything we sent with it, our secret and the audio's link included. */
const job = (status: string, errors?: string[]) => ({
  job: {
    id: 'job-1', status, errors: errors?.map((message) => ({ message, timestamp: '2026-12-27T16:00:00Z' })),
    config: { fetch_data: { url: MEDIA_URL }, notification_config: [{ url: 'https://app.test', auth_headers: [`Authorization: Bearer ${SECRET}`] }] },
  },
})

const fetchMock = vi.fn()
const reply = (status: number, body: unknown = {}) => async () => new Response(JSON.stringify(body), { status })
const answer = (status: number, body?: unknown) => fetchMock.mockImplementation(reply(status, body))
const logged: unknown[][] = []

beforeEach(() => {
  fetchMock.mockReset()
  global.fetch = fetchMock as unknown as typeof fetch
  logged.length = 0
  for (const way of ['log', 'warn', 'error'] as const) vi.spyOn(console, way).mockImplementation((...args) => { logged.push(args) })
  vi.stubEnv('SPEECHMATICS_API_KEY', 'test-key')
  vi.stubEnv('SPEECHMATICS_WEBHOOK_SECRET', SECRET)
  vi.stubEnv('DEEPGRAM_CALLBACK_URL', 'https://app.test/api/webhooks/deepgram')
})

const start = (options: Partial<TranscriptionOptions> = {}, keyTerms?: string[]) => startSpeechmaticsTranscription({
  mediaUrl: MEDIA_URL, transcriptId, jobId, keyTerms, options: { ...enhanced, ...options },
})

describe('starting a job', () => {
  beforeEach(() => answer(201, { id: 'job-1' }))

  async function sent(...args: Parameters<typeof start>) {
    await start(...args)
    return JSON.parse((fetchMock.mock.calls[0][1].body as FormData).get('config') as string)
  }

  test('asks the EU servers for Enhanced, and to be called back with nothing but the id', async () => {
    expect(await sent({ language: 'fr' })).toEqual({
      type: 'transcription',
      transcription_config: { language: 'fr', model: 'enhanced', diarization: 'speaker' },
      fetch_data: { url: MEDIA_URL },
      notification_config: [{
        url: `https://app.test/api/webhooks/speechmatics?transcript_id=${transcriptId}&job_id=${jobId}`,
        contents: [],
        auth_headers: [`Authorization: Bearer ${SECRET}`],
      }],
    })
    expect(fetchMock.mock.calls[0]).toEqual([JOBS, expect.objectContaining({ method: 'POST', headers: { Authorization: 'Bearer test-key' } })])
  })

  test('sends the choices made: no fillers, one speaker, key terms', async () => {
    expect((await sent({ detect_speakers: false, keep_filler_words: false }, ['Northwind', 'Contoso Ltd'])).transcription_config).toEqual({
      language: 'en', model: 'enhanced', diarization: 'none',
      additional_vocab: [{ content: 'Northwind' }, { content: 'Contoso Ltd' }],
      transcript_filtering_config: { remove_disfluencies: true },
    })
  })

  // Asked to, it left them in; and Melia never writes them.
  test.each([['Japanese', { language: 'ja' }], ['Melia', melia]] as const)('never asks to leave out fillers with %s', async (_name, options) => {
    expect((await sent({ ...options, keep_filler_words: false })).transcription_config).not.toHaveProperty('transcript_filtering_config')
  })

  test('asks for Melia with mixed languages', async () => {
    expect((await sent(melia)).transcription_config).toMatchObject({ language: 'multi', model: 'melia-1' })
  })

  test('returns the job\'s id', async () => {
    await expect(start()).resolves.toEqual({ requestId: 'job-1', error: null })
  })

  test.each(['SPEECHMATICS_API_KEY', 'SPEECHMATICS_WEBHOOK_SECRET'])('sends nothing without %s', async (name) => {
    vi.stubEnv(name, undefined)
    await expect(start()).resolves.toEqual({ requestId: null, error: `${name} is not configured` })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  test('returns its refusal, or an answer without an id, as an error', async () => {
    answer(400, { code: 400, detail: 'additional_vocab: each word can be at most 32 characters', error: 'Job rejected' })
    await expect(start()).resolves.toEqual({
      requestId: null, error: 'Speechmatics API error: 400 - Job rejected: additional_vocab: each word can be at most 32 characters',
    })
    answer(201, {})
    await expect(start()).resolves.toEqual({ requestId: null, error: 'Speechmatics response missing the job id' })
  })
})

test.each([
  ['running', 'running'], ['done', 'completed'], ['rejected', 'error'], ['deleted', 'missing'], ['expired', 'missing'],
])('a job it calls %s is %s', async (theirs, ours) => {
  answer(200, job(theirs))
  await expect(speechmatics.status('job-1')).resolves.toBe(ours)
})

test('a job it doesn\'t know, or kept its time, is missing; any other answer says nothing about it', async () => {
  for (const status of [404, 410]) {
    answer(status, { code: status, error: 'Job not found' })
    await expect(speechmatics.status('job-1')).resolves.toBe('missing')
  }
  answer(500)
  const error = await speechmatics.status('job-1').then(() => null, (thrown: Error) => thrown)
  expect(error?.message).toBe('Speechmatics API error: 500 - no reason given')
  expect(error).not.toBeInstanceOf(EngineJobMissingError)
})

describe('why a job failed', () => {
  test('is its own words once each, without how its calls to us went', async () => {
    const unsent = `Error in sending notification: unable to send notification: HTTPError: Post "https://app.test/api/webhooks/speechmatics?id=job-1": Response status: 404, retrying`
    answer(200, job('rejected', ['unable to fetch audio', 'unable to fetch audio', 'failed to fetch file', unsent]))
    await expect(speechmatics.fetchFailure('job-1')).resolves.toEqual({
      reason: 'unable to fetch audio; failed to fetch file',
      detail: JSON.stringify({ status: 'rejected', errors: ['unable to fetch audio', 'failed to fetch file'] }),
    })
    expect((await fetchSpeechmaticsJob('job-1')).callbackErrors).toEqual([expect.stringContaining('status: 404')])
  })

  test('is none when it gives none', async () => {
    answer(200, job('rejected'))
    await expect(speechmatics.fetchFailure('job-1')).resolves.toMatchObject({ reason: null })
  })
})

// Both would open what they name to anyone who read a log or a job's saved cause.
test('neither our secret nor the link to the audio ever leaves with an answer, an error or a log line', async () => {
  const leaky = `Rejected: Authorization: Bearer ${SECRET} for ${MEDIA_URL}`
  const seen: unknown[] = []
  const keep = (run: Promise<unknown>) => run.then((value) => seen.push(value), (error: Error) => seen.push(error.message))
  for (const [status, body] of [
    [200, job('rejected', [leaky])], [200, job('done')], [200, { job: { ...job('done').job, status: SECRET } }], [400, { error: leaky, detail: leaky }], [500, job('done')],
  ] as const) {
    answer(status, body)
    for (const run of [
      () => start(), () => fetchSpeechmaticsJob('job-1'), () => deleteSpeechmaticsJob('job-1'),
      () => speechmatics.fetchFailure('job-1'), () => speechmatics.fetchResult('job-1'), () => speechmatics.status('job-1'),
    ]) await keep(run())
  }
  expect(seen).toHaveLength(30)
  const everything = JSON.stringify([seen, logged])
  expect(everything).not.toContain(SECRET)
  expect(everything).not.toContain('token=signed')
})

// A parser's own error quotes what it choked on.
test.each([['cut short', `${SECRET} ${MEDIA_URL}`], ['of another shape', JSON.stringify({ job: { status: SECRET } })]])(
  'an answer about a job that is %s is reported in our own words', async (_case, body) => {
    fetchMock.mockImplementation(async () => new Response(body))
    for (const ask of [() => fetchSpeechmaticsJob('job-1'), () => speechmatics.fetchResult('job-1')]) {
      await expect(ask()).rejects.toThrow(/^Speechmatics' answer about job job-1 could not be read$/)
    }
  }
)

test('a finished transcript is stored as it came', async () => {
  const transcript = { format: '2.9', metadata: {}, results: [] }
  answer(200, transcript)
  await expect(speechmatics.fetchResult('job-1')).resolves.toBe(JSON.stringify(transcript))
  expect(fetchMock.mock.calls[0][0]).toBe(`${JOBS}/job-1/transcript?format=json-v2`)
})

describe('deleting a job', () => {
  test('is done even while it runs, and checked', async () => {
    fetchMock.mockImplementationOnce(reply(200, job('running'))).mockImplementationOnce(reply(404))
    await expect(deleteSpeechmaticsJob('job-1')).resolves.toBeUndefined()
    expect(fetchMock.mock.calls.map(([url, init]) => [init.method, url])).toEqual([['DELETE', `${JOBS}/job-1?force=true`], [undefined, `${JOBS}/job-1`]])
  })

  test.each([404, 410])('one already gone (%i) counts as deleted', async (status) => {
    answer(status)
    await expect(deleteSpeechmaticsJob('job-1')).resolves.toBeUndefined()
  })

  // Seen in a trial: a few of 48 were still there after a 200.
  test.each([
    ['one still there after it said it was deleted', [reply(200, job('done')), reply(200, job('done'))]],
    ['one it won\'t delete', [reply(423, { error: 'Resource Locked' })]],
    ['one it can\'t say is gone', [reply(200, job('done')), reply(500)]],
  ])('%s is an error, so it is tried again', async (_case, answers) => {
    for (const next of answers) fetchMock.mockImplementationOnce(next)
    const error = await deleteSpeechmaticsJob('job-1').then(() => null, (thrown: Error) => thrown)
    expect(error).toBeInstanceOf(Error)
    expect(error).not.toBeInstanceOf(EngineJobMissingError)
  })
})
