/**
 * Takes Deepgram's results, which can be too big for the app's own server
 * (Vercel refuses more than 4.5 MB), and sends the app a small note instead.
 *
 *   POST …/{user}/{transcript}/{job}   stores the result, compressed, at the job's own key
 *   GET  …                             whether a result could be taken now, asked before Deepgram is paid
 *
 * It reads and writes no table and decides nothing about a job: that is the
 * app's. Deepgram's result can never be had again, so nothing is acknowledged
 * before it is stored and the app knows, and only a whole result of the job in
 * the address is ever stored: the first one there is kept.
 */

import { timingSafeEqual } from 'node:crypto'
import {
  answer, answering, assertWhole, bracketFinder, drain, type Given, type Loose, noteUrl, parseText, type Reader, readerOf, saidYes, tellApp,
} from '../_shared/receiving.ts'

export interface Settings {
  supabaseUrl: string
  serviceKey: string
  /** Where notes go: the app's public address. */
  appUrl: string
  /** The same secret the app has. */
  secret: string
}

const BUCKET = 'transcription-results'
/** Enough to recognise a Deepgram result by: its metadata comes first, in under 1 KB. */
const HEAD_BYTES = 64 * 1024
/** The most of a Deepgram body that is read into memory; the function has 256 MB. */
const MAX_WHOLE_BYTES = 60 * 1024 * 1024
const CHECK_TIMEOUT_MS = 5_000
/** Ten hours of speech take about a second. */
const UPLOAD_TIMEOUT_MS = 90_000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export const receive = (request: Request, given: Given<Settings>): Promise<Response> =>
  answering('deepgram-results', request, given, async (settings) => {
    const ids = new URL(request.url).pathname.split('/deepgram-results')[1]?.split('/').slice(1) ?? []
    if (request.method === 'GET' && ids.length === 0) return checkReady(request, settings)
    if (request.method === 'POST' && ids.length === 3) return receiveResult(request, ids, settings)
    return answer(404, 'Not found')
  })

// --- Reading a body ---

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

/**
 * Follows a JSON object as it goes by, only to say whether it has been closed:
 * one cut off anywhere never has, wherever its last byte fell. That one sent
 * whole is good JSON is taken on trust: there is not the memory to parse it.
 */
function closingWatcher() {
  let closed = false
  return { see: bracketFinder((_bracket, depth) => { closed = depth === 0 }), closed: () => closed }
}

const parse = (bytes: Uint8Array) => parseText(new TextDecoder().decode(bytes))

const credentials = (secret: string) => `Basic ${btoa(`deepgram:${secret}`)}`

function carries(request: Request, expected: string): boolean {
  const encoder = new TextEncoder()
  const actual = encoder.encode(request.headers.get('authorization') ?? '')
  const wanted = encoder.encode(expected)
  return actual.byteLength === wanted.byteLength && timingSafeEqual(actual, wanted)
}

const appNoteUrl = ({ appUrl }: Settings) => noteUrl(appUrl, 'deepgram')
const storageHeaders = ({ serviceKey }: Settings) => ({ authorization: `Bearer ${serviceKey}`, apikey: serviceKey })

/** Asks both places a result goes to, with the keys it would use. */
async function checkReady(request: Request, settings: Settings): Promise<Response> {
  if (!carries(request, credentials(settings.secret))) return answer(401, 'Unauthorized')
  const storageSaidYes = async (response: Response | null) => {
    await response?.body?.cancel()
    return response?.ok === true
  }
  const asks: [string, Promise<Response>, (response: Response | null) => Promise<boolean>][] = [
    ['Storage', fetch(`${settings.supabaseUrl}/storage/v1/bucket/${BUCKET}`, {
      headers: storageHeaders(settings), signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    }), storageSaidYes],
    ['The app', fetch(appNoteUrl(settings), {
      headers: { authorization: credentials(settings.secret) }, redirect: 'manual', signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    }), saidYes],
  ]
  const problems = (await Promise.all(asks.map(async ([name, asked, isYes]) => {
    const response = await asked.catch(() => null)
    return await isYes(response) ? [] : [`${name} answered ${response?.status ?? 'nothing'}`]
  }))).flat()
  if (problems.length === 0) return answer(200, 'ready')
  console.error('[deepgram-results] Not ready:', problems.join('; '))
  return answer(503, problems.join('; '))
}

interface Address { userId: string; transcriptId: string; jobId: string }

/** What a body turned out to be. */
type Verdict =
  | { is: 'result'; requestId: string }
  | { is: 'failure'; requestId: string; code?: string; reason: string }
  | { is: 'unreadable' }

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

async function receiveResult(request: Request, ids: string[], settings: Settings): Promise<Response> {
  if (!carries(request, credentials(settings.secret))) return answer(401, 'Unauthorized')
  if (!ids.every((id) => UUID.test(id))) return answer(400, 'Not an address of ours')
  const [userId, transcriptId, jobId] = ids
  const address = { userId, transcriptId, jobId }
  const tell = async (note: Record<string, string>) => {
    const status = await tellApp(
      appNoteUrl(settings), { authorization: credentials(settings.secret) }, JSON.stringify({ ...address, ...note }),
    )
    console.log(`[deepgram-results] ${note.outcome} for job ${jobId}: the app answered ${status}`)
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
async function store(url: string, settings: Settings, request: Request, reader: Reader, first: Uint8Array<ArrayBuffer>[]): Promise<'stored' | 'too_large'> {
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
