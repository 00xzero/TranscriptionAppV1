/**
 * Takes the callbacks that bring a whole transcript, which can be too big for
 * the app's own server (Vercel refuses more than 4.5 MB), and sends the app a
 * small note instead.
 *
 *   POST …/deepgram/{user}/{transcript}/{job}   stores the result, compressed, at the job's own key
 *   GET  …/deepgram                             whether a result could be taken now, asked before Deepgram is paid
 *   POST …/elevenlabs                           passes on only the ids: the app fetches the transcript itself
 *
 * It reads and writes no table and decides nothing about a job: that is the
 * app's. Deepgram's result can never be had again, so nothing is acknowledged
 * before it is stored and the app knows, and only a whole result of the job in
 * the address is ever stored: the first one there is kept.
 *
 * Web APIs and node:crypto only, so it starts without downloading anything and
 * is tested in Node (receiver.test.ts).
 */

import { createHmac, timingSafeEqual } from 'node:crypto'

export interface Settings {
  supabaseUrl?: string
  serviceKey?: string
  /** Where notes go: the app's public address. */
  appUrl?: string
  /** The same two secrets the app has. */
  deepgramSecret?: string
  elevenLabsSecret?: string
}

const BUCKET = 'transcription-results'
/** Enough to recognise a Deepgram result by: its metadata comes first, in under 1 KB. */
const HEAD_BYTES = 64 * 1024
/** The most of a Deepgram body that is read into memory; the function has 256 MB. */
const MAX_WHOLE_BYTES = 60 * 1024 * 1024
/** The most that is kept of an ElevenLabs callback without its words. The longest file has about 2 MB of text. */
const MAX_KEPT_CHARACTERS = 8 * 1024 * 1024
const NOTE_TRIES = 3
const NOTE_TIMEOUT_MS = 10_000
const NOTE_WAIT_MS = 1_000
const CHECK_TIMEOUT_MS = 5_000
/** Ten hours of speech take about a second. */
const UPLOAD_TIMEOUT_MS = 90_000
/** As in the app (infra/elevenlabs). */
const SIGNATURE_LIFE_SECONDS = 30 * 60
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

const answer = (status: number, said: string) => Response.json({ [status < 300 ? 'received' : 'error']: said }, { status })

export async function receive(request: Request, given: Settings): Promise<Response> {
  const response = await answerTo(request, given)
  // Supabase can drop the connection, and the next request on it, when a body is refused unread.
  if (request.body && !request.bodyUsed) await drain(readerOf(request)).catch(() => undefined)
  return response
}

async function answerTo(request: Request, given: Settings): Promise<Response> {
  const [engine, ...rest] = new URL(request.url).pathname.split('/engine-results/')[1]?.split('/') ?? []
  const { supabaseUrl, serviceKey, appUrl, deepgramSecret, elevenLabsSecret } = given
  if (!supabaseUrl || !serviceKey || !appUrl || !deepgramSecret || !elevenLabsSecret) {
    console.error('[engine-results] A setting is missing')
    return answer(500, 'Not configured')
  }
  const settings = { supabaseUrl, serviceKey, appUrl: appUrl.replace(/\/$/, ''), deepgramSecret, elevenLabsSecret }
  try {
    if (engine === 'deepgram' && request.method === 'GET' && rest.length === 0) return await checkReady(request, settings)
    if (engine === 'deepgram' && request.method === 'POST' && rest.length === 3) return await receiveDeepgram(request, rest, settings)
    if (engine === 'elevenlabs' && request.method === 'POST' && rest.length === 0) return await receiveElevenLabs(request, settings)
  } catch (error) {
    // Both engines send again what is not acknowledged.
    console.error(`[engine-results] ${engine}:`, error instanceof Error ? error.message : error)
    return answer(503, 'Could not be taken now')
  }
  return answer(404, 'Not found')
}

type Ready = Required<Settings>

// --- Reading a body ---

type Reader = ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>>

const readerOf = (request: Request): Reader =>
  (request.body ?? new Blob([]).stream()).getReader() as Reader

/** Reads what is left and drops it: a sender not listened to until the end waits for ever. */
async function drain(reader: Reader) {
  while (!(await reader.read()).done);
}

/** Reads on until there are `enough` bytes or no more. */
async function readUpTo(reader: Reader, enough: number, chunks: Uint8Array<ArrayBuffer>[] = []) {
  let size = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0)
  while (size < enough) {
    const { done, value } = await reader.read()
    if (done) return { chunks, size, ended: true }
    chunks.push(value)
    size += value.byteLength
  }
  return { chunks, size, ended: false }
}

