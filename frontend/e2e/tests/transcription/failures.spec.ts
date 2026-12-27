import { db, expect, test } from '../../fixtures'
import { openFailure, openTranscript, transcriptId, upload } from '../../steps'

test('a failed transcription says so in our words, and starting it again works', async ({ page, account }) => {
  await account.engine('fail', 'complete')
  await upload(page, 'Second try')
  const id = await transcriptId(account, 'Second try', 'error')

  await page.goto('/transcripts')
  const why = await openFailure(page, 'Second try')
  await expect(why.getByText(/couldn.t read the sound in this file/)).toBeVisible()
  await expect(why.getByText(/Bad Request/)).toHaveCount(0)

  // A press outside closes the box and nothing more: on a phone it lands on a row.
  const { x, y } = (await page.getByRole('link', { name: 'People', includeHidden: true }).boundingBox())!
  await page.mouse.click(x + 5, y + 5)
  await expect(why).toBeHidden()
  await expect(page).toHaveURL(/\/transcripts$/)

  await openFailure(page, 'Second try')
  await why.getByRole('button', { name: 'Retry' }).click()
  await transcriptId(account, 'Second try')
  await openTranscript(page, id)
  expect(await account.engineJobs()).toHaveLength(2)
})

test('an engine that turns the job down is asked again, then we say so', { tag: '@full' }, async ({ page, account }) => {
  test.setTimeout(300_000)
  await account.engine('refuse')
  await upload(page, 'Turned down')
  // Three tries, with a longer wait before each.
  await transcriptId(account, 'Turned down', 'error', 240_000)
  expect(await account.engineJobs()).toHaveLength(3)

  await page.goto('/transcripts')
  const why = await openFailure(page, 'Turned down')
  await expect(why.getByText('Failed to start transcription. Please try again.')).toBeVisible()

  await account.engine('complete')
  await why.getByRole('button', { name: 'Retry' }).click()
  await transcriptId(account, 'Turned down')
})

test('starting again uses a result that came late instead of paying twice', async ({ page, account }) => {
  await account.engine('hold')
  await upload(page, 'Paid once')
  const id = await transcriptId(account, 'Paid once', 'processing')
  await expect.poll(async () => (await account.engineJobs()).length).toBe(1)

  // We gave up on the job, and only then did the engine answer.
  const { data: job } = await db.from('jobs').select('id').eq('transcript_id', id).single()
  const { error } = await db.rpc('transition_job_status', {
    p_job_id: job!.id, p_to_status: 'error', p_extra_fields: { error_message: 'Gave up waiting.' }, p_metadata: {}, p_context: 'browser test',
  })
  expect(error).toBeNull()
  await account.releaseEngine()
  await expect.poll(async () => (await account.engineJobs())[0].callbacks.at(-1)).toBe(200)

  await page.goto('/transcripts')
  await (await openFailure(page, 'Paid once')).getByRole('button', { name: 'Retry' }).click()
  await transcriptId(account, 'Paid once')
  await openTranscript(page, id)
  expect(await account.engineJobs()).toHaveLength(1)
})
