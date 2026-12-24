import { expect, test } from '../../fixtures'
import {
  FIRST_LINE, openNewTranscript, openTranscript, storedFirstParagraph, storedText, transcriptId, typeInFirstParagraph, upload,
} from '../../steps'

test('split, replace all, undo and redo are all stored', { tag: '@nightly' }, async ({ page, account }) => {
  const id = await openNewTranscript(page, account)
  const original = await storedText(id)
  const undo = page.getByRole('button', { name: /^Undo/ }).first()
  const redo = page.getByRole('button', { name: /^Redo/ }).first()

  await page.getByRole('button', { name: /^Edit transcript text for/ }).first().click()
  const field = page.getByRole('textbox', { name: /^Transcript text for/ })
  await expect(field).toHaveValue(FIRST_LINE)
  await field.evaluate((element: HTMLTextAreaElement, caret) => element.setSelectionRange(caret, caret), 'Good morning, everyone. '.length)
  await field.press('Enter')
  const split = ['Good morning, everyone.', 'Thanks for joining so early.', ...original.slice(1)]
  await expect.poll(() => storedText(id)).toEqual(split)

  await undo.click()
  await expect.poll(() => storedText(id)).toEqual(original)
  await redo.click()
  await expect.poll(() => storedText(id)).toEqual(split)

  await page.keyboard.press('Escape')
  await page.keyboard.press('ControlOrMeta+f')
  await page.getByRole('textbox', { name: 'Find text' }).fill('plan')
  await page.getByRole('textbox', { name: 'Replace with' }).fill('roadmap')
  await expect(page.getByTestId('match-summary')).toHaveText(/of 3 matches/)
  await page.getByTitle('Replace all matches').click()
  const replaced = split.map((text) => text.replaceAll('plan', 'roadmap'))
  expect(replaced).not.toEqual(split)
  await expect.poll(() => storedText(id)).toEqual(replaced)
  await page.getByTitle('Close (Esc)').click()

  await undo.click()
  await expect.poll(() => storedText(id)).toEqual(split)
  await redo.click()
  await expect.poll(() => storedText(id)).toEqual(replaced)

  await page.reload()
  await expect(page.getByText('Shall we start with the roadmap?')).toBeVisible()
})

test("a tab left behind never overwrites another tab's words", { tag: '@nightly' }, async ({ page, account, context }) => {
  const id = await openNewTranscript(page, account)
  const second = await context.newPage()
  await openTranscript(second, id)
  await typeInFirstParagraph(page, 'Typed in the first tab.')
  await expect.poll(() => storedFirstParagraph(id)).toBe('Typed in the first tab.')

  // The second tab still shows the old words, and types over them.
  await typeInFirstParagraph(second, 'Typed over old words.')
  await expect(second.getByText('Your edit wasn’t saved', { exact: true })).toBeVisible()
  await expect(second.getByRole('listitem').filter({ hasText: /^Typed over old words\.$/ })).toBeVisible()
  await expect(second.getByText('Typed in the first tab.')).toBeVisible()
  expect(await storedFirstParagraph(id)).toBe('Typed in the first tab.')
})

test('typing goes on while offline, and is saved on coming back', { tag: '@nightly' }, async ({ page, account, context }) => {
  const id = await openNewTranscript(page, account)
  await context.setOffline(true)
  await typeInFirstParagraph(page, 'Typed offline.')
  await expect(page.getByText('Reconnecting…').first()).toBeVisible()
  await typeInFirstParagraph(page, 'Typed offline, and then some more.')
  expect(await storedFirstParagraph(id)).toBe(FIRST_LINE)

  await context.setOffline(false)
  await expect.poll(() => storedFirstParagraph(id), { timeout: 30_000 }).toBe('Typed offline, and then some more.')
  await page.reload()
  await expect(page.getByText('Typed offline, and then some more.')).toBeVisible()
})

test('a long transcript is searched, scrolled and brought back to the audio', { tag: '@nightly' }, async ({ page, account }) => {
  await account.engine('long')
  await upload(page, 'All-day workshop')
  await page.goto(`/editor/${await transcriptId(account, 'All-day workshop')}`)
  const start = page.getByText('Part 1. morning, everyone.')
  await expect(start).toBeVisible()

  // The end isn't on the page until it is asked for.
  const end = page.getByText('Part 20. morning, everyone.')
  await expect(end).toHaveCount(0)
  await page.keyboard.press('ControlOrMeta+f')
  await page.getByRole('textbox', { name: 'Find text' }).fill('Part 20')
  await expect(page.getByTestId('match-summary')).toHaveText(/1 of 1 match/)
  await page.getByTitle('Current match', { exact: true }).click()
  await expect(end).toBeInViewport()
  await expect(start).not.toBeInViewport()

  // The audio is still at the beginning.
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await page.mouse.move(700, 400)
  await page.mouse.wheel(0, -600)
  await page.getByRole('button', { name: 'Sync to audio' }).click()
  await expect(start).toBeInViewport()
})
