/** @vitest-environment node */
import { createHmac } from 'node:crypto'
import { beforeEach, expect, test, vi } from 'vitest'
import { ElevenLabsCallbackSchema } from '@/contracts/elevenlabs'
import { isElevenLabsSignature } from '@/infra/elevenlabs'
import { receive } from './receiver.ts'

const settings = { appUrl: 'https://app.test/', secret: 'eleven-secret' }

/** Every note the app was sent. */
let notes: { url: string; headers: Headers; body: string }[]
let appAnswers: number[]

beforeEach(() => {
  notes = []
  appAnswers = []
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    const status = appAnswers.shift() ?? 200
    notes.push({ url, headers: new Headers(init.headers), body: String(init.body) })
    return Response.json(status === 200 ? { received: true } : { error: 'no' }, { status })
  }))
})

/** A body that comes in pieces, as from the network. */
function inPieces(text: string, size = 50_000): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text)
  let at = 0
  return new ReadableStream({
    pull(controller) {
      if (at < bytes.length) controller.enqueue(bytes.slice(at, at += size))
      else controller.close()
    },
  })
}
const post = (body: BodyInit, headers: Record<string, string>, given: Parameters<typeof receive>[1] = settings) =>
  receive(new Request('http://edge/elevenlabs-results', { method: 'POST', body, headers, duplex: 'half' } as RequestInit), given)
const sentNotes = () => notes.map(({ body }) => JSON.parse(body))

const metadata = { transcript_id: 'transcript-1', job_id: 'job-1' }
const completed = JSON.stringify({
  type: 'speech_to_text_transcription', event_timestamp: 1,
  data: {
    request_id: 'failure-1',
    transcription: { text: 'said "webhook_metadata": {} [', words: Array.from({ length: 5000 }, () => ({ text: 'wörd "]}', type: 'word', characters: [{ text: 'w' }] })), transcription_id: 'made-1' },
    webhook_metadata: metadata,
  },
})
const signed = (body: string, { secret = settings.secret, at = Date.now() } = {}) => {
  const t = Math.floor(at / 1000)
  return { 'elevenlabs-signature': `t=${t},v0=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}` }
}
const send = (body: string, headers = signed(body), size?: number) => post(inPieces(body, size), headers)

test('reaches the app without its words, signed so that the app\'s own check passes', async () => {
  expect((await send(completed)).status).toBe(200)

  const [note] = notes
  expect(note.url).toBe('https://app.test/api/webhooks/elevenlabs')
  expect(isElevenLabsSignature(note.headers.get('elevenlabs-signature'), note.body, settings.secret)).toBe(true)
  expect(ElevenLabsCallbackSchema.parse(JSON.parse(note.body))).toEqual({
    type: 'speech_to_text_transcription', data: { webhook_metadata: metadata, transcription: { transcription_id: 'made-1' } },
  })
  expect(note.body).not.toContain('wörd')
})

// One of 45 MB, all parsed, takes most of the function's memory.
test('has its words left unparsed', async () => {
  const parse = vi.spyOn(JSON, 'parse')
  await send(completed)
  expect(Math.max(...parse.mock.calls.map(([text]) => text.length))).toBeLessThan(1000)
  parse.mockRestore()
})

test.each([1, 2, 50_000])('is read the same in pieces of %i bytes', async (size) => {
  const body = JSON.stringify({ type: 'speech_to_text_transcription', data: {
    transcription: { words: [{ text: 'é ["', characters: [] }, { text: '\\' }], text: 'é [', entities: [], transcription_id: 'made-1' }, webhook_metadata: metadata,
  } })
  expect((await send(body, signed(body), size)).status).toBe(200)
  expect(sentNotes()).toEqual([{ type: 'speech_to_text_transcription', data: { webhook_metadata: metadata, transcription: { transcription_id: 'made-1' } } }])
})

test.each([1, 50_000])('a failure is passed on whole, with its reason, in pieces of %i bytes', async (size) => {
  const failed = JSON.stringify({ type: 'webhook_error', request_id: 'failure-1', error_message: 'Ungültige Datei [1].', webhook_metadata: metadata })
  expect((await send(failed, signed(failed), size)).status).toBe(200)
  expect(notes[0].body).toBe(failed)
})

test.each([
  ['no signature', {}],
  ['another secret\'s', signed(completed, { secret: 'wrong' })],
  ['an old one', signed(completed, { at: Date.now() - 31 * 60_000 })],
  ['another body\'s', signed(`${completed} `)],
])('with %s it is refused, and the app hears nothing', async (_what, headers) => {
  expect((await send(completed, headers as ReturnType<typeof signed>)).status).toBe(401)
  expect(notes).toEqual([])
})

test('one that was cut off is asked for again, not taken for a stranger\'s', async () => {
  const headers = { ...signed(completed), 'content-length': String(new TextEncoder().encode(completed).length) }
  expect((await send(completed.slice(0, -100), headers)).status).toBe(503)
  expect(notes).toEqual([])
})

test('the app being away is worth another try; its refusal is not', async () => {
  appAnswers = [503, 503, 503]
  expect((await send(completed)).status).toBe(503)
  appAnswers = [400]
  expect((await send(completed)).status).toBe(400)
})

/** 62 MB in all: the start, a filling of one letter, and the end. */
const huge = (start: string, end: string) => {
  const filling = new Uint8Array(1024 * 1024).fill(0x61)
  const chunks = [new TextEncoder().encode(start), ...Array<Uint8Array>(62).fill(filling), new TextEncoder().encode(end)]
  const t = Math.floor(Date.now() / 1000)
  const hmac = createHmac('sha256', settings.secret).update(`${t}.`)
  for (const chunk of chunks) hmac.update(chunk)
  const left = [...chunks]
  const body = new ReadableStream({ pull: (c) => { const next = left.shift(); if (next) c.enqueue(next); else c.close() } })
  return { left, send: (v0 = hmac.digest('hex')) => post(body, { 'elevenlabs-signature': `t=${t},v0=${v0}` }) }
}
const WORDS = [`{"type":"speech_to_text_transcription","data":{"webhook_metadata":${JSON.stringify(metadata)},"transcription":{"transcription_id":"made-1","words":["`, '"]}}}'] as const

test('is taken however many words it has, since they are never held', async () => {
  expect((await huge(...WORDS).send()).status).toBe(200)
  expect(sentNotes()[0].data.transcription).toEqual({ transcription_id: 'made-1' })
})

test('one too big without its words is read to its end and refused', async () => {
  const { left, send: sendHuge } = huge('{"text":"', '"}')
  expect((await sendHuge()).status).toBe(413)
  expect(left).toEqual([])
  expect(notes).toEqual([])
})

test('a stranger\'s big one is refused as a stranger\'s', async () => {
  expect((await huge(...WORDS).send('0'.repeat(64))).status).toBe(401)
  expect(notes).toEqual([])
})

test.each([
  ['without a signature', settings, 401],
  ['with a missing setting', { ...settings, secret: undefined }, 500],
])('one refused %s is read to its end all the same, or the connection may break', async (_what, given, status) => {
  let left = 40
  const body = new ReadableStream({ pull: (c) => { if (left-- > 0) c.enqueue(new Uint8Array(50_000)); else c.close() } })
  expect((await post(body, {}, given)).status).toBe(status)
  expect(left).toBe(-1)
})
