import type { Page } from '@playwright/test'
import { db, expect, signIn, test } from '../../fixtures'
import { openCapture, openTranscript, startRecording, storedSound, transcriptId, upload } from '../../steps'

/** More than a fragment: the shortest recording these tests make is a few seconds. */
const SECONDS_OF_AUDIO = 5_000

test('a recording becomes a transcript to read', async ({ page, account }) => {
  // Either side of the start, in case midnight falls between them.
  const today = () => page.evaluate(() => new Date().toLocaleDateString('sv-SE'))
  const days = [await today()]
  await startRecording(page, 'Standup')
  days.push(await today())
  // Long enough to reach us in several pieces.
  await expect.poll(() => seconds(page)).toBeGreaterThanOrEqual(5)
  const clock = await seconds(page)
  await page.getByRole('button', { name: 'Stop & transcribe' }).click()

  const id = await transcriptId(account, 'Standup')
  const sound = await storedSound(account, id)
  expect(sound.inOrder, 'the pieces are in the order they were recorded').toBe(true)
  expect(sound.seconds).toBeGreaterThan(clock - 1)
  expect(sound.seconds).toBeLessThan(clock + 4)
  const { data } = await db.from('transcripts').select('capture_source, meeting_date').eq('id', id).single()
  expect(data?.capture_source).toBe('recording')
  expect(days).toContain(data?.meeting_date)
  await openTranscript(page, id)
  // Drawn from the sound itself, so it could be read.
  await expect(page.getByRole('slider', { name: 'Audio waveform' })).toBeVisible()
})

test('after an upload with Speechmatics a recording uses another engine and says so, and the upload choice stays', async ({ page, account }) => {
  await upload(page, 'Uploaded', undefined, 'Speechmatics Enhanced')
  await transcriptId(account, 'Uploaded')

  const dialog = await openCapture(page, 'Record Audio')
  await expect(dialog.getByText(/uploads only\. This recording will use Deepgram Nova-3\./)).toBeVisible()
  await page.keyboard.press('Escape')
  await startRecording(page, 'Recorded')
  await expect.poll(() => seconds(page)).toBeGreaterThanOrEqual(2)
  await page.getByRole('button', { name: 'Stop & transcribe' }).click()
  await transcriptId(account, 'Recorded')
  expect((await account.engineJobs()).map(({ engine }) => engine)).toEqual(['speechmatics', 'deepgram'])

  await expect((await openCapture(page)).getByRole('button', { name: /^Advanced/ })).toContainText('Speechmatics Enhanced')
})

async function crash(page: Page) {
  const crashed = page.waitForEvent('crash')
  const devtools = await page.context().newCDPSession(page)
  void devtools.send('Page.crash').catch(() => {})
  await crashed
}

/** Seconds on the header's recording clock, which every page shows. */
async function seconds(page: Page): Promise<number> {
  const [, h, m, s] = /(\d+):(\d+):(\d+)/.exec(await page.getByTestId('recording-pill').innerText())!.map(Number)
  return h * 3600 + m * 60 + s
}

test('a recording survives the tab crashing', async ({ page, account, context }) => {
  await startRecording(page, 'Board meeting')
  await crash(page)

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

test('a paused recording stands still, and carries on across pages', { tag: '@full' }, async ({ page, account }) => {
  await startRecording(page, 'Long meeting')
  await expect.poll(() => seconds(page)).toBeGreaterThanOrEqual(2)
  await page.getByRole('button', { name: 'Pause' }).click()
  await expect(page.getByTestId('recording-pill')).toContainText('Paused')
  const pausedAt = await seconds(page)
  expect(pausedAt).toBeGreaterThanOrEqual(2)
  const since = Date.now()

  await page.getByRole('link', { name: 'Projects' }).first().click()
  await expect(page).toHaveURL('/projects')
  await page.getByRole('link', { name: 'People' }).first().click()
  await expect(page).toHaveURL('/people')
  // Long enough that a clock still running would show it.
  await expect.poll(() => Date.now() - since).toBeGreaterThan(3000)
  expect(await seconds(page)).toBe(pausedAt)

  await page.getByRole('button', { name: /^Return to paused recording session/ }).click()
  await page.getByRole('button', { name: 'Resume' }).click()
  await expect.poll(() => seconds(page)).toBeGreaterThanOrEqual(pausedAt + 2)
  await page.getByRole('button', { name: 'Stop & transcribe' }).click()
  await openTranscript(page, await transcriptId(account, 'Long meeting'))
  expect((await account.engineJobs())[0].audioBytes).toBeGreaterThan(SECONDS_OF_AUDIO)
})

test('unplugging the microphone keeps what was recorded', { tag: '@full' }, async ({ page, account }) => {
  await page.addInitScript(() => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    const streams: MediaStream[] = []
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await real(constraints)
      streams.push(stream)
      return stream
    }
    // What a browser does to a stream whose device has gone.
    window.addEventListener('test:unplug', () => {
      for (const track of streams.flatMap((stream) => stream.getTracks())) {
        track.stop()
        track.dispatchEvent(new Event('ended'))
      }
    })
  })
  await page.reload()
  await startRecording(page, 'Loose cable')
  await expect.poll(() => seconds(page)).toBeGreaterThanOrEqual(3)
  await page.evaluate(() => window.dispatchEvent(new Event('test:unplug')))

  await openTranscript(page, await transcriptId(account, 'Loose cable'))
  expect((await account.engineJobs())[0].audioBytes).toBeGreaterThan(SECONDS_OF_AUDIO)
})

test('a saved recording is never offered to another account', async ({ page, account, other, context }) => {
  await startRecording(page, 'Private meeting')
  await expect.poll(() => seconds(page)).toBeGreaterThanOrEqual(3)
  await crash(page)

  // Somebody else signs in on the same computer.
  await context.clearCookies()
  const next = await context.newPage()
  await signIn(next, other)
  // This page gives up only once the device has been searched for a recording.
  await next.goto('/recording/new')
  await expect(next).not.toHaveURL(/recording/)
  await expect(next.getByRole('dialog', { name: 'Recovered recording' })).toBeHidden()
  await expect(next.getByText('Private meeting')).toBeHidden()

  // It is still there for its owner.
  await context.clearCookies()
  await signIn(next, account)
  await expect(next.getByRole('dialog', { name: 'Recovered recording' }).getByLabel('Recovered recording title')).toHaveValue('Private meeting')
})
