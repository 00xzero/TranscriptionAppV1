/**
 * Takes ElevenLabs' callbacks, which bring a whole transcript and can be too big
 * for the app's own server (Vercel refuses more than 4.5 MB), and passes on only
 * the ids: the app fetches the transcript itself. ElevenLabs has one address for
 * the whole account, so the job is named in the body.
 */

import { createHmac, timingSafeEqual } from 'node:crypto'
import { answer, answering, assertWhole, bracketFinder, type Given, type Loose, noteUrl, parseText, type Reader, readerOf, tellApp } from '../_shared/receiving.ts'

export interface Settings {
  /** Where notes go: the app's public address. */
  appUrl: string
  /** The same secret the app has. */
  secret: string
}

/** The most that is kept of an ElevenLabs callback without its words. The longest file has about 2 MB of text. */
const MAX_KEPT_CHARACTERS = 8 * 1024 * 1024
/** As in the app (infra/elevenlabs). */
const SIGNATURE_LIFE_SECONDS = 30 * 60

export const receive = (request: Request, given: Given<Settings>): Promise<Response> =>
  answering('elevenlabs-results', request, given, async (settings) =>
    request.method === 'POST' ? receiveCallback(request, settings) : answer(404, 'Not found'))

/**
 * Reads an object as it comes in, with every list in it left empty: its words
 * are nearly all of a transcript, and are never held. `each` sees all of it.
 * Null when what is left is still too big.
 */
async function readWithoutLists(request: Request, reader: Reader, each: (chunk: Uint8Array) => void): Promise<string | null> {
  const decoder = new TextDecoder()
  let kept = ''
  let tooBig = false
  let size = 0
  let lists = 0
  let from = 0
  const keep = (piece: Uint8Array) => {
    if (!tooBig) kept += decoder.decode(piece, { stream: true })
    if (kept.length > MAX_KEPT_CHARACTERS) {
      tooBig = true
      kept = ''
    }
  }
  let chunk: Uint8Array
  const find = bracketFinder((bracket, _depth, at) => {
    if (bracket === 0x5b && lists++ === 0) keep(chunk.subarray(from, at + 1))
    if (bracket === 0x5d && --lists === 0) from = at
  })
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    chunk = next.value
    size += chunk.byteLength
    each(chunk)
    from = 0
    find(chunk)
    if (lists === 0) keep(chunk.subarray(from))
  }
  assertWhole(request, size)
  return tooBig ? null : kept
}

const startSigning = (secret: string, time: string) => createHmac('sha256', secret).update(`${time}.`)

/** `t=<seconds>,v0=<HMAC of "seconds.body">` */
function readSignature(request: Request) {
  const parts = Object.fromEntries((request.headers.get('elevenlabs-signature') ?? '').split(',').map((part) => part.split('=', 2)))
  if (!/^\d+$/.test(parts.t ?? '') || !/^[0-9a-f]{64}$/.test(parts.v0 ?? '')) return null
  if (Math.abs(Date.now() / 1000 - Number(parts.t)) > SIGNATURE_LIFE_SECONDS) return null
  return { time: parts.t as string, given: Uint8Array.from((parts.v0 as string).match(/../g)!, (byte) => parseInt(byte, 16)) }
}

/**
 * The app gets the callback as ElevenLabs would send it, without the words and
 * signed again with the same secret, so its own route needs to know nothing of
 * this function. Anything else it sends is passed on as it is, but for lists.
 *
 * Only the whole body tells whether it is really ElevenLabs', so it is checked
 * as it comes in: a stranger's costs no more memory than what is kept of it.
 */
async function receiveCallback(request: Request, settings: Settings): Promise<Response> {
  const signature = readSignature(request)
  if (!signature) return answer(401, 'Unauthorized')
  const signing = startSigning(settings.secret, signature.time)
  const kept = await readWithoutLists(request, readerOf(request), (chunk) => signing.update(chunk))
  if (!timingSafeEqual(signing.digest(), signature.given)) return answer(401, 'Unauthorized')
  if (kept === null) return answer(413, 'Too big')

  const body = parseText(kept) as Loose
  const data = body?.data as { webhook_metadata?: unknown; transcription?: { transcription_id?: unknown } } | undefined
  const note = body?.type === 'speech_to_text_transcription'
    ? JSON.stringify({
      type: body.type,
      data: { webhook_metadata: data?.webhook_metadata, transcription: { transcription_id: data?.transcription?.transcription_id } },
    })
    : kept
  const time = String(Math.floor(Date.now() / 1000))
  const status = await tellApp(
    noteUrl(settings.appUrl, 'elevenlabs'),
    { 'elevenlabs-signature': `t=${time},v0=${startSigning(settings.secret, time).update(note).digest('hex')}` },
    note,
  )
  console.log(`[elevenlabs-results] The app answered ${status}`)
  if (status === 200) return answer(200, 'ok')
  // What the app refuses now it refuses on every try.
  return status >= 400 && status < 500 ? answer(status, 'The app refused it') : answer(503, 'The app could not be told')
}
