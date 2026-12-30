/** @vitest-environment node */
import { beforeEach, describe, expect, test, vi } from 'vitest'

import { assertReceiverReady, getCallbackUrl, startAsyncTranscription } from '@/infra/deepgram'
import { getEngine } from '@/lib/transcription/engines.server'
import { DEFAULT_TRANSCRIPTION_OPTIONS, type TranscriptionOptions } from '@/contracts/transcription-options'

const fetchMock = vi.fn()

async function sentParams({
  tag,
  transcription = {},
}: { tag?: string; transcription?: Partial<TranscriptionOptions> } = {}) {
  vi.stubEnv('DEEPGRAM_API_KEY', 'test-key')
  vi.stubEnv('DEEPGRAM_TAG', undefined)
  if (tag) vi.stubEnv('DEEPGRAM_TAG', tag)
  try {
    await startAsyncTranscription({
      mediaUrl: 'https://storage.example/audio.webm',
      callbackUrl: 'https://project.example/functions/v1/engine-results/deepgram/user-1/transcript-1/job-1',
      transcriptId: 'transcript-1',
      jobId: 'job-1',
      userId: 'user-1',
      keyTerms: ['Acme', 'Move X'],
      transcription: { ...DEFAULT_TRANSCRIPTION_OPTIONS, ...transcription },
    })
  } finally {
    vi.unstubAllEnvs()
  }
  return new URL(fetchMock.mock.calls[0][0] as string).searchParams
}

describe('Deepgram request options', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ request_id: 'req-1' }) })
    global.fetch = fetchMock
  })

  test('uses the latest diarizer and never the deprecated diarize flag', async () => {
    const params = await sentParams()

    expect(params.get('diarize_model')).toBe('latest')
    expect(params.has('diarize')).toBe(false)
  })

  test('keeps filler words and opts out of model improvement', async () => {
    const params = await sentParams()

    expect(params.get('filler_words')).toBe('true')
    expect(params.get('mip_opt_out')).toBe('true')
  })

  test('names the transcript, the exact job attempt and the owner in extra, for the callback', async () => {
    const params = await sentParams()

    expect(params.getAll('extra')).toEqual(['transcript_id:transcript-1', 'job_id:job-1', 'user_id:user-1'])
  })

  test('keeps the existing formatting, callback, transcript id and key terms', async () => {
    const params = await sentParams()

    expect(params.get('model')).toBe('nova-3')
    expect(params.get('smart_format')).toBe('true')
    expect(params.get('paragraphs')).toBe('true')
    expect(params.get('callback')).toBe('https://project.example/functions/v1/engine-results/deepgram/user-1/transcript-1/job-1')
    expect(params.getAll('extra')).toContain('transcript_id:transcript-1')
    expect(params.getAll('keyterm')).toEqual(['Acme', 'Move X'])
  })

  test('tags the request only when DEEPGRAM_TAG is set', async () => {
    expect((await sentParams()).has('tag')).toBe(false)

    fetchMock.mockClear()
    expect((await sentParams({ tag: 'local' })).get('tag')).toBe('local')
  })

  describe('transcription options', () => {
    test('the defaults ask for English, speakers and filler words, unmasked', async () => {
      const params = await sentParams()

      expect(params.get('language')).toBe('en')
      expect(params.get('diarize_model')).toBe('latest')
      expect(params.get('filler_words')).toBe('true')
      expect(params.has('profanity_filter')).toBe(false)
    })

    test.each(['nova-3-medical', 'nova-3-pharma'] as const)('%s is asked for with everything Nova-3 takes', async (model) => {
      const params = await sentParams({ transcription: { model, mask_profanity: true } })

      expect(params.get('model')).toBe(model)
      expect(params.get('diarize_model')).toBe('latest')
      expect(params.get('filler_words')).toBe('true')
      expect(params.get('profanity_filter')).toBe('true')
    })

    test('Whisper is asked for without what it cannot do', async () => {
      const params = await sentParams({ transcription: { model: 'whisper-large', mask_profanity: true } })

      expect(params.get('model')).toBe('whisper-large')
      expect(params.get('language')).toBe('en')
      for (const option of ['diarize_model', 'filler_words', 'profanity_filter']) expect(params.has(option)).toBe(false)
    })

    test('speakers off leaves out the diarizer', async () => {
      const params = await sentParams({ transcription: { detect_speakers: false } })

      expect(params.has('diarize_model')).toBe(false)
      expect(params.has('diarize')).toBe(false)
    })

    test('filler words off leaves them out', async () => {
      const params = await sentParams({ transcription: { keep_filler_words: false } })

      expect(params.has('filler_words')).toBe(false)
    })

    test('filler words are never asked for outside English', async () => {
      for (const language of ['es', 'multi'] as const) {
        fetchMock.mockClear()
        const params = await sentParams({ transcription: { language, keep_filler_words: true } })

        expect(params.get('language')).toBe(language)
        expect(params.has('filler_words')).toBe(false)
      }
    })

    test('masking profanity asks for the filter, and key terms still go in any language', async () => {
      const params = await sentParams({ transcription: { language: 'multi', mask_profanity: true } })

      expect(params.get('profanity_filter')).toBe('true')
      expect(params.getAll('keyterm')).toEqual(['Acme', 'Move X'])
    })
  })
})

