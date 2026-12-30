/** What the engines send back, and what happens when it comes twice, early, forged or not at all. */
import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { APP_URL, INNGEST_URL, RECEIVER_URL } from '../../stack/config.mjs'
import { db, expect, test, type Account } from '../../fixtures'
import {
  FIRST_LINE, openFailure, openTranscript, storedFirstParagraph, storedText, transcriptId, typeInFirstParagraph, upload,
} from '../../steps'

/** The transcript's only job. */
async function onlyJob(id: string) {
  const { data, error } = await db.from('jobs').select('*').eq('transcript_id', id).single()
  if (error) throw error
  return data
}

/** Runs one of our background jobs now, and waits for it to end. */
async function runJob(name: string, data: Record<string, unknown> = {}) {
  const answer = await fetch(`${INNGEST_URL}/invoke/transcription-app-${name}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ data }),
  })
  expect(answer.status, await answer.text()).toBe(200)
}

/** As if the job had started 46 minutes ago, one past the limit; then the check that runs every ten minutes. */
async function runTimeoutCheckLater(id: string) {
  const { id: job } = await onlyJob(id)
  const { error } = await db.from('jobs').update({ started_at: new Date(Date.now() - 46 * 60_000).toISOString() }).eq('id', job)
  expect(error).toBeNull()
  await runJob('handle-transcription-timeouts')
}

test('a chosen model is the one asked, and the transcript names it', { tag: '@full' }, async ({ page, account }) => {
  await upload(page, 'Other model', undefined, 'Deepgram Whisper Large')
  await page.goto(`/editor/${await transcriptId(account, 'Other model')}`)
  await expect(page.getByText('Deepgram Whisper Large')).toBeVisible()
  expect(await account.engineJobs()).toMatchObject([{ engine: 'deepgram', model: 'whisper-large' }])
})

/** Waits until the engine has the job and we have written down its id. */
async function waitUntilStarted(account: Account, title: string) {
  const id = await transcriptId(account, title, 'processing')
  await expect.poll(async () => (await onlyJob(id)).engine_request_id).toBeTruthy()
  return id
}

for (const [engine, name, firstWords] of [
  ['soniox', 'Soniox v6', /^Good morning, everyone\./],
  ['assemblyai', 'AssemblyAI STT-3.7', /^So, um, I was thinking/],
  ['elevenlabs', 'ElevenLabs Scribe v3', /^Good morning\. Um, I wanted to ask/],
  ['speechmatics', 'Speechmatics Enhanced', /^Good morning\. Um, I wanted to ask/],
] as const) {
  test(`${name} transcribes, and its own copy is deleted`, { tag: '@full' }, async ({ page, account }) => {
    await upload(page, 'Other engine', undefined, name)
    const id = await transcriptId(account, 'Other engine')
    await page.goto(`/editor/${id}`)
    await expect(page.getByText(firstWords).first()).toBeVisible()
    await expect(page.getByText(name)).toBeVisible()
    await expect(page.getByRole('button', { name: /^Change speaker/ }).first()).toBeVisible()
    await expect.poll(() => account.engineJobs()).toMatchObject([{ engine, deleted: true }])
  })
}

test('a result sent twice makes one transcript, and never undoes an edit', async ({ page, account }) => {
  await account.engine('hold')
  await upload(page, 'Sent twice')
  const id = await waitUntilStarted(account, 'Sent twice')
  await account.releaseEngine()
  expect(await account.repeatCallbacks()).toEqual([200])
  await transcriptId(account, 'Sent twice')

  await openTranscript(page, id)
  const said = await storedText(id)
  expect(new Set(said).size).toBe(said.length)
  await typeInFirstParagraph(page, 'My correction.')
  await expect.poll(() => storedFirstParagraph(id)).toBe('My correction.')

  expect(await account.repeatCallbacks()).toEqual([200])
  // A repeat is normally spotted before it is processed. Should one get through, that must be harmless too.
  const { id: jobId, engine_request_id: requestId } = await onlyJob(id)
  await runJob('handle-transcription-webhook', { transcriptId: id, jobId, requestId })
  await page.reload()
  await expect(page.getByText('My correction.')).toBeVisible()
  expect(await storedText(id)).toEqual(['My correction.', ...said.slice(1)])
  expect((await onlyJob(id)).status).toBe('completed')
})

test('a result that arrives before we know the job is kept until we do', async ({ page, account }) => {
  await account.engine('early')
  await upload(page, 'Early answer')
  const id = await transcriptId(account, 'Early answer')
  expect(await storedFirstParagraph(id)).toBe(FIRST_LINE)
  expect(await account.engineJobs()).toMatchObject([{ callbacks: [200] }])
})

test('a callback with the wrong secret changes nothing', async ({ page, account }) => {
  await account.engine('hold')
  await upload(page, 'Forged')
  const id = await waitUntilStarted(account, 'Forged')
  const job = await onlyJob(id)
  const sendTo = (url: string, authorization: string | undefined, body: unknown) => fetch(url, {
    method: 'POST', headers: { 'content-type': 'application/json', ...(authorization && { authorization }) }, body: JSON.stringify(body),
  }).then((answer) => answer.status)
  const send = (path: string, authorization: string | undefined, body: unknown) => sendTo(`${APP_URL}/api/webhooks/${path}`, authorization, body)

  const wrong = `Basic ${btoa('deepgram:wrong')}`
  const failed = { err_code: 'Bad Request', err_msg: 'forged', request_id: job.engine_request_id }
  const userId = await account.id()
  const receiver = `${RECEIVER_URL}/deepgram/${userId}/${id}/${job.id}`
  expect(await sendTo(receiver, undefined, failed)).toBe(401)
  expect(await sendTo(receiver, wrong, failed)).toBe(401)
  expect(await sendTo(`${RECEIVER_URL}/elevenlabs`, undefined, { type: 'webhook_error' })).toBe(401)
  const note = { transcriptId: id, jobId: job.id, userId, outcome: 'failed', requestId: job.engine_request_id, reason: 'forged' }
  const ids = `transcript_id=${id}&job_id=${job.id}`
  expect(await send('deepgram', undefined, note)).toBe(401)
  expect(await send('deepgram', wrong, note)).toBe(401)
  expect(await send(`soniox?${ids}`, 'wrong', { id: job.engine_request_id, status: 'error' })).toBe(401)
  expect(await send(`assemblyai?${ids}`, 'wrong', { transcript_id: job.engine_request_id, status: 'error' })).toBe(401)
  expect(await send('elevenlabs', undefined, { type: 'webhook_error', request_id: job.engine_request_id, webhook_metadata: { transcript_id: id, job_id: job.id } })).toBe(401)
  expect(await send(`speechmatics?${ids}&id=${job.engine_request_id}&status=error`, 'Bearer wrong', '')).toBe(401)
  expect(await onlyJob(id)).toEqual(job)

  await account.releaseEngine()
  await transcriptId(account, 'Forged')
})

test('an engine that never answers is given up on, and the person can start again', async ({ page, account }) => {
  await account.engine('hold', 'complete')
  await upload(page, 'No answer')
  const id = await waitUntilStarted(account, 'No answer')
  await runTimeoutCheckLater(id)
  await transcriptId(account, 'No answer', 'error')

  await page.goto('/transcripts')
  const why = await openFailure(page, 'No answer')
  await expect(why.getByText("Deepgram's transcript never reached us. Please try again.")).toBeVisible()
  await why.getByRole('button', { name: 'Retry' }).click()
  await transcriptId(account, 'No answer')
  expect(await account.engineJobs()).toHaveLength(2)
})

test('a finished result whose callback was lost is fetched, not paid for again', async ({ page, account }) => {
  await account.engine('lose')
  await upload(page, 'Lost callback', undefined, 'Soniox v6')
  const id = await waitUntilStarted(account, 'Lost callback')
  await runTimeoutCheckLater(id)
  await transcriptId(account, 'Lost callback')
  expect(await storedFirstParagraph(id)).toMatch(/^Good morning, everyone\./)
  expect(await account.engineJobs()).toMatchObject([{ callbacks: [] }])
})

test('a Deepgram result that is stored is used, though we were never told of it', async ({ page, account }) => {
  await account.engine('hold')
  await upload(page, 'Lost note')
  const id = await waitUntilStarted(account, 'Lost note')
  const result = readFileSync(new URL('../../../__tests__/fixtures/deepgram/speakers-with-paragraphs.json', import.meta.url))
  const { error } = await db.storage.from('transcription-results')
    .upload(`${await account.id()}/${id}/${(await onlyJob(id)).id}.json.gz`, gzipSync(result), { contentType: 'application/gzip' })
  expect(error).toBeNull()

  await runTimeoutCheckLater(id)
  await transcriptId(account, 'Lost note')
  expect(await storedFirstParagraph(id)).toBe(FIRST_LINE)
})
