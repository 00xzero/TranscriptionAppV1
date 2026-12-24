import { SUPABASE_URL } from '../../stack/config.mjs'
import { expect, signIn, test } from '../../fixtures'
import { FIRST_LINE, openNewTranscript } from '../../steps'

test("one account never sees another's transcript", async ({ page, account, other, signedOut }) => {
  const id = await openNewTranscript(page, account, 'Private notes')

  // The other person's own access token, as their browser sends it to Supabase.
  let token = ''
  signedOut.on('request', (request) => {
    if (request.url().startsWith(`${SUPABASE_URL}/rest`)) token = request.headers().authorization ?? token
  })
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
})
