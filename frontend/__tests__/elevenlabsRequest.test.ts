/** @vitest-environment node */
import { createHmac } from 'crypto'
import { beforeEach, describe, expect, test, vi } from 'vitest'

import { DEFAULT_TRANSCRIPTION_OPTIONS, type TranscriptionOptions } from '@/contracts/transcription-options'
import { EngineJobMissingError } from '@/infra/engine-errors'
import {
  deleteElevenLabsTranscript,
  fetchElevenLabsTranscript,
  isElevenLabsSignature,
  startElevenLabsTranscription,
} from '@/infra/elevenlabs'
import { getFetchingEngine } from '@/lib/transcription/engines.server'

const transcriptId = '11111111-1111-4111-8111-111111111111'
const jobId = '33333333-3333-4333-8333-333333333333'
const elevenlabs: TranscriptionOptions = { ...DEFAULT_TRANSCRIPTION_OPTIONS, engine: 'elevenlabs' }

const fetchMock = vi.fn()
const answer = (status: number, body: unknown = {}) => fetchMock.mockImplementation(async () => new Response(JSON.stringify(body), { status }))
beforeEach(() => {
  fetchMock.mockReset()
  global.fetch = fetchMock as unknown as typeof fetch
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.stubEnv('ELEVENLABS_API_KEY', 'test-key')
  vi.stubEnv('ELEVENLABS_WEBHOOK_ID', 'hook-1')
  vi.stubEnv('ELEVENLABS_WEBHOOK_SECRET', 'test-secret')
})

const start = (options: Partial<TranscriptionOptions> = {}, keyTerms?: string[]) => startElevenLabsTranscription({
  mediaUrl: 'https://storage.test/media.m4a?token=a', transcriptId, jobId, keyTerms, options: { ...elevenlabs, ...options },
})

