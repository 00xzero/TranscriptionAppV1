/** @vitest-environment node */
import { gunzipSync } from 'node:zlib'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { DeepgramNoteSchema } from '@/contracts/webhook'
import { receive } from './receiver.ts'

const userId = '11111111-1111-4111-8111-111111111111'
const transcriptId = '22222222-2222-4222-8222-222222222222'
const jobId = '33333333-3333-4333-8333-333333333333'
const SECRET = 'ab'.repeat(20)
const settings = { supabaseUrl: 'http://supabase.test', serviceKey: 'service', appUrl: 'https://app.test/', secret: SECRET }
const BASE = 'http://edge/deepgram-results'
const AT = `${BASE}/${userId}/${transcriptId}/${jobId}`
const KEY = `/storage/v1/object/transcription-results/${userId}/${transcriptId}/${jobId}.json.gz`
const basic = (secret = SECRET) => `Basic ${btoa(`deepgram:${secret}`)}`

/** What Storage holds, and every note the app was sent. The body of an upload counts only once it ended well. */
let files: Map<string, string>
let notes: { url: string; headers: Headers; body: string }[]
let appAnswers: (number | 'nothing' | 'a page')[]
let storageAnswer: ((path: string) => Response | null) | null

beforeEach(() => {
  files = new Map()
  notes = []
  appAnswers = []
  storageAnswer = null
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit = {}) => {
    const url = new URL(input)
    if (url.host === 'app.test') {
      const status = appAnswers.shift() ?? 200
      if (status === 'nothing') throw new Error('connection refused')
      if (init.method === 'POST') notes.push({ url: input, headers: new Headers(init.headers), body: String(init.body) })
      if (status === 'a page') return new Response('<html>Welcome</html>')
      return Response.json(status === 200 ? { received: true } : { error: 'no' }, { status })
    }
    const early = storageAnswer?.(url.pathname)
    if (early) return early
    if (init.method !== 'POST') return new Response('{}')
    const sent = Buffer.from(await new Response(init.body).arrayBuffer())
    if (files.has(url.pathname)) return Response.json({ statusCode: '409', error: 'Duplicate' }, { status: 400 })
    files.set(url.pathname, gunzipSync(sent).toString())
    return new Response('{}')
  }))
})

const result = ({ words = 1, extra = {}, requestId = 'req-1' }: { words?: number; extra?: object; requestId?: string } = {}) => JSON.stringify({
  metadata: { transaction_key: 'deprecated', request_id: requestId, duration: 9.5, extra: { user_id: userId, transcript_id: transcriptId, job_id: jobId, ...extra } },
  results: { channels: [{ alternatives: [{ transcript: 'héllo "}, {', words: Array.from({ length: words }, (_, i) => ({ word: `wörd${i}`, start: i, end: i + 0.5 })) }] }] },
})
/** Well past what is looked at before the upload starts. */
const LONG = result({ words: 20_000 })

/** A body that comes in pieces, as from the network. */
function inPieces(text: string, size = 50_000, { breaks = false } = {}): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text)
  let at = 0
  return new ReadableStream({
    pull(controller) {
      if (at < bytes.length) controller.enqueue(bytes.slice(at, at += size))
      else if (breaks) controller.error(new Error('connection reset'))
      else controller.close()
    },
  })
}
const post = (url: string, body: BodyInit, headers: Record<string, string>) =>
  receive(new Request(url, { method: 'POST', body, headers, duplex: 'half' } as RequestInit), settings)
const deepgram = (body: BodyInit, headers: Record<string, string> = {}, url = AT) => post(url, body, { authorization: basic(), ...headers })
const sentNotes = () => notes.map(({ body }) => JSON.parse(body))
const stored = { userId, transcriptId, jobId, outcome: 'stored' }

