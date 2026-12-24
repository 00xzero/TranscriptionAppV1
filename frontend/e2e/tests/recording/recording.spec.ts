import { expect, test } from '../../fixtures'
import { openCapture, openTranscript, startRecording, transcriptId } from '../../steps'

/** More than a fragment: the shortest recording these tests make is a few seconds. */
const SECONDS_OF_AUDIO = 5_000

test('a recording becomes a transcript to read', async ({ page, account }) => {
  await startRecording(page, 'Standup')
  await page.getByRole('button', { name: 'Stop & transcribe' }).click()

  await openTranscript(page, await transcriptId(account, 'Standup'))
  expect((await account.engineJobs())[0].audioBytes).toBeGreaterThan(SECONDS_OF_AUDIO)
})

test('a recording survives the tab crashing', async ({ page, account, context }) => {
  await startRecording(page, 'Board meeting')
  const crashed = page.waitForEvent('crash')
  const devtools = await context.newCDPSession(page)
  void devtools.send('Page.crash').catch(() => {})
  await crashed

  const next = await context.newPage()
  await next.goto('/')
  const recovered = next.getByRole('dialog', { name: 'Recovered recording' })
  await expect(recovered.getByLabel('Recovered recording title')).toHaveValue('Board meeting')
  await recovered.getByRole('button', { name: 'Save & transcribe' }).click()
  await expect(recovered).toBeHidden()

  await openTranscript(next, await transcriptId(account, 'Board meeting'))
  expect((await account.engineJobs())[0].audioBytes).toBeGreaterThan(SECONDS_OF_AUDIO)
})

test('only one tab records, and another can once it stops', async ({ page, account, context }) => {
  await startRecording(page, 'First tab')

  const second = await context.newPage()
  await second.goto('/')
  await expect(second.getByRole('button', { name: 'A recording is in progress in another tab' })).toBeVisible()
  const blocked = await openCapture(second, 'Record Audio')
  await expect(blocked.getByRole('button', { name: 'Start Recording' })).toBeDisabled()
  await blocked.getByRole('button', { name: 'Close' }).click()

  await page.getByRole('button', { name: 'Stop & transcribe' }).click()
  await transcriptId(account, 'First tab')

  await startRecording(second, 'Second tab')
  await second.getByRole('button', { name: 'Stop & transcribe' }).click()
  await transcriptId(account, 'Second tab')
})

test('closing the tab while recording asks first', async ({ page }) => {
  await startRecording(page, 'Do not lose me')

  const asked = page.waitForEvent('dialog')
  await page.close({ runBeforeUnload: true })
  const dialog = await asked
  expect(dialog.type()).toBe('beforeunload')
  await dialog.dismiss()
  await expect(page.getByRole('button', { name: 'Stop & transcribe' })).toBeVisible()
})

test('an upload that fails after stopping can be sent again', async ({ page, account }) => {
  await startRecording(page, 'Bad connection')
  await page.route('**/storage/v1/object/media/**', (route) => route.abort())
  await page.getByRole('button', { name: 'Stop & transcribe' }).click()
  const retry = page.getByRole('button', { name: 'Retry upload' })
  await expect(retry).toBeVisible()

  await page.unroute('**/storage/v1/object/media/**')
  await retry.click()
  await transcriptId(account, 'Bad connection')
  expect((await account.engineJobs())[0].audioBytes).toBeGreaterThan(SECONDS_OF_AUDIO)
})