describe('startElevenLabsTranscription', () => {
  beforeEach(() => answer(202, { message: 'ok', request_id: 'request-1', transcription_id: 'transcription-1' }))

  /** The form it sent, each name with its values. */
  async function sent(...args: Parameters<typeof start>) {
    await start(...args)
    const form = fetchMock.mock.calls[0][1].body as FormData
    return Object.fromEntries([...new Set(form.keys())].map((name) => [name, form.getAll(name).length > 1 ? form.getAll(name) : form.get(name)]))
  }

  test('asks Scribe v3 for the audio at our URL, naming the job and the one webhook to call', async () => {
    const form = await sent()
    expect(form).toEqual({
      model_id: 'scribe_v3',
      source_url: 'https://storage.test/media.m4a?token=a',
      timestamps_granularity: 'word',
      diarize: 'true',
      tag_audio_events: 'false',
      no_verbatim: 'false',
      language_code: 'en',
      webhook: 'true',
      webhook_id: 'hook-1',
      webhook_metadata: JSON.stringify({ transcript_id: transcriptId, job_id: jobId }),
    })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://api.elevenlabs.io/v1/speech-to-text')
    expect(init.headers).toEqual({ 'xi-api-key': 'test-key' })
  })

  test('sends the choices made: no fillers, one speaker, key terms, and no language when they are mixed', async () => {
    const form = await sent({ language: 'multi', detect_speakers: false, keep_filler_words: false }, ['Northwind', 'Contoso'])
    expect(form).toMatchObject({ diarize: 'false', no_verbatim: 'true', keyterms: ['Northwind', 'Contoso'] })
    expect(form).not.toHaveProperty('language_code')
  })

  test('returns the transcript\'s id to fetch it by, and the other one a failure will name', async () => {
    await expect(start()).resolves.toEqual({ requestId: 'transcription-1', failureId: 'request-1', error: null })
  })

  test.each(['ELEVENLABS_API_KEY', 'ELEVENLABS_WEBHOOK_ID', 'ELEVENLABS_WEBHOOK_SECRET'])('sends nothing without %s', async (name) => {
    vi.stubEnv(name, undefined)
    await expect(start()).resolves.toEqual({ requestId: null, error: `${name} is not configured` })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  test('returns a refusal, or an answer without both ids, as an error', async () => {
    answer(400, { detail: { message: 'Some keyword contains invalid characters' } })
    await expect(start()).resolves.toEqual({ requestId: null, error: expect.stringContaining('ElevenLabs API error: 400') })
    answer(202, { transcription_id: 'transcription-1' })
    await expect(start()).resolves.toEqual({ requestId: null, error: "ElevenLabs response missing the transcript's ids" })
  })
})

test('neither a refusal nor an unreadable answer passes on the signed link or what was said', async () => {
  answer(400, { detail: { message: 'Could not read https://storage.test/media.m4a?token=signed' } })
  const { error } = await start()
  expect(error).toContain('Could not read storage.test/…')
  expect(JSON.stringify([error, vi.mocked(console.error).mock.calls])).not.toContain('signed')

  for (const body of ['Our secret plan', '{"text":["Our secret plan"]}']) {
    fetchMock.mockImplementation(async () => new Response(body))
    await expect(fetchElevenLabsTranscript('transcription-1')).rejects.toThrow(/^ElevenLabs' transcript transcription-1 could not be read$/)
  }
})

describe('a transcript that is not there: running, failed, deleted or never made', () => {
  beforeEach(() => answer(404, { detail: { status: 'transcript_not_found' } }))

  test('is waited for, never taken for failed or missing', async () => {
    await expect(getFetchingEngine('elevenlabs').status('transcription-1')).resolves.toBe('running')
  })

  test('is never taken for deleted', async () => {
    await expect(deleteElevenLabsTranscript('transcription-1')).rejects.toBeInstanceOf(EngineJobMissingError)
  })
})

test('one that is there is completed, and is stored as it came', async () => {
  const transcript = { text: 'Hello.', words: [], language_code: 'eng' }
  answer(200, transcript)
  await expect(getFetchingEngine('elevenlabs').status('transcription-1')).resolves.toBe('completed')
  await expect(getFetchingEngine('elevenlabs').fetchResult('transcription-1')).resolves.toBe(JSON.stringify(transcript))
  expect(fetchMock.mock.calls[0][0]).toBe('https://api.elevenlabs.io/v1/speech-to-text/transcripts/transcription-1')
  await expect(deleteElevenLabsTranscript('transcription-1')).resolves.toBeUndefined()
})

test('a long one is found finished without waiting for its words', async () => {
  const cancel = vi.fn()
  // Its body never ends.
  fetchMock.mockImplementation(async () => new Response(new ReadableStream({ cancel })))
  await expect(getFetchingEngine('elevenlabs').status('transcription-1')).resolves.toBe('completed')
  expect(cancel).toHaveBeenCalled()
})

test.each([401, 500])('an answer of %i says nothing about the transcript, so it is an error', async (status) => {
  answer(status)
  for (const ask of [fetchElevenLabsTranscript, deleteElevenLabsTranscript, getFetchingEngine('elevenlabs').status]) {
    const error = await ask('transcription-1').then(() => null, (thrown: Error) => thrown)
    expect(error?.message).toContain(`ElevenLabs API error: ${status}`)
    expect(error).not.toBeInstanceOf(EngineJobMissingError)
  }
})

describe('isElevenLabsSignature', () => {
  const NOW = 1_800_000_000_000
  const body = '{"type":"webhook_error","error_message":"é"}'
  const sign = (secondsAgo = 0, secret = 'test-secret', signed = body) => {
    const t = NOW / 1000 - secondsAgo
    return `t=${t},v0=${createHmac('sha256', secret).update(`${t}.${signed}`).digest('hex')}`
  }
  const check = (header: string | null) => isElevenLabsSignature(header, body, 'test-secret', NOW)

  test('takes a body ElevenLabs signed, up to half an hour ago', () => {
    expect(check(sign())).toBe(true)
    expect(check(sign(29 * 60))).toBe(true)
  })

  test.each([
    ['no signature', null],
    ['an empty one', ''],
    ['another secret\'s', sign(0, 'other')],
    ['one for another body', sign(0, 'test-secret', '{}')],
    ['an old one, sent again', sign(31 * 60)],
    ['one from the future', sign(-31 * 60)],
    ['one with its time changed', sign(31 * 60).replace(/t=\d+/, `t=${NOW / 1000}`)],
    ['one cut short', sign().slice(0, -2)],
    ['one that is not hex', sign().replace(/v0=../, 'v0=zz')],
  ])('refuses %s', (_label, header) => {
    expect(check(header)).toBe(false)
  })
})