describe('a Deepgram result', () => {
  test.each([['short', result()], ['long', LONG]])('a %s one is stored exactly as sent, and then the app is told', async (_size, body) => {
    const response = await deepgram(inPieces(body), { 'content-length': String(new TextEncoder().encode(body).length) })

    expect(response.status).toBe(200)
    expect(files.get(KEY)).toBe(body)
    expect(sentNotes()).toEqual([stored])
    expect(notes[0].url).toBe('https://app.test/api/webhooks/deepgram')
    expect(notes[0].headers.get('authorization')).toBe(basic())
    expect(DeepgramNoteSchema.parse(sentNotes()[0])).toEqual(stored)
  })

  test.each([
    ['channels that begin with something else', LONG.replace('{"alternatives"', '{"detected_language":"en","alternatives"')],
    ['white space between everything', JSON.stringify(JSON.parse(LONG), null, 2)],
    ['one byte at a time around the characters that take two', LONG],
  ])('is recognised with %s', async (what, body) => {
    await deepgram(inPieces(body, what.startsWith('one byte') ? 333 : 50_000))
    expect(files.get(KEY)).toBe(body)
  })

  test.each([
    ['shorter than it said', LONG.slice(0, -1000), { 'content-length': String(new TextEncoder().encode(LONG).length) }, false],
    ['ending in the middle, with no length given', LONG.slice(0, -1000), {}, false],
    ['ending just after a word, so on a bracket', LONG.slice(0, LONG.lastIndexOf('{"word"') - 1), {}, false],
    ['ending on a bracket somebody said', `${LONG.slice(0, LONG.lastIndexOf('wörd'))}}]}]}]}}`, {}, false],
    ['whose connection broke', LONG, {}, true],
    ['short, and shorter than it said', result(), { 'content-length': '99999' }, false],
  ])('one %s leaves no file and no note, and is asked for again', async (_what, body, headers, breaks) => {
    expect((await deepgram(inPieces(body, 50_000, { breaks }), headers as Record<string, string>)).status).toBe(503)
    expect(files.size).toBe(0)
    expect(notes).toEqual([])

    expect((await deepgram(inPieces(LONG))).status).toBe(200)
    expect(files.get(KEY)).toBe(LONG)
  })

  test.each([
    ['an empty alternative', (body: string) => body.replace(/"alternatives":.*/s, '"alternatives":[{}]}]}}')],
    ['a list for an alternative', (body: string) => body.replace(/"alternatives":.*/s, '"alternatives":[[]]}]}}')],
    ['no transcript, only words', (body: string) => body.replace(/"transcript":".*?","words"/s, '"words"')],
  ])('one with %s is not a result, and leaves room for the good one', async (_what, spoil) => {
    for (const good of [result(), LONG]) {
      files.clear()
      notes = []
      expect((await deepgram(inPieces(spoil(good)))).status).toBe(503)
      expect(files.size).toBe(0)
      expect(sentNotes()).toEqual([{ ...stored, outcome: 'unreadable' }])

      expect((await deepgram(inPieces(good))).status).toBe(200)
      expect(files.get(KEY)).toBe(good)
    }
  })

  test('one in which nobody spoke is stored like any other', async () => {
    const silence = result().replace(/"alternatives":.*/s, '"alternatives":[{"transcript":"","confidence":0,"words":[]}]}]}}')
    expect((await deepgram(silence)).status).toBe(200)
    expect(files.get(KEY)).toBe(silence)
  })

  test('the first one stored is kept, and a repeat is read to its end and told again', async () => {
    await deepgram(inPieces(LONG))
    const other = result({ words: 30_000, requestId: 'req-2' })
    const body = inPieces(other)

    expect((await deepgram(body)).status).toBe(200)

    expect(files.get(KEY)).toBe(LONG)
    expect(sentNotes()).toEqual([stored, stored])
  })

  test.each([
    ['is refused as a repeat', '409', 200, [stored]],
    ['is refused as too large', '413', 200, [{ ...stored, outcome: 'too_large', requestId: 'req-1' }]],
    ['fails', '500', 503, []],
  ])('Storage answering before it has read the body: the rest is still read, and it %s', async (_what, statusCode, status, expected) => {
    storageAnswer = (path) => path === KEY ? Response.json({ statusCode }, { status: 400 }) : null
    let left = 200
    const [first, ...rest] = LONG.match(/[\s\S]{1,70000}/g)!
    const body = new ReadableStream({
      pull(controller) {
        if (left === 200) controller.enqueue(new TextEncoder().encode(first))
        else if (left > 0) controller.enqueue(new TextEncoder().encode(' '.repeat(70_000)))
        else {
          controller.enqueue(new TextEncoder().encode(rest.join('')))
          controller.close()
        }
        left--
      },
    })

    expect((await deepgram(body)).status).toBe(status)

    expect(left).toBe(-1)
    expect(sentNotes()).toEqual(expected)
    sentNotes().forEach((note) => DeepgramNoteSchema.parse(note))
  })

  test('an answer of Storage that breaks off is a failure like any other', async () => {
    storageAnswer = () => new Response(new ReadableStream({ start: (c) => c.error(new Error('reset')) }), { status: 200 })
    expect((await deepgram(inPieces(LONG))).status).toBe(503)
    expect(notes).toEqual([])
  })

  test('a failure is passed on and never stored, so it can\'t take a result\'s place', async () => {
    const said = { err_code: 'Bad Request', err_msg: 'Bad Request: corrupt or unsupported data', request_id: 'req-1' }

    expect((await deepgram(JSON.stringify(said))).status).toBe(200)

    expect(files.size).toBe(0)
    expect(DeepgramNoteSchema.parse(sentNotes()[0])).toEqual({ ...stored, outcome: 'failed', requestId: 'req-1', code: said.err_code, reason: said.err_msg })
  })

  test.each([
    ['of another job', result({ extra: { job_id: transcriptId } })],
    ['long, of another job', result({ words: 20_000, extra: { job_id: transcriptId } })],
    ['of another person', result({ extra: { user_id: transcriptId } })],
    ['with no transcript in it', JSON.stringify({ ...JSON.parse(result()), results: {} })],
    ['long, with no transcript in it', JSON.stringify({ ...JSON.parse(result()), results: { summary: 'x'.repeat(100_000) } })],
    ['that is no JSON', 'Service unavailable'],
    ['that is empty', ''],
  ])('a body %s is never stored: the app is told and it is asked for again', async (_what, body) => {
    expect((await deepgram(body)).status).toBe(503)
    expect(files.size).toBe(0)
    expect(DeepgramNoteSchema.parse(sentNotes()[0]).outcome).toBe('unreadable')
  })
})