describe('Deepgram callback credentials', () => {
  const SECRET = '0123456789abcdef'.repeat(4)
  const ids = { userId: 'user-1', transcriptId: 'transcript-1', jobId: 'job-1' }
  const PATH = '/functions/v1/engine-results/deepgram/user-1/transcript-1/job-1'
  beforeEach(() => {
    vi.stubEnv('DEEPGRAM_WEBHOOK_SECRET', SECRET)
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.example')
    vi.stubEnv('DEEPGRAM_USE_PROXY', undefined)
    vi.stubEnv('SUPABASE_FUNCTIONS_REGION', undefined)
    vi.stubEnv('DEEPGRAM_CALLBACK_URL', 'https://tunnel.example/api/webhooks/deepgram')
    vi.stubEnv('NEXT_PUBLIC_APP_URL', undefined)
    fetchMock.mockReset()
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ request_id: 'req-1' }) })
    global.fetch = fetchMock
  })

  test('the result goes to the Supabase function, naming its owner, transcript and job, with deepgram:<secret> as Basic Auth', () => {
    expect(getCallbackUrl(ids)).toBe(`https://deepgram:${SECRET}@project.example${PATH}`)
  })

  test('with local Supabase it goes through the tunnel, which only the app has', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54321')
    vi.stubEnv('DEEPGRAM_USE_PROXY', 'true')
    expect(getCallbackUrl(ids)).toBe(`https://deepgram:${SECRET}@tunnel.example${PATH}`)
  })

  test('a region that is set is asked for: Supabase would run it near Deepgram otherwise', () => {
    vi.stubEnv('SUPABASE_FUNCTIONS_REGION', 'eu-west-1')
    expect(getCallbackUrl(ids)).toBe(`https://deepgram:${SECRET}@project.example${PATH}?forceFunctionRegion=eu-west-1`)
  })

  test('refuses plain http except on the machine itself, where the secret never leaves it', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://project.example')
    expect(() => getCallbackUrl(ids)).toThrow('must use https, except on localhost')

    for (const local of ['http://localhost:54321', 'http://127.0.0.1:54321', 'http://[::1]:54321']) {
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', local)
      expect(new URL(getCallbackUrl(ids)).password).toBe(SECRET)
    }
  })

  describe('asking whether a result could be received', () => {
    test('asks the function itself, with the credentials as a header: fetch refuses them in an address', async () => {
      vi.stubEnv('SUPABASE_FUNCTIONS_REGION', 'eu-west-1')
      fetchMock.mockResolvedValue(Response.json({ received: 'ready' }))
      await expect(assertReceiverReady()).resolves.toBeUndefined()
      const [address, { headers }] = fetchMock.mock.calls[0]
      expect(String(address)).toBe('https://project.example/functions/v1/engine-results/deepgram?forceFunctionRegion=eu-west-1')
      expect(headers).toEqual({ Authorization: `Basic ${btoa(`deepgram:${SECRET}`)}` })
    })

    test.each([
      ['it says no', () => fetchMock.mockResolvedValue({ ok: false, status: 503, text: async () => `The app answered 401 ${SECRET}` }), 'answered 503 - The app answered 401 ***'],
      ['a tunnel\'s page answers in its place', () => fetchMock.mockResolvedValue(new Response('<html>')), 'answered 200 - <html>'],
      ['it does not answer', () => fetchMock.mockRejectedValue(new Error('timed out')), 'timed out'],
    ])('throws when %s, saying why without the secret', async (_when, breakIt, why) => {
      breakIt()
      await expect(assertReceiverReady()).rejects.toThrow(`Deepgram's results can't be received now: ${why}`)
    })
  })

  test('refuses to make one without a secret, or with one that is not hex', () => {
    vi.stubEnv('DEEPGRAM_WEBHOOK_SECRET', undefined)
    expect(() => getCallbackUrl(ids)).toThrow('DEEPGRAM_WEBHOOK_SECRET must be configured')
    vi.stubEnv('DEEPGRAM_WEBHOOK_SECRET', 'not%41hex'.padEnd(40, 'x'))
    expect(() => getCallbackUrl(ids)).toThrow('DEEPGRAM_WEBHOOK_SECRET must be hex')
  })

  test('the URL it makes is exactly the callback Deepgram is sent, through the engine registry', async () => {
    vi.stubEnv('DEEPGRAM_API_KEY', 'test-key')

    await getEngine('deepgram').start({
      mediaUrl: 'https://storage.example/audio.webm',
      transcriptId: 'transcript-1',
      jobId: 'job-1',
      userId: 'user-1',
      options: DEFAULT_TRANSCRIPTION_OPTIONS,
    })

    const sent = new URL(fetchMock.mock.calls[0][0] as string).searchParams.get('callback')
    expect(sent).toBe(getCallbackUrl(ids))
    expect(new URL(sent ?? '').password).toBe(SECRET)
  })

  test('a Deepgram error that quotes the callback URL and the signed link to the audio is logged and kept without either', async () => {
    vi.stubEnv('DEEPGRAM_API_KEY', 'test-key')
    const quoted = `Bad callback: ${getCallbackUrl(ids)} for https://storage.example/audio.webm?token=signed`
    fetchMock.mockResolvedValue({ ok: false, status: 400, text: async () => quoted })
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})

    const result = await startAsyncTranscription({
      mediaUrl: 'https://storage.example/audio.webm',
      callbackUrl: getCallbackUrl(ids),
      transcriptId: 'transcript-1',
      jobId: 'job-1',
      userId: 'user-1',
      transcription: DEFAULT_TRANSCRIPTION_OPTIONS,
    })

    expect(result.error).toContain('Bad callback: project.example/… for storage.example/…')
    expect(result.error).not.toContain(SECRET)
    expect(JSON.stringify(logged.mock.calls)).not.toContain(SECRET)
    expect(JSON.stringify([result, logged.mock.calls])).not.toContain('signed')
    logged.mockRestore()
  })
})
