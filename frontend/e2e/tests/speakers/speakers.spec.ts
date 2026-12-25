/** Who said what, and listening to it. */
import type { Page } from '@playwright/test'
import { wav } from '../../audio'
import { db, expect, test } from '../../fixtures'
import { download, FIRST_LINE, openNewTranscript, openTranscript, storedFiles, transcriptId, upload } from '../../steps'

/** Opens the picker on the first turn of `speaker` and gives all their turns to a person of this name. */
async function identify(page: Page, speaker: string, name: string) {
  await page.getByRole('button', { name: `Change speaker (${speaker})` }).first().click()
  await page.getByLabel('Search or add a person').fill(name)
  await page.getByLabel('Search or add a person').press('Enter')
  await expect(page.getByRole('button', { name: `Change speaker (${name})` }).first()).toBeVisible()
}

test('a speaker given a name has it everywhere, exports and other transcripts included', { tag: '@full' }, async ({ page, account }) => {
  const id = await openNewTranscript(page, account)
  await identify(page, 'Speaker 3', 'Robin Example')
  await expect(page.getByRole('button', { name: 'Change speaker (Speaker 3)' })).toHaveCount(0)
  await expect(page.getByRole('complementary', { name: 'Speakers' })).toContainText('Robin Example')

  const text = (await download(page, 'TXT')).content.toString('utf8')
  expect(text).toMatch(/^Robin Example$/m)
  expect(text).not.toContain('Speaker 3')
  expect((await download(page, 'VTT')).content.toString('utf8')).toContain('<v Robin Example>')

  // The same person is offered in the next transcript, and renamed in both at once.
  await page.goto('/')
  await upload(page, 'The week after')
  await openTranscript(page, await transcriptId(account, 'The week after'))
  await identify(page, 'Speaker 3', 'Robin Example')

  await page.getByRole('button', { name: 'Change speaker (Robin Example)' }).first().click()
  await page.getByRole('button', { name: 'Rename everywhere' }).click()
  await page.getByPlaceholder('Robin Example').fill('Robin Sample')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('button', { name: 'Change speaker (Robin Sample)' }).first()).toBeVisible()
  await openTranscript(page, id)
  await expect(page.getByRole('button', { name: 'Change speaker (Robin Sample)' }).first()).toBeVisible()
  await page.goto('/people')
  await expect(page.getByRole('region', { name: 'People' }).getByRole('link', { name: /Robin/ })).toHaveCount(1)
})

// WebKit on Linux has its own sound system, not Safari's, and it often takes the
// recording to end after a quarter of a second.
test('the audio plays, and jumps to the words clicked', { tag: ['@full', '@not-webkit'] }, async ({ page, account }) => {
  await upload(page, 'With sound', wav(90))
  await openTranscript(page, await transcriptId(account, 'With sound'))
  await expect(page.getByRole('slider', { name: 'Audio waveform' })).toBeVisible()

  // The player's own clock, not the times beside each turn.
  const clock = page.getByText(/^00:0\d:\d\d \/ 00:01:30$/)
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(clock).toHaveText(/^00:00:0[2-9]/)
  // A word, then a whole turn from the keyboard.
  await page.getByText('pilot', { exact: true }).first().click()
  await expect(clock).toHaveText(/^00:00:4[4-9]/)
  await page.getByRole('button', { name: /^Jump playback to 00:01:14/ }).press('Enter')
  await expect(clock).toHaveText(/^00:01:1[5-9]/)
  await page.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
})

test('a waveform that could not be made is made when asked for again', { tag: '@full' }, async ({ page, account }) => {
  await upload(page, 'No waveform')
  const id = await transcriptId(account, 'No waveform')
  await expect.poll(() => storedFiles(account)).toHaveLength(3)
  // What is left after every automatic try has failed.
  const file = (await storedFiles(account)).find((name) => name.startsWith('waveforms/'))!.slice('waveforms/'.length)
  await db.storage.from('waveforms').remove([`${await account.id()}/${file}`])
  const { error } = await db.from('transcripts')
    .update({ waveform_status: 'error', waveform_object_key: null, waveform_retries: 3 }).eq('id', id)
  expect(error).toBeNull()

  await openTranscript(page, id)
  await expect(page.getByRole('slider', { name: 'Audio waveform' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Retry waveform' }).click()
  await expect(page.getByRole('slider', { name: 'Audio waveform' }), 'the waveform asked for again').toBeVisible({ timeout: 30_000 })
  expect(await storedFiles(account)).toHaveLength(3)
  await expect(page.getByText(FIRST_LINE)).toBeVisible()
})
