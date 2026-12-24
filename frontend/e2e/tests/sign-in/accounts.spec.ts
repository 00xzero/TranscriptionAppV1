import type { Request } from '@playwright/test'
import { SUPABASE_URL } from '../../stack/config.mjs'
import { expect, signIn, test } from '../../fixtures'
import { FIRST_LINE, openNewTranscript, storedFiles } from '../../steps'

test("one account never sees another's transcript", async ({ page, account, other, signedOut }) => {
  // Each person's own access token, as their browser sends it to Supabase.
  let ownToken = ''
  let token = ''
  const sent = (request: Request) => (request.url().startsWith(`${SUPABASE_URL}/rest`) && request.headers().authorization) || ''
  page.on('request', (request) => { ownToken = sent(request) || ownToken })
  signedOut.on('request', (request) => { token = sent(request) || token })
  const id = await openNewTranscript(page, account, 'Private notes')

  await signIn(signedOut, other)
  await expect(signedOut.getByRole('heading', { name: 'A page waiting for a voice' })).toBeVisible()

  await signedOut.goto(`/editor/${id}`)
  await expect(signedOut.getByText(/not found|doesn.t exist|couldn.t find/i).first()).toBeVisible()
  await expect(signedOut.getByText(FIRST_LINE)).toHaveCount(0)

  for (const route of ['media-url', 'waveform-url', 'export/txt']) {
    const answer = await signedOut.request.get(`/api/transcripts/${id}/${route}`)
    expect(answer.status(), route).toBe(404)
  }
  // Around the app, straight at the database.
  for (const table of ['transcripts', 'segments', 'words', 'jobs']) {
    const answer = await signedOut.request.get(`${SUPABASE_URL}/rest/v1/${table}?select=id`, {
      headers: { authorization: token, apikey: process.env.E2E_ANON_KEY! },
    })
    expect(answer.status(), table).toBe(200)
    expect(await answer.json(), table).toEqual([])
  }
  // And at the files, whose addresses are guessed right.
  await expect.poll(() => storedFiles(account)).toHaveLength(3)
  for (const file of await storedFiles(account)) {
    const [bucket, ...rest] = file.split('/')
    const address = `${SUPABASE_URL}/storage/v1/object/authenticated/${bucket}/${await account.id()}/${rest.join('/')}`
    const read = (authorization: string) => signedOut.request.get(address, {
      headers: { authorization, apikey: process.env.E2E_ANON_KEY! },
    })
    expect((await read(token)).ok(), `another account reads ${bucket}`).toBe(false)
    // The engine's own result is the server's alone; the rest its owner can read.
    expect((await read(ownToken)).ok(), `the owner reads ${bucket}`).toBe(bucket !== 'transcription-results')
  }
})