describe('telling the app', () => {
  test('is tried again when it fails for a moment', async () => {
    appAnswers = [500, 'nothing', 200]
    expect((await deepgram(result())).status).toBe(200)
    expect(sentNotes()).toEqual([stored, stored])
  })

  test('when it can\'t be told, Deepgram is asked again, and the repeat tells it', async () => {
    appAnswers = [500, 500, 500]
    expect((await deepgram(result())).status).toBe(503)
    expect(files.has(KEY)).toBe(true)

    notes = []
    expect((await deepgram(result())).status).toBe(200)
    expect(sentNotes()).toEqual([stored])
  })

  test('a page that answers 200, as a tunnel\'s does, is not the app', async () => {
    appAnswers = ['a page', 'a page', 'a page']
    expect((await deepgram(result())).status).toBe(503)
  })

  test('an app that refuses the note is not success', async () => {
    appAnswers = [401]
    expect((await deepgram(result())).status).toBe(503)
  })
})

describe('who may call', () => {
  test.each([
    ['no credentials', { authorization: '' }],
    ['a wrong secret', { authorization: basic('cd'.repeat(20)) }],
    ['the secret unencoded', { authorization: `Basic deepgram:${SECRET}` }],
  ])('%s: refused, and nothing is stored or passed on', async (_what, headers) => {
    expect((await deepgram(result(), headers)).status).toBe(401)
    expect((await receive(new Request(BASE, { headers }), settings)).status).toBe(401)
    expect(fetch).not.toHaveBeenCalled()
  })

  test.each([
    ['an id that is none', `${BASE}/${userId}/${transcriptId}/..%2f..%2fother`, 400],
    ['too few ids', `${BASE}/${userId}/${transcriptId}`, 404],
    ['no ids', BASE, 404],
  ])('%s: nothing is stored', async (_what, url, status) => {
    expect((await deepgram(result(), {}, url)).status).toBe(status)
    expect(fetch).not.toHaveBeenCalled()
  })

  test.each([
    ['a wrong secret', AT, { authorization: basic('cd'.repeat(20)) }, settings, 401],
    ['an id that is none', `${BASE}/${userId}/${transcriptId}/other`, { authorization: basic() }, settings, 400],
    ['no ids', BASE, {}, settings, 404],
    ['a missing setting', AT, { authorization: basic() }, { ...settings, appUrl: undefined }, 500],
  ])('%s: the body is read to its end all the same, or the connection may break', async (_what, url, headers, given, status) => {
    let left = 40
    const body = new ReadableStream({ pull: (c) => { if (left-- > 0) c.enqueue(new Uint8Array(50_000)); else c.close() } })
    const request = new Request(url, { method: 'POST', body, headers, duplex: 'half' } as RequestInit)
    expect((await receive(request, given)).status).toBe(status)
    expect(left).toBe(-1)
  })

  test('a refused one whose connection breaks is still refused', async () => {
    expect((await deepgram(inPieces(LONG, 50_000, { breaks: true }), { authorization: '' })).status).toBe(401)
  })

  test('without one of its settings it takes nothing', async () => {
    for (const name of Object.keys(settings)) {
      const request = new Request(AT, { method: 'POST', body: result(), headers: { authorization: basic() } })
      expect((await receive(request, { ...settings, [name]: undefined })).status).toBe(500)
    }
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('whether a result could be taken now', () => {
  const ask = () => receive(new Request(BASE, { headers: { authorization: basic() } }), settings)

  test('yes, when Storage and the app both answer', async () => {
    expect((await ask()).status).toBe(200)
    expect(vi.mocked(fetch).mock.calls.map(([url]) => url).sort()).toEqual([
      'http://supabase.test/storage/v1/bucket/transcription-results', 'https://app.test/api/webhooks/deepgram',
    ])
  })

  test.each([
    ['Storage does not', () => { storageAnswer = () => new Response(null, { status: 500 }) }, 'Storage answered 500'],
    ['the app refuses our secret', () => { appAnswers = [401] }, 'The app answered 401'],
    ['the app is not there', () => { appAnswers = ['nothing'] }, 'The app answered nothing'],
    ['a page answers in the app\'s place', () => { appAnswers = ['a page'] }, 'The app answered 200'],
  ])('no, when %s', async (_what, breakIt, why) => {
    breakIt()
    const response = await ask()
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: why })
  })
})
