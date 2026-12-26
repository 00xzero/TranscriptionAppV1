import type { Page } from '@playwright/test'
import { wav } from '../../audio'
import { db, expect, test } from '../../fixtures'
import { chooseFile, FIRST_LINE, openNewTranscript, startRecording, transcriptId, upload } from '../../steps'

async function openSettings(page: Page, section: string) {
  await page.getByRole('button', { name: 'Account menu' }).click()
  await page.getByRole('menuitem', { name: 'Settings' }).click()
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  await dialog.getByRole('button', { name: section, exact: true }).click()
  return dialog
}

async function choose(page: Page, setting: string, option: string) {
  await page.getByRole('combobox', { name: setting }).click()
  await page.getByRole('option', { name: option, exact: true }).click()
}

const rate = (page: Page) => page.locator('audio').evaluate((audio: HTMLAudioElement) => audio.playbackRate)

test('what is chosen in Settings lasts, and is used by the editor and the next upload', async ({ page, account }) => {
  await openNewTranscript(page, account)
  const text = page.getByText(FIRST_LINE)
  const speed = page.getByRole('button', { name: 'Change playback rate' })
  await expect(text).toHaveCSS('font-size', '18px')

  const settings = await openSettings(page, 'Appearance')
  await choose(page, 'Text size', 'Large')
  await settings.getByRole('button', { name: 'Editor', exact: true }).click()
  await choose(page, 'Starting speed', '1.5x')
  await settings.getByRole('button', { name: 'Transcription', exact: true }).click()
  await settings.getByRole('switch', { name: 'Remember last options' }).click()
  await choose(page, 'Default language', 'Spanish')
  await settings.getByRole('textbox', { name: 'Key terms' }).fill('Priya, Olivetti')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Escape')
  await expect(settings).toBeHidden()
  await expect(page.getByRole('button', { name: 'Account menu' })).toBeFocused()

  // The open transcript changes its look at once, and keeps its speed.
  await expect(text).toHaveCSS('font-size', '20px')
  await expect(speed).toHaveText('1x')

  await page.reload()
  await expect(text).toHaveCSS('font-size', '20px')
  await expect(speed).toHaveText('1.5x')
  await expect.poll(() => rate(page)).toBe(1.5)

  // The defaults and the terms come with the next upload, where one can be left out.
  await page.getByRole('link', { name: 'Library', exact: true }).click()
  const capture = await chooseFile(page, 'With terms')
  await capture.getByRole('button', { name: /^Remove term .*: Priya$/ }).click()
  await capture.getByRole('button', { name: 'Begin Transcription' }).click()
  const id = await transcriptId(account, 'With terms')
  const { data } = await db.from('transcripts').select('key_terms, language').eq('id', id).single()
  expect(data).toEqual({ key_terms: ['Olivetti'], language: 'es' })
})

test('a recording is made with the key terms kept in Settings', { tag: ['@full', '@not-webkit'] }, async ({ page, account }) => {
  const settings = await openSettings(page, 'Transcription')
  await settings.getByRole('textbox', { name: 'Key terms' }).fill('Priya, Olivetti')
  await page.keyboard.press('Enter')
  await settings.getByRole('button', { name: 'Close' }).click()
  await startRecording(page, 'Recorded with terms')
  await expect(page.getByTestId('recording-pill')).toContainText(/00:00:0[2-9]/)
  await page.getByRole('button', { name: 'Stop & transcribe' }).click()
  const id = await transcriptId(account, 'Recorded with terms')
  const { data } = await db.from('transcripts').select('key_terms').eq('id', id).single()
  expect(data?.key_terms).toEqual(['Priya', 'Olivetti'])
})

test('with Follow the audio off, the transcript moves only when asked', { tag: ['@full', '@not-webkit'] }, async ({ page, account }) => {
  await upload(page, 'A talk', wav(120))
  await page.goto(`/editor/${await transcriptId(account, 'A talk')}`)
  const start = page.getByText(FIRST_LINE)
  await expect(start).toBeVisible()

  const settings = await openSettings(page, 'Editor')
  await settings.getByRole('switch', { name: 'Follow the audio' }).click()
  await choose(page, 'J and L keys skip by', '15 seconds')
  // Space belongs to the dialog here, not to the player behind it.
  await settings.getByRole('heading', { name: 'Settings' }).click()
  await page.keyboard.press('Space')
  await settings.getByRole('button', { name: 'Close' }).click()
  await expect(settings).toBeHidden()
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
  await page.reload()
  await expect(start).toBeVisible()

  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await page.evaluate(() => (document.activeElement as HTMLElement).blur())
  const time = () => page.locator('audio').evaluate((audio: HTMLAudioElement) => audio.currentTime)
  await page.keyboard.press('l')
  await expect.poll(time).toBeGreaterThan(14.5)
  expect(await time()).toBeLessThan(19)
  for (let i = 0; i < 3; i++) await page.keyboard.press('l')
  // The highlight has gone on without the page.
  await expect.poll(time).toBeGreaterThan(55)
  await expect(start).toBeInViewport()
  await page.getByRole('button', { name: 'Sync to audio' }).click()
  await expect(start).not.toBeInViewport()
})
