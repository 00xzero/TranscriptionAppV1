import { readFile } from 'node:fs/promises'
import { expect, test } from '../../fixtures'
import { openNewTranscript, SAVE_TEXT, typeInFirstParagraph } from '../../steps'

test('an export has the words typed a moment ago', async ({ page, account }) => {
  await openNewTranscript(page, account)
  // Slower than the export would be, so an export that doesn't wait misses it.
  await page.route(SAVE_TEXT, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500))
    await route.continue()
  })

  await typeInFirstParagraph(page, 'Typed just before exporting.')
  await page.getByRole('button', { name: 'Export' }).click()
  const dialog = page.getByRole('dialog', { name: 'Export Transcript' })
  await dialog.getByRole('radio', { name: 'TXT' }).click()
  const downloading = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Export' }).click()
  const download = await downloading

  expect(download.suggestedFilename()).toMatch(/^Weekly_planning_TXT_.*\.txt$/)
  const text = await readFile(await download.path(), 'utf8')
  expect(text).toContain('Typed just before exporting.')
  expect(text).toContain('Happy to be here.')
})
