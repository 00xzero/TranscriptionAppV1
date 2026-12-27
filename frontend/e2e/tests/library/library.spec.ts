import { db, expect, test } from '../../fixtures'
import { moveTranscript, newProject, storedFiles, transcriptId, transcriptRow, upload } from '../../steps'
import type { Page } from '@playwright/test'

async function deleteFromList(page: Page, title: string) {
  await page.goto('/transcripts')
  await page.getByRole('button', { name: `More options for ${title}` }).click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  const question = page.getByRole('alertdialog', { name: `Delete "${title}"?` })
  await question.getByRole('button', { name: 'Delete' }).click()
  // It covers the list until the delete is done, and a covered row can't be found by role.
  await expect(question).toBeHidden()
  await expect(transcriptRow(page, title)).toHaveCount(0)
}

test('deleting a transcript removes it and its files', async ({ page, account }) => {
  await upload(page, 'Old notes')
  await upload(page, 'Kept notes')
  const id = await transcriptId(account, 'Old notes')
  await transcriptId(account, 'Kept notes')
  await expect.poll(() => storedFiles(account)).toHaveLength(6)

  await deleteFromList(page, 'Old notes')
  await expect(transcriptRow(page, 'Kept notes')).toBeVisible()
  const files = await storedFiles(account)
  expect(files).toHaveLength(3)
  expect(files.filter((file) => file.includes(id))).toEqual([])
  for (const table of ['jobs', 'segments'] as const) {
    expect((await db.from(table).select('id').eq('transcript_id', id)).data, table).toEqual([])
  }
})

test('deleting a project deletes what is in it, files included', async ({ page, account }) => {
  await newProject(page, 'Finished client')
  await page.goto('/')
  await upload(page, 'Client call')
  const id = await transcriptId(account, 'Client call')
  await expect.poll(() => storedFiles(account)).toHaveLength(3)
  await page.goto('/transcripts')
  await moveTranscript(page, 'Client call', 'Finished client')

  await page.goto('/projects')
  await page.getByRole('button', { name: 'More options for Finished client' }).click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  const dialog = page.getByRole('alertdialog', { name: 'Delete “Finished client”?' })
  await expect(dialog).toContainText('1 transcript')
  await dialog.getByRole('button', { name: 'Delete Project' }).click()
  await expect(dialog).toBeHidden()

  await expect(page.getByText('Finished client')).toHaveCount(0)
  expect(await storedFiles(account)).toEqual([])
  expect((await db.from('transcripts').select('id').eq('id', id)).data).toEqual([])
})

test('a moved and tagged transcript is found by its tag, and another tab follows', async ({ page, account, context }) => {
  await newProject(page, 'Research')
  await page.goto('/')
  await upload(page, 'Interview one')
  await upload(page, 'Interview two')
  await transcriptId(account, 'Interview one')
  await transcriptId(account, 'Interview two')

  const second = await context.newPage()
  await second.goto('/')
  const seen = transcriptRow(second, 'Interview one')
  await expect(seen).toContainText('Unfiled')

  await page.goto('/transcripts')
  await moveTranscript(page, 'Interview one', 'Research')
  await page.getByRole('button', { name: 'More options for Interview one' }).click()
  await page.getByRole('menuitem', { name: 'Tags…' }).click()
  await page.getByRole('combobox', { name: 'Search or create a tag' }).fill('follow-up')
  await page.getByRole('option', { name: 'Create follow-up' }).click()
  await expect(page.getByRole('button', { name: 'Remove follow-up' })).toBeVisible()

  // The second tab was never touched.
  await expect(seen).toContainText('Research')
  await second.goto('/transcripts')
  await second.getByRole('button', { name: 'Filter' }).click()
  await second.getByRole('menuitem', { name: 'Tag' }).click()
  await second.getByRole('menuitemcheckbox', { name: 'follow-up 1' }).click()
  await second.keyboard.press('Escape')
  await expect(transcriptRow(second, 'Interview one')).toBeVisible()
  await expect(transcriptRow(second, 'Interview two')).toHaveCount(0)
})

