// Stand-ins for Deepgram, Soniox, AssemblyAI, ElevenLabs and Speechmatics. Each checks what the real one
// needs (a key, audio it can fetch, somewhere to call back), then calls back
// with a result captured from the real engine (__tests__/fixtures).
//
// A test says what its account's next jobs do:
//   complete  call back with the result (the default)
//   long      complete, with half an hour of speech (Deepgram only)
//   hold      take the job and say nothing until released
//   fail      call back saying the audio could not be transcribed
//   early     call back before answering the request that started the job
//   lose      finish the job, but the callback never gets out
//   refuse    turn the job down when it is asked for
import { createHmac, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { ELEVENLABS_WEBHOOK_ID, ENGINE_KEYS, RECEIVER_URL, WEBHOOK_SECRET } from './config.mjs'

const fixture = (name) => JSON.parse(readFileSync(new URL(`../../__tests__/fixtures/${name}`, import.meta.url), 'utf8'))
const RESULTS = {
  deepgram: fixture('deepgram/speakers-with-paragraphs.json'),
  soniox: fixture('soniox/two-speakers.json'),
  assemblyai: fixture('assemblyai/two-speakers.json'),
  elevenlabs: fixture('elevenlabs/two-speakers.json'),
  speechmatics: fixture('speechmatics/two-speakers.json'),
}
/** The captured result said twenty times over. Each time opens with "Part 1", "Part 2" and so on. */
function long({ metadata, results }) {
  const TIMES = 20
  const [{ alternatives: [said] }] = results.channels
  const parts = Array.from({ length: TIMES }, (_, i) => {
    const shift = (value) => JSON.parse(JSON.stringify(value), (key, inner) =>
      key === 'start' || key === 'end' ? inner + i * metadata.duration : inner)
    const words = shift(said.words)
    const paragraphs = shift(said.paragraphs.paragraphs)
    words[0].punctuated_word = `Part ${i + 1}.`
    paragraphs[0].sentences[0].text = paragraphs[0].sentences[0].text.replace(/^\S+/, `Part ${i + 1}.`)
    return { words, paragraphs, transcript: said.transcript.replace(/^\S+/, `Part ${i + 1}.`) }
  })
  const transcript = parts.map((part) => part.transcript).join(' ')
  return {
    metadata: { ...metadata, duration: metadata.duration * TIMES },
    results: { channels: [{ alternatives: [{
      ...said, transcript,
      words: parts.flatMap((part) => part.words),
      paragraphs: { transcript, paragraphs: parts.flatMap((part) => part.paragraphs) },
    }] }] },
  }
}
const LONG = long(RESULTS.deepgram)
/** For how long Deepgram went on trying a callback we refused, in a case we traced (about 22 s); more often here. */
const CALLBACK_TRIES = 44
const CALLBACK_WAIT_MS = 500

const withIds = (result, ids) => ({ ...result, metadata: { ...result.metadata, ...ids } })

export function fakeEngines() {
  const jobs = new Map()
  const plans = new Map()

  /** Our media links name the owner's folder, the only thing every engine is told. */
  const ownerOf = (mediaUrl) => new URL(mediaUrl).pathname.match(/\/media\/([^/]+)\//)?.[1] ?? 'unknown'

  /** Calls back once, and says how the app answered. */
  async function callOnce(job) {
    const url = new URL(job.callback.url)
    const said = job.callback.body()
    const body = said === null ? undefined : JSON.stringify(said)
    const headers = { ...(body && { 'content-type': 'application/json' }), ...job.callback.headers, ...job.callback.sign?.(body) }
    if (url.username) {
      headers.authorization = `Basic ${Buffer.from(`${url.username}:${url.password}`).toString('base64')}`
      url.username = url.password = ''
    }
    const answer = await fetch(url, { method: 'POST', headers, body }).catch(() => null)
    job.callbacks.push(answer?.status ?? 0)
    return answer?.status ?? 0
  }

  async function callBack(job) {
    for (let tries = 0; tries < CALLBACK_TRIES; tries++) {
      if (await callOnce(job) === 200) return
      await new Promise((resolve) => setTimeout(resolve, CALLBACK_WAIT_MS))
    }
  }

  function settle(job, plan) {
    job.status = plan === 'fail' ? 'error' : 'completed'
    void callBack(job)
  }

  async function start(engine, model, mediaUrl, makeCallback) {
    const owner = ownerOf(mediaUrl)
    const queue = plans.get(owner) ?? []
    const plan = queue.length > 1 ? queue.shift() : queue[0] ?? 'complete'
    const job = { id: randomUUID(), engine, model, owner, plan, status: 'processing', callbacks: [], audioBytes: 0, startedAt: Date.now() }
    jobs.set(job.id, job)
    if (plan === 'refuse') return null
    const audio = await fetch(mediaUrl)
    job.audioBytes = (await audio.arrayBuffer()).byteLength
    if (!audio.ok || job.audioBytes === 0) return null
    job.callback = makeCallback(job)
    if (plan === 'lose') job.status = 'completed'
    else if (plan !== 'hold') settle(job, plan)
    if (plan === 'early') {
      while (job.callbacks.length === 0) await new Promise((resolve) => setTimeout(resolve, 20))
      // Long enough for the app to have acted on it too.
      await new Promise((resolve) => setTimeout(resolve, 1500))
    }
    return job
  }

  async function deepgram(method, url, headers, body) {
    if (headers.authorization !== `Token ${ENGINE_KEYS.deepgram}`) return [401, { err_code: 'INVALID_AUTH', err_msg: 'Invalid credentials.' }]
    const extra = Object.fromEntries(url.searchParams.getAll('extra').map((pair) => pair.split(/:(.*)/s)))
    const job = await start('deepgram', url.searchParams.get('model'), body.url, (made) => ({
      url: url.searchParams.get('callback'),
      headers: {},
      body: () => made.status === 'error'
        ? { err_code: 'Bad Request', err_msg: 'Bad Request: failed to process audio: corrupt or unsupported data', request_id: made.id }
        : withIds(made.plan === 'long' ? LONG : RESULTS.deepgram, { request_id: made.id, extra }),
    }))
    return job ? [200, { request_id: job.id }] : [400, { err_code: 'Bad Request', err_msg: 'Bad Request', request_id: randomUUID() }]
  }

  /** Soniox and AssemblyAI keep a job until it is deleted, and call back with only its id. */
  function kept(id) {
    const job = jobs.get(id)
    return job && !job.deleted ? job : null
  }

  async function soniox(method, url, headers, body) {
    if (headers.authorization !== `Bearer ${ENGINE_KEYS.soniox}`) return [401, { error_type: 'unauthenticated', message: 'Incorrect API key provided.' }]
    const [, id, transcript] = url.pathname.match(/\/transcriptions\/([^/]+)(\/transcript)?$/) ?? []
    if (!id) {
      const job = await start('soniox', body.model, body.audio_url, (made) => ({
        url: body.webhook_url,
        headers: { [body.webhook_auth_header_name]: body.webhook_auth_header_value },
        body: () => ({ id: made.id, status: made.status }),
      }))
      return job ? [201, { id: job.id, status: 'queued' }] : [400, { error_type: 'invalid_request', message: 'Invalid audio.' }]
    }
    const job = kept(id)
    if (!job) return [404, { error_type: 'transcription_not_found', message: 'Not found' }]
    if (method === 'DELETE') { job.deleted = true; return [204, null] }
    if (transcript) return [200, { ...RESULTS.soniox.transcript, id }]
    return [200, {
      ...RESULTS.soniox.transcription, id, status: job.status, model: job.model,
      ...(job.status === 'error' ? { error_type: 'audio', error_message: 'Could not decode audio.' } : {}),
    }]
  }

  async function assemblyai(method, url, headers, body) {
    if (headers.authorization !== ENGINE_KEYS.assemblyai) return [401, { error: 'Authentication error, API token missing/invalid' }]
    const id = url.pathname.match(/\/transcript\/([^/]+)$/)?.[1]
    if (!id) {
      const job = await start('assemblyai', body.speech_models[0], body.audio_url, (made) => ({
        url: body.webhook_url,
        headers: { [body.webhook_auth_header_name]: body.webhook_auth_header_value },
        body: () => ({ transcript_id: made.id, status: made.status }),
      }))
      return job ? [200, { id: job.id, status: 'queued' }] : [400, { error: 'Invalid audio.' }]
    }
    const job = kept(id)
    if (!job) return [400, { error: 'Transcript lookup error, transcript id not found' }]
    if (method === 'DELETE') { job.deleted = true; return [200, { id, status: 'completed' }] }
    if (job.status !== 'completed') return [200, { id, status: job.status, error: job.status === 'error' ? 'Transcoding failed.' : null }]
    return [200, { ...RESULTS.assemblyai, id, speech_model_used: job.model }]
  }

  /**
   * ElevenLabs signs its callback, which brings the whole transcript, and sends
   * it to the address in its account. A failure's names only the job's other id.
   * It says 404 alike of a job still running, failed, deleted or never made.
   */
  async function elevenlabs(method, url, headers, body) {
    if (headers['xi-api-key'] !== ENGINE_KEYS.elevenlabs) return [401, { detail: { message: 'Invalid API key' } }]
    const id = url.pathname.match(/\/transcripts\/([^/]+)$/)?.[1]
    if (!id) {
      const refuse = (message) => [400, { detail: { type: 'validation_error', message } }]
      if (body.get('webhook_id') !== ELEVENLABS_WEBHOOK_ID) return refuse('Unknown webhook')
      if (body.getAll('keyterms').map((term) => term.trim().replace(/\s+/g, ' ')).some((term) => [...term].length > 50 || term.split(' ').length > 5 || /[<>{}[\]\\]/.test(term))) return refuse('Some keyword is not allowed')
      const webhook_metadata = JSON.parse(body.get('webhook_metadata'))
      const job = await start('elevenlabs', body.get('model_id'), body.get('source_url'), (made) => ({
        url: `${RECEIVER_URL}/elevenlabs`,
        headers: {},
        sign: (raw) => {
          const t = Math.floor(Date.now() / 1000)
          return { 'elevenlabs-signature': `t=${t},v0=${createHmac('sha256', WEBHOOK_SECRET).update(`${t}.${raw}`).digest('hex')}` }
        },
        body: () => made.status === 'error'
          ? { type: 'webhook_error', request_id: `failure-${made.id}`, error_message: 'Unsupported audio.', webhook_metadata }
          : { type: 'speech_to_text_transcription', data: { request_id: `failure-${made.id}`, webhook_metadata, transcription: { ...RESULTS.elevenlabs, transcription_id: made.id } } },
      }))
      return job ? [202, { message: 'Accepted', request_id: `failure-${job.id}`, transcription_id: job.id }] : refuse('Invalid audio.')
    }
    const job = kept(id)
    if (job?.status !== 'completed') return [404, { detail: { status: 'transcript_not_found', message: 'Not found' } }]
    if (method === 'DELETE') { job.deleted = true; return [200, { message: 'Deleted' }] }
    return [200, { ...RESULTS.elevenlabs, transcription_id: id }]
  }

  /**
   * Speechmatics adds the job's id and how it ended to our callback address, and
   * sends no body. Asked about a job it repeats all we sent, our secret included.
   */
  async function speechmatics(method, url, headers, body) {
    if (headers.authorization !== `Bearer ${ENGINE_KEYS.speechmatics}`) return [401, { code: 401, error: 'Permission Denied' }]
    const [, id, transcript] = url.pathname.match(/\/jobs\/([^/]+)(\/transcript)?$/) ?? []
    if (!id) {
      const refuse = (detail) => [400, { code: 400, error: 'Job rejected', detail }]
      const config = JSON.parse(body.get('config'))
      const { model, language, additional_vocab: terms = [] } = config.transcription_config
      if ((model === 'melia-1') !== (language === 'multi')) return refuse(`Languagepack '${language}' is not supported`)
      if (model === 'melia-1' && terms.some(({ content }) => content.split(/\s+/).some((word) => [...word].length > 32))) return refuse('transcription_config.additional_vocab: each word can be at most 32 characters')
      const [{ url: address, auth_headers: [auth] }] = config.notification_config
      const job = await start('speechmatics', model, config.fetch_data.url, (made) => {
        made.config = config
        return {
          // Read as it is sent, once it is known how the job ended.
          get url() { return `${address}&id=${made.id}&status=${made.status === 'error' ? 'error' : 'success'}` },
          headers: { authorization: auth.replace(/^Authorization: /, '') },
          body: () => null,
        }
      })
      if (!job) return refuse('Invalid audio.')
      return [201, { id: job.id }]
    }
    const job = kept(id)
    if (!job) return [404, { code: 404, error: 'Job not found' }]
    const status = { processing: 'running', completed: 'done', error: 'rejected' }[job.status]
    const answer = { job: { id, status, config: job.config, ...(job.status === 'error' ? { errors: [{ message: 'error getting audio duration' }] } : {}) } }
    if (method === 'DELETE') {
      if (status === 'running' && url.searchParams.get('force') !== 'true') return [423, { code: 423, error: 'Resource Locked' }]
      job.deleted = true
      return [200, answer]
    }
    if (!transcript) return [200, answer]
    return status === 'done' ? [200, RESULTS.speechmatics] : [404, { code: 404, error: 'Job not found' }]
  }

  const ENGINES = { deepgram, soniox, assemblyai, elevenlabs, speechmatics }
  return {
    handle: (method, url, headers, body) => ENGINES[url.pathname.split('/')[1]]?.(method, url, headers, body) ?? null,
    plan: (owner, queue) => plans.set(owner, [...queue]),
    release(owner, plan = 'complete') {
      const held = [...jobs.values()].filter((job) => job.owner === owner && job.status === 'processing' && job.callback)
      held.forEach((job) => settle(job, plan))
      return held.length
    },
    /** Sends every finished job's callback again, as an engine does when our answer to the first was lost. */
    repeat: (owner) => Promise.all([...jobs.values()]
      .filter((job) => job.owner === owner && job.status !== 'processing').map(callOnce)),
    jobs: (owner) => [...jobs.values()].filter((job) => job.owner === owner)
      .map(({ callback, config, ...job }) => job),
  }
}
