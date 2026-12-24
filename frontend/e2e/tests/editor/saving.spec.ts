import { expect, test } from '../../fixtures'
import { openNewTranscript, SAVE_TEXT, storedFirstParagraph, typeInFirstParagraph } from '../../steps'

test('an edit is there after leaving, and after a reload', async ({ page, account }) => {
  const id = await openNewTranscript(page, account)

  // Leaving at once, before the pause in typing that saves.
  await typeInFirstParagraph(page, 'Kept when leaving.')
  await page.getByRole('link', { name: 'Library' }).click()
  await expect(page).toHaveURL('/')
  expect(await storedFirstParagraph(id)).toBe('Kept when leaving.')

  await page.goto(`/editor/${id}`)
  await expect(page.getByText('Kept when leaving.')).toBeVisible()
  await typeInFirstParagraph(page, 'Kept after a reload.')
  await expect.poll(() => storedFirstParagraph(id)).toBe('Kept after a reload.')
  await page.reload()
  await expect(page.getByText('Kept after a reload.')).toBeVisible()
})

test('a save whose answer is lost is neither lost nor refused', async ({ page, account }) => {
  const id = await openNewTranscript(page, account)
  let saves = 0
  await page.route(SAVE_TEXT, async (route) => {
    if (saves++) return route.continue()
    await route.fetch() // It reaches the database; only the answer goes missing.
    await route.abort('connectionreset')
  })

  await typeInFirstParagraph(page, 'Saved the first time.')
  await expect.poll(() => saves).toBeGreaterThan(1)
  await typeInFirstParagraph(page, 'And typed on.')
  await expect.poll(() => storedFirstParagraph(id)).toBe('And typed on.')
  await page.getByRole('link', { name: 'Library' }).click()
  await expect(page).toHaveURL('/')
})

test('leaving while a save fails offers to stay, copy the text or leave', async ({ page, account, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const id = await openNewTranscript(page, account)
  const before = await storedFirstParagraph(id)
  await page.route(SAVE_TEXT, (route) => route.fulfill({ status: 400, json: { code: '22023', message: 'refused by the test' } }))

  await typeInFirstParagraph(page, 'Not saved yet.')
  await page.getByRole('link', { name: 'Library' }).click()
  const dialog = page.getByRole('alertdialog', { name: "Your changes aren't saved yet" })
  await dialog.getByRole('button', { name: 'Stay' }).click()
  await expect(dialog).toBeHidden()
  await expect(page).toHaveURL(`/editor/${id}`)
  await expect(page.getByText('Not saved yet.').first()).toBeVisible()

  await page.getByRole('link', { name: 'Library' }).click()
  await dialog.getByRole('button', { name: 'Copy text' }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('Not saved yet.')
  await dialog.getByRole('button', { name: 'Leave without saving' }).click()
  await expect(page).toHaveURL('/')
  expect(await storedFirstParagraph(id)).toBe(before)
})