test('changing something another tab has deleted says what is gone', { tag: '@full' }, async ({ page, account, context }) => {
  await newProject(page, 'Short lived')
  await page.goto('/')
  await upload(page, 'Old call')
  await transcriptId(account, 'Old call')

  const renaming = await context.newPage()
  await renaming.goto('/projects')
  await renaming.getByRole('button', { name: 'More options for Short lived' }).click()
  await renaming.getByRole('menuitem', { name: 'Rename' }).click()
  const rename = renaming.getByRole('dialog', { name: 'Rename Project' })
  await rename.getByRole('textbox', { name: 'Project name' }).fill('Longer lived')

  const moving = await context.newPage()
  await moving.goto('/transcripts')
  await moving.getByRole('button', { name: 'More options for Old call' }).click()
  await moving.getByRole('menuitem', { name: 'Move to Project…' }).click()
  const move = moving.getByRole('dialog', { name: 'Move “Old call”' })
  await move.getByRole('treeitem', { name: 'Short lived' }).click()

  await deleteFromList(page, 'Old call')
  await move.getByRole('button', { name: 'Move', exact: true }).click()
  await expect(move.getByText('That transcript no longer exists.')).toBeVisible()

  await page.goto('/projects')
  await page.getByRole('button', { name: 'More options for Short lived' }).click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await page.getByRole('button', { name: 'Delete Project' }).click()
  await expect(page.getByText('Short lived', { exact: true })).toHaveCount(0)
  await rename.getByRole('button', { name: 'Rename' }).click()
  await expect(rename.getByText('That project no longer exists.')).toBeVisible()
})

test('a list left open follows what another tab adds, renames and deletes', { tag: '@full' }, async ({ page, account, context }) => {
  const second = await context.newPage()
  await second.goto('/transcripts')
  await upload(page, 'Draft name')
  await expect(transcriptRow(second, 'Draft name')).toBeVisible()
  const id = await transcriptId(account, 'Draft name')

  await page.goto(`/editor/${id}`)
  await page.getByRole('button', { name: 'Draft name', exact: true }).last().click()
  const title = page.getByRole('textbox', { name: /title/i })
  await title.fill('Final name')
  await title.press('Enter')
  await expect(transcriptRow(second, 'Final name')).toBeVisible()
  await expect(second.getByText('Draft name')).toHaveCount(0)

  await deleteFromList(page, 'Final name')
  await expect(second.getByText('Final name')).toHaveCount(0)
})

test('a project delete whose answer is lost can be finished by trying again', async ({ page, account }) => {
  await newProject(page, 'Half gone')
  await page.goto('/')
  await upload(page, 'Inside it')
  await transcriptId(account, 'Inside it')
  await expect.poll(() => storedFiles(account)).toHaveLength(3)
  await page.goto('/transcripts')
  await moveTranscript(page, 'Inside it', 'Half gone')

  // The server does the work, and the connection drops before it can say so.
  const DELETE = '**/api/projects/*/delete'
  await page.route(DELETE, async (route) => {
    await route.fetch()
    await route.abort('connectionreset')
  })
  await page.goto('/projects')
  await page.getByRole('button', { name: 'More options for Half gone' }).click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  const dialog = page.getByRole('alertdialog', { name: 'Delete “Half gone”?' })
  await dialog.getByRole('button', { name: 'Delete Project' }).click()
  await expect(dialog.getByRole('button', { name: 'Retry Delete' })).toBeEnabled()

  await page.unroute(DELETE)
  await dialog.getByRole('button', { name: 'Retry Delete' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText('Half gone')).toHaveCount(0)
  expect(await storedFiles(account)).toEqual([])
})

test('a long name never covers the buttons beside it', { tag: '@full' }, async ({ page, account }) => {
  // One unbroken word, as a file's name often is.
  const title = 'Recording_'.repeat(12)
  await upload(page, title)
  await transcriptId(account, title)
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 })
    await page.goto('/transcripts')
    const row = transcriptRow(page, title)
    await expect(row.getByRole('link', { name: title })).toBeVisible()
    // Where the letters can be seen, not the box they were given.
    const covered = await row.evaluate((item, name) => {
      const link = [...item.querySelectorAll('a')].find((each) => each.textContent === name)!
      const letters = document.createRange()
      letters.selectNodeContents(link)
      const cut = getComputedStyle(link).overflowX !== 'visible'
      const seen = cut ? link.getBoundingClientRect() : letters.getBoundingClientRect()
      return [...item.querySelectorAll('a, button')].filter((control) => {
        const box = control.getBoundingClientRect()
        return control !== link && seen.right > box.left && seen.left < box.right && seen.bottom > box.top && seen.top < box.bottom
      }).map((control) => control.textContent || control.getAttribute('aria-label'))
    }, title)
    expect(covered, `covered at ${width} pixels wide`).toEqual([])
  }
})

