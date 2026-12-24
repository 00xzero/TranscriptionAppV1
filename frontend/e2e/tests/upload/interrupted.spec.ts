import { KeyTermSchema, MAX_KEY_TERMS } from '@/contracts/api'
import { db, expect, test } from '../../fixtures'
import { chooseFile, storedFiles, transcriptId } from '../../steps'
import { wav } from '../../audio'

/** 14 MB: big enough to go up in three parts. */
const LONG = () => wav(900, 'long-interview.wav')
const PARTS = '**/storage/v1/upload/resumable/**'

test('an upload that breaks off carries on from where it stopped', { tag: '@nightly' }, async ({ page, account }) => {
  // The first 6 MB go up with the request that opens the upload; nothing after that gets through.
  await page.route(PARTS, (route) =>
    route.request().method() === 'PATCH' ? route.abort('connectionreset') : route.continue())
  const dialog = await chooseFile(page, 'Long interview', LONG())
  await dialog.getByRole('button', { name: 'Begin Transcription' }).click()
  const again = dialog.getByRole('button', { name: /retry/i })
  await expect(again).toBeEnabled({ timeout: 30_000 })

  await page.unroute(PARTS)
  const sent: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('/upload/resumable') && ['POST', 'PATCH'].includes(request.method())) {
      sent.push(`${request.method()} from ${request.headers()['upload-offset'] ?? 'the start'}`)
    }
  })
  await again.click()
  await transcriptId(account, 'Long interview')
  expect(sent).toEqual([`PATCH from ${6 * 1024 * 1024}`, `PATCH from ${12 * 1024 * 1024}`])
  expect(await account.engineJobs()).toHaveLength(1)
})

test('cancelling halfway through leaves nothing behind', { tag: '@nightly' }, async ({ page, account }) => {
  let parts = 0
  await page.route(PARTS, (route) => {
    if (route.request().method() !== 'PATCH' || ++parts === 1) return route.continue()
    // The last part never arrives.
  })
  const dialog = await chooseFile(page, 'Never mind', LONG())
  await dialog.getByRole('button', { name: 'Begin Transcription' }).click()
  await expect.poll(() => parts).toBe(2)
  const rows = async () => (await db.from('transcripts').select('id').eq('user_id', await account.id())).data
  expect(await rows()).toHaveLength(1)

  await dialog.getByRole('button', { name: 'Cancel upload' }).click()
  await expect.poll(rows).toEqual([])
  expect(await storedFiles(account)).toEqual([])
  expect(await account.engineJobs()).toEqual([])
})

test('the same upload sent twice makes one transcript', async ({ page, account }) => {
  const dialog = await chooseFile(page, 'Sent again')
  const [first] = await Promise.all([
    page.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith('/api/transcripts')),
    dialog.getByRole('button', { name: 'Begin Transcription' }).click(),
  ])
  const id = await transcriptId(account, 'Sent again')

  // As when the answer to the first was lost, and it is sent once more.
  const again = await page.request.post(first.url(), { headers: await first.allHeaders(), data: first.postDataJSON() })
  expect(again.ok()).toBe(true)
  expect(JSON.stringify(await again.json())).toContain(id)
  const { data } = await db.from('transcripts').select('id').eq('user_id', await account.id())
  expect(data).toEqual([{ id }])
})

test('the app and the database agree on which key terms are allowed', async () => {
  const terms = [
    'Kestrel', 'x'.repeat(100), 'x'.repeat(101), '語'.repeat(100), '語'.repeat(101), '😀'.repeat(50), '😀'.repeat(100), '😀'.repeat(101),
    'one two three four five six', 'one two three four five six seven', '  one  two\tthree\nfour five six  ',
    'one\u00a0two\u2003three\u3000four\ufefffive\u2028six seven', 'one\u200btwo three four five six seven', '',
  ]
  const answers = await Promise.all(terms.map(async (term) => ({
    term, app: KeyTermSchema.safeParse(term).success, database: (await db.rpc('key_terms_valid', { p_terms: [term] })).data,
  })))
  expect(answers.filter(({ app, database }) => app !== database)).toEqual([])
  expect(new Set(answers.map(({ app }) => app)).size).toBe(2)

  const many = (count: number) => db.rpc('key_terms_valid', { p_terms: Array.from({ length: count }, (_, i) => `term ${i}`) })
  expect((await many(MAX_KEY_TERMS)).data).toBe(true)
  expect((await many(MAX_KEY_TERMS + 1)).data).toBe(false)
})
