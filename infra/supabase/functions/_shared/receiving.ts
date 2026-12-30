/**
 * What the functions that take engines' results share. Each engine that sends a
 * whole transcript has a function of its own: Supabase stops a copy of a function
 * after 2 s of processor time in all, with everything it is receiving, so one
 * engine's big results can never cost another its own.
 *
 * Web APIs and node:crypto only, so they start without downloading anything and
 * are tested in Node, beside them.
 */

const NOTE_TRIES = 3
const NOTE_TIMEOUT_MS = 10_000
const NOTE_WAIT_MS = 1_000

export const answer = (status: number, said: string) => Response.json({ [status < 300 ? 'received' : 'error']: said }, { status })

/** Settings as they are read: any of them may be missing. */
export type Given<Settings> = { [Name in keyof Settings]: Settings[Name] | undefined }

/** Has a request answered, whatever happens to it. `name` is for the log. */
export async function answering<Settings extends object>(
  name: string, request: Request, given: Given<Settings>, answerTo: (settings: Settings) => Promise<Response>,
): Promise<Response> {
  const response = await (async () => {
    if (!Object.values(given).every(Boolean)) {
      console.error(`[${name}] A setting is missing`)
      return answer(500, 'Not configured')
    }
    try {
      return await answerTo(given as Settings)
    } catch (error) {
      // The engines send again what is not acknowledged.
      console.error(`[${name}]`, error instanceof Error ? error.message : error)
      return answer(503, 'Could not be taken now')
    }
  })()
  // Supabase can drop the connection, and the next request on it, when a body is refused unread.
  if (request.body && !request.bodyUsed) await drain(readerOf(request)).catch(() => undefined)
  return response
}

// --- Reading a body ---

export type Reader = ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>>

export const readerOf = (request: Request): Reader =>
  (request.body ?? new Blob([]).stream()).getReader() as Reader

/** Reads what is left and drops it: a sender not listened to until the end waits for ever. */
export async function drain(reader: Reader) {
  while (!(await reader.read()).done);
}

/** Goes through JSON piece by piece, naming each bracket that is not in a text, how deep it leaves us and where it is. */
export function bracketFinder(found: (bracket: number, depth: number, at: number) => void) {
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

export function assertWhole(request: Request, size: number) {
  const declared = request.headers.get('content-length')
  if (declared !== null && Number(declared) !== size) throw new Error(`Cut off: ${size} of ${declared} bytes`)
}

export function parseText(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** What an unknown body or answer is read as. */
export type Loose = { [key: string]: unknown } | null | undefined

// --- Notes to the app ---

/** Where the app takes an engine's notes. */
export const noteUrl = (appUrl: string, engine: string) => `${appUrl.replace(/\/$/, '')}/api/webhooks/${engine}`

/** Our app's own yes. A page of another site, or a tunnel's, can answer 200 too. */
export async function saidYes(response: Response | null): Promise<boolean> {
  const said = await response?.json().catch(() => null) as Loose
  return response?.ok === true && said?.received === true
}

/** Tells the app, trying again for a moment. Returns its last answer: 200 for a yes, 0 when there was none of its own. */
export async function tellApp(url: string, headers: Record<string, string>, body: string): Promise<number> {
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