/** The whole body, or null when it is too big to hold. Throws when it was cut off. */
async function readWhole(request: Request, reader: Reader, chunks: Uint8Array<ArrayBuffer>[] = []) {
  const tooBig = Number(request.headers.get('content-length')) > MAX_WHOLE_BYTES
  const { size, ended } = tooBig ? { size: 0, ended: false } : await readUpTo(reader, MAX_WHOLE_BYTES, chunks)
  if (!ended) {
    chunks.length = 0
    await drain(reader)
    return null
  }
  assertWhole(request, size)
  const whole = new Uint8Array(size)
  let at = 0
  // Each piece is let go as it is copied: there is not the memory for two of a big one.
  for (let chunk = chunks.shift(); chunk; chunk = chunks.shift()) {
    whole.set(chunk, at)
    at += chunk.byteLength
  }
  return whole
}

/** Goes through JSON piece by piece, naming each bracket that is not in a text, how deep it leaves us and where it is. */
function bracketFinder(found: (bracket: number, depth: number, at: number) => void) {
  let depth = 0
  let inText = false
  let escaped = false
  return (chunk: Uint8Array) => {
    for (let i = 0; i < chunk.length; i++) {
      const byte = chunk[i]
      if (inText) {
        if (escaped) escaped = false
        else if (byte === 0x5c /* \ */) escaped = true
        else if (byte === 0x22 /* " */) inText = false
      } else if (byte === 0x22) inText = true
      else if (byte === 0x7b /* { */ || byte === 0x5b /* [ */) found(byte, ++depth, i)
      else if (byte === 0x7d /* } */ || byte === 0x5d /* ] */) found(byte, --depth, i)
    }
  }
}

/**
 * Follows a JSON object as it goes by, only to say whether it has been closed:
 * one cut off anywhere never has, wherever its last byte fell. That one sent
 * whole is good JSON is taken on trust: there is not the memory to parse it.
 */
function closingWatcher() {
  let closed = false
  return { see: bracketFinder((_bracket, depth) => { closed = depth === 0 }), closed: () => closed }
}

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

function assertWhole(request: Request, size: number) {
  const declared = request.headers.get('content-length')
  if (declared !== null && Number(declared) !== size) throw new Error(`Cut off: ${size} of ${declared} bytes`)
}

