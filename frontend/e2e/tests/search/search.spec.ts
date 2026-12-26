/** Searching everything said, and opening what was found. */
import { wav } from '../../audio'
import { expect, test } from '../../fixtures'
import { FIRST_LINE, moveTranscript, newProject, transcriptId, upload } from '../../steps'

test('a search opens the transcript at the words found, and is still there afterwards', async ({ page, account }) => {
  await account.engine('long', 'complete')
  await upload(page, 'All-day workshop')
  const id = await transcriptId(account, 'All-day workshop')
  await upload(page, 'Weekly planning', wav(90))
  await transcriptId(account, 'Weekly planning')
  await newProject(page, 'Offsite')
  await page.goto('/transcripts')
  await moveTranscript(page, 'All-day workshop', 'Offsite')

  // The same is said in both, until only the project is searched.
  const box = page.getByRole('combobox', { name: 'Search everything said' })
  await page.keyboard.press('ControlOrMeta+k')
  await box.fill('budget')
  await expect(page.getByText('21 matches in 2 transcripts').last()).toBeVisible()
  await page.getByRole('button', { name: 'Project', exact: true }).click()
  await page.getByRole('treeitem', { name: 'Offsite' }).click()
  await expect(page.getByText('20 matches in 1 transcript').last()).toBeVisible()

  // The twelfth time it was said, a long way down.
  await page.getByRole('option', { name: /17 more in this meeting/ }).click()
  await expect(page.getByRole('option', { name: /7 more in this meeting/ })).toHaveText(/\+ 7 /)
  const twelfth = page.getByRole('option', { name: /What about the budget/ }).nth(11)
  await twelfth.click()
  const open = page.getByRole('link', { name: /^Open at / })
  await expect(page.getByText('Match 12 of 20 in this meeting')).toBeVisible()
  await expect(open).toHaveText('Open at 17:39')
  await open.click()

  await expect(page).toHaveURL(new RegExp(`/editor/${id}\\?line=[0-9a-f-]+&t=\\d+$`))
  const line = page.getByRole('button', { name: /^Jump playback to 00:17:39/ })
  await expect(line).toBeInViewport()
  await expect(page.getByText(FIRST_LINE)).toHaveCount(0)
  await page.keyboard.press('ControlOrMeta+f')
  await expect(page.getByRole('textbox', { name: 'Find text' })).toHaveValue('budget')
  await expect(page.getByTestId('match-summary')).toHaveText('12 of 20 matches')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)

  // Back where it was left; the next one opens in the transcript already open.
  await page.keyboard.press('ControlOrMeta+k')
  await expect(box).toHaveValue('budget')
  await expect(twelfth).toHaveAttribute('aria-selected', 'true')
  await expect(twelfth).toBeInViewport()
  await page.keyboard.press('ArrowDown')
  // It searched again on opening, and opens nothing until that is answered.
  await expect(open).toHaveText('Open at 19:08')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: /^Jump playback to 00:19:08/ })).toBeInViewport()
  await page.keyboard.press('ControlOrMeta+f')
  await expect(page.getByTestId('match-summary')).toHaveText('13 of 20 matches')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)

  // Back finds search open on the page it was left from, and closing it there is remembered.
  await page.goBack()
  await expect(page).not.toHaveURL(/\/editor\//)
  await expect(box).toHaveValue('budget')
  await expect(page.getByRole('option', { name: /What about the budget/ }).nth(12)).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('option', { name: /What about the budget/ }).nth(12)).toBeInViewport()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.goForward()
  await expect(page).toHaveURL(/\/editor\//)
  await page.goBack()
  await expect(page).not.toHaveURL(/\/editor\//)
  await expect(page.getByRole('dialog')).toHaveCount(0)

  // Without the project, both transcripts are found again.
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByRole('button', { name: /^Remove filter: .*Offsite/ }).click()
  await expect(page.getByText('21 matches in 2 transcripts').last()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)

  // Only a narrow screen, which may have no ⌘K, has the button in a transcript.
  await page.goForward()
  await expect(page).toHaveURL(/\/editor\//)
  const button = page.getByRole('button', { name: 'Search', exact: true })
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(button).toHaveCount(0)
  await page.setViewportSize({ width: 390, height: 800 })
  await button.click()
  await expect(box).toBeFocused()
})

// WebKit on Linux takes this recording to have no length, so nothing can jump
// in it: see the audio's journey in speakers.spec.ts.
test('the audio waits at the line a search opened, and follows to another', { tag: '@not-webkit' }, async ({ page, account }) => {
  await upload(page, 'Weekly planning', wav(90))
  await transcriptId(account, 'Weekly planning')

  const box = page.getByRole('combobox', { name: 'Search everything said' })
  const open = page.getByRole('link', { name: /^Open at / })
  await page.keyboard.press('ControlOrMeta+k')
  await box.fill('budget')
  await page.getByRole('option', { name: /Weekly planning/ }).click()
  await page.keyboard.press('ArrowDown')
  await expect(open).toHaveText('Open at 01:14')
  await page.keyboard.press('Enter')
  await expect(page.getByText(/^00:01:1[45]\S* \/ 00:01:30/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible()

  // Another line of the same transcript.
  await page.keyboard.press('ControlOrMeta+k')
  await box.fill('joining so early')
  await page.getByRole('option', { name: /Weekly planning/ }).click()
  await page.keyboard.press('ArrowDown')
  await expect(open).toHaveText(/^Open at 00:0/)
  await page.keyboard.press('Enter')
  await expect(page.getByText(/^00:00:0\S* \/ 00:01:30/)).toBeVisible()
})