test("on a phone, the sidebar's icon opens the tree, down to a sub-project and to Unfiled", async ({ page }) => {
  await newProject(page, 'Research')
  await page.getByRole('main').getByRole('link', { name: /Research/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Research' })).toBeVisible()
  await page.getByRole('button', { name: 'New Project' }).first().click()
  const naming = page.getByRole('dialog', { name: 'New Project' })
  await naming.getByRole('textbox', { name: 'Project name' }).fill('Interviews')
  await naming.getByRole('button', { name: 'Create' }).click()
  await expect(naming).toBeHidden()

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  const drawer = page.getByRole('dialog', { name: 'Projects' })
  await page.getByRole('button', { name: 'Projects', exact: true }).click()
  await drawer.getByRole('button', { name: 'Expand Research' }).click()
  await drawer.getByRole('link', { name: /^Interviews/ }).click()
  await expect(drawer).toBeHidden()
  await expect(page.getByRole('heading', { level: 1, name: 'Interviews' })).toBeVisible()

  await page.getByRole('button', { name: 'Projects', exact: true }).click()
  await expect(drawer.getByRole('link', { name: /^Interviews/ })).toHaveAttribute('aria-current', 'page')
  await drawer.getByRole('link', { name: /^Unfiled/ }).click()
  await expect(page).toHaveURL('/unfiled')
  await expect(drawer).toBeHidden()
})

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true })

  test('columns keep the order they were given, and the tap that closes a menu opens nothing', { tag: '@full' }, async ({ page, account }) => {
    await page.goto('/')
    await upload(page, 'Interview one')
    await transcriptId(account, 'Interview one')
    await page.goto('/transcripts')
    const headings = page.getByRole('columnheader', { includeHidden: true })
    await expect(headings).toHaveText(['Transcript', 'Date', 'Project', 'Duration', 'Tags', 'Actions'])
    const title = await transcriptRow(page, 'Interview one').getByRole('link').boundingBox()

    await page.getByRole('button', { name: 'Columns' }).tap()
    const tags = page.getByRole('menuitemcheckbox', { name: /^Tags/ })
    await tags.focus()
    await page.keyboard.press('Alt+ArrowUp')
    await expect(headings).toHaveText(['Transcript', 'Date', 'Project', 'Tags', 'Duration', 'Actions'])
    await page.keyboard.press('Alt+ArrowUp')
    await expect(headings).toHaveText(['Transcript', 'Date', 'Tags', 'Project', 'Duration', 'Actions'])
    await expect(tags).toBeFocused()

    await page.touchscreen.tap(title!.x + 20, title!.y + title!.height / 2)
    await expect(page.getByRole('menu')).toHaveCount(0)
    await page.reload()
    await expect(page).toHaveURL('/transcripts')
    await expect(headings).toHaveText(['Transcript', 'Date', 'Tags', 'Project', 'Duration', 'Actions'])
    await page.touchscreen.tap(title!.x + 20, title!.y + title!.height / 2)
    await expect(page).toHaveURL(/\/editor\//)
  })
})