function parseText(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

const parse = (bytes: Uint8Array) => parseText(new TextDecoder().decode(bytes))

// --- Notes to the app ---

/** Our app's own yes. A page of another site, or a tunnel's, can answer 200 too. */
async function saidYes(response: Response | null): Promise<boolean> {
  const said = await response?.json().catch(() => null) as Loose
  return response?.ok === true && said?.received === true
}

/** Tells the app, trying again for a moment. Returns its last answer: 200 for a yes, 0 when there was none of its own. */
async function tellApp(url: string, headers: Record<string, string>, body: string): Promise<number> {
  let status = 0
  for (let tries = 0; tries < NOTE_TRIES; tries++) {
    if (tries > 0) await new Promise((resolve) => setTimeout(resolve, NOTE_WAIT_MS))
    try {
      const response = await fetch(url, {
        method: 'POST', body, redirect: 'manual',
        headers: { 'content-type': 'application/json', ...headers },
        signal: AbortSignal.timeout(NOTE_TIMEOUT_MS),
      })
      const yes = await saidYes(response)
      status = yes ? 200 : response.ok || response.status < 400 ? 0 : response.status
      if (yes || (status >= 400 && status < 500)) return status
    } catch {
      status = 0
    }
  }
  return status
}

// --- Deepgram ---

const credentials = (secret: string) => `Basic ${btoa(`deepgram:${secret}`)}`

function carries(request: Request, expected: string): boolean {
  const encoder = new TextEncoder()
  const actual = encoder.encode(request.headers.get('authorization') ?? '')
  const wanted = encoder.encode(expected)
  return actual.byteLength === wanted.byteLength && timingSafeEqual(actual, wanted)
}

const deepgramNoteUrl = ({ appUrl }: Ready) => `${appUrl}/api/webhooks/deepgram`
const storageHeaders = ({ serviceKey }: Ready) => ({ authorization: `Bearer ${serviceKey}`, apikey: serviceKey })

/** Asks both places a result goes to, with the keys it would use. */
async function checkReady(request: Request, settings: Ready): Promise<Response> {
  if (!carries(request, credentials(settings.deepgramSecret))) return answer(401, 'Unauthorized')
  const storageSaidYes = async (response: Response | null) => {
    await response?.body?.cancel()
    return response?.ok === true
  }
  const asks: [string, Promise<Response>, (response: Response | null) => Promise<boolean>][] = [
    ['Storage', fetch(`${settings.supabaseUrl}/storage/v1/bucket/${BUCKET}`, {
      headers: storageHeaders(settings), signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    }), storageSaidYes],
    ['The app', fetch(deepgramNoteUrl(settings), {
      headers: { authorization: credentials(settings.deepgramSecret) }, redirect: 'manual', signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    }), saidYes],
  ]
  const problems = (await Promise.all(asks.map(async ([name, asked, isYes]) => {
    const response = await asked.catch(() => null)
    return await isYes(response) ? [] : [`${name} answered ${response?.status ?? 'nothing'}`]
  }))).flat()
  if (problems.length === 0) return answer(200, 'ready')
  console.error('[engine-results] Not ready:', problems.join('; '))
  return answer(503, problems.join('; '))
}

interface Address { userId: string; transcriptId: string; jobId: string }

/** What a body turned out to be. */
type Verdict =
  | { is: 'result'; requestId: string }
  | { is: 'failure'; requestId: string; code?: string; reason: string }
  | { is: 'unreadable' }

type Loose = { [key: string]: unknown } | null | undefined

/** The request of a result for exactly this job, by the ids we sent along with it. */
function requestOf(metadata: unknown, { userId, transcriptId, jobId }: Address): string | null {
  const { request_id: requestId, extra } = (metadata ?? {}) as { request_id?: unknown; extra?: Loose }
  const ours = extra?.user_id === userId && extra.transcript_id === transcriptId && extra.job_id === jobId
  return ours && typeof requestId === 'string' && requestId ? requestId : null
}

/** How a result begins: all its metadata, then what was said, in the first alternative of the first channel. */
const RESULT_HEAD = /^\s*\{\s*"metadata"\s*:\s*(\{.*?\})\s*,\s*"results"\s*:\s*\{\s*"channels"\s*:\s*\[\s*\{\s*"alternatives"\s*:\s*\[\s*\{\s*"transcript"\s*:\s*"/s

/** The request of a result recognised by its first bytes, so that a big one never has to be held whole. */
function recognise(chunks: Uint8Array[], address: Address): string | null {
  const decoder = new TextDecoder()
  const [, metadata] = RESULT_HEAD.exec(chunks.map((chunk) => decoder.decode(chunk, { stream: true })).join('')) ?? []
  if (!metadata) return null
  return requestOf(parseText(metadata), address)
}

function judge(whole: Uint8Array, address: Address): Verdict {
  const body = parse(whole) as Loose
  const { err_msg: reason, err_code: code, request_id: failed } = body ?? {}
  if (typeof reason === 'string' && reason && typeof failed === 'string' && failed) {
    return { is: 'failure', requestId: failed, reason, ...(typeof code === 'string' && { code }) }
  }
  const requestId = requestOf(body?.metadata, address)
  const results = body?.results as { channels?: { alternatives?: { transcript?: unknown }[] }[] } | undefined
  // Empty when nobody spoke, but always there: without it, a good result may still follow.
  const said = results?.channels?.[0]?.alternatives?.[0]?.transcript
  return requestId && typeof said === 'string' ? { is: 'result', requestId } : { is: 'unreadable' }
}

async function receiveDeepgram(request: Request, ids: string[], settings: Ready): Promise<Response> {
  if (!carries(request, credentials(settings.deepgramSecret))) return answer(401, 'Unauthorized')
  if (!ids.every((id) => UUID.test(id))) return answer(400, 'Not an address of ours')
  const [userId, transcriptId, jobId] = ids
  const address = { userId, transcriptId, jobId }
  const tell = async (note: Record<string, string>) => {
    const status = await tellApp(
      deepgramNoteUrl(settings), { authorization: credentials(settings.deepgramSecret) }, JSON.stringify({ ...address, ...note }),
    )
    console.log(`[engine-results] deepgram ${note.outcome} for job ${jobId}: the app answered ${status}`)
    return status === 200
  }

  const reader = readerOf(request)
  const file = `${settings.supabaseUrl}/storage/v1/object/${BUCKET}/${userId}/${transcriptId}/${jobId}.json.gz`

  const head = await readUpTo(reader, HEAD_BYTES)
  let verdict: Verdict
  let outcome: 'stored' | 'too_large' | null = null
  const recognised = head.ended ? null : recognise(head.chunks, address)
  if (recognised) {
    verdict = { is: 'result', requestId: recognised }
    outcome = await store(file, settings, request, reader, head.chunks)
  } else {
    const whole = await readWhole(request, reader, head.chunks)
    verdict = whole ? judge(whole, address) : { is: 'unreadable' }
    if (whole && verdict.is === 'result') outcome = await store(file, settings, request, reader, [whole])
  }

  if (verdict.is === 'unreadable') {
    // Recorded there, and asked for again: a mangled copy may be followed by a good one.
    await tell({ outcome: 'unreadable' })
    return answer(503, 'Not a result of this job')
  }
  const { requestId } = verdict
  const told = verdict.is === 'failure'
    ? await tell({ outcome: 'failed', requestId, reason: verdict.reason, ...(verdict.code && { code: verdict.code }) })
    : await tell(outcome === 'too_large' ? { outcome: 'too_large', requestId } : { outcome: 'stored' })
  return told ? answer(200, 'ok') : answer(503, 'The app could not be told')
}

/**
 * Compresses the body into Storage as it comes in. The file exists only once
 * all of it has been sent, so a body that was cut off leaves nothing. A file
 * already there is a result of the same job, checked by this function too, and
 * is kept. Throws when Deepgram should send it again.
 */
async function store(url: string, settings: Ready, request: Request, reader: Reader, first: Uint8Array<ArrayBuffer>[]): Promise<'stored' | 'too_large'> {
  const gzip = new CompressionStream('gzip')
  const upload = (async () => {
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { ...storageHeaders(settings), 'content-type': 'application/gzip', 'x-upsert': 'false' },
        body: gzip.readable,
        duplex: 'half',
        signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
      } as RequestInit)
      return { ok: response.ok, status: response.status, said: await response.text() }
    } catch (error) {
      return { ok: false, status: 0, said: error instanceof Error ? error.message : String(error) }
    }
  })()
  // Storage can answer before it has everything, and then takes no more: the rest is still read.
  let settled = false
  const over = upload.then(() => { settled = true })
  const writer = gzip.writable.getWriter()
  writer.closed.catch(() => undefined)
  const pass = (write: Promise<void>) => Promise.race([write.catch(() => undefined), over])

  let size = 0
  const watcher = closingWatcher()
  const take = async (chunk: Uint8Array<ArrayBuffer>) => {
    size += chunk.byteLength
    watcher.see(chunk)
    if (!settled) await pass(writer.write(chunk))
  }
  try {
    for (const chunk of first) await take(chunk)
    for (let next = await reader.read(); !next.done; next = await reader.read()) await take(next.value)
    assertWhole(request, size)
    if (!watcher.closed()) throw new Error('Cut off: its JSON is not closed')
  } catch (error) {
    // Breaks off the upload, so no file is made.
    await writer.abort(error).catch(() => undefined)
    await upload
    throw error
  }
  if (!settled) await pass(writer.close())

  const { ok, status, said } = await upload
  if (ok) return 'stored'
  // Storage answers HTTP 400 and puts its own code in the body.
  const code = Number((parseText(said) as Loose)?.statusCode ?? status)
  if (code === 409) return 'stored'
  if (code === 413) return 'too_large'
  throw new Error(`Storage answered ${status}: ${said.slice(0, 200)}`)
}

// --- ElevenLabs ---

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
async function receiveElevenLabs(request: Request, settings: Ready): Promise<Response> {
  const signature = readSignature(request)
  if (!signature) return answer(401, 'Unauthorized')
  const signing = startSigning(settings.elevenLabsSecret, signature.time)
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
    `${settings.appUrl}/api/webhooks/elevenlabs`,
    { 'elevenlabs-signature': `t=${time},v0=${startSigning(settings.elevenLabsSecret, time).update(note).digest('hex')}` },
    note,
  )
  console.log(`[engine-results] elevenlabs: the app answered ${status}`)
  if (status === 200) return answer(200, 'ok')
  // What the app refuses now it refuses on every try.
  return status >= 400 && status < 500 ? answer(status, 'The app refused it') : answer(503, 'The app could not be told')
}
