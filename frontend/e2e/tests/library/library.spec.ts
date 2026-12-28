import JSZip from 'jszip'
import { db, expect, test, type Account } from '../../fixtures'
import { contentOf, FIRST_LINE, moveTranscript, newProject, storedFiles, transcriptId, transcriptRow, upload } from '../../steps'
import type { Page } from '@playwright/test'

async function deleteFromList(page: Page, title: string) {
  await page.goto('/transcripts')
  await page.getByRole('button', { name: `More options for ${title}` }).click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  const question = page.getByRole('alertdialog', { name: `Delete “${title}”?` })
  await question.getByRole('button', { name: 'Delete' }).click()
  // It closes at once, and the row stays until the delete is confirmed.
  await expect(question).toBeHidden()
  await expect(transcriptRow(page, title)).toHaveCount(0)
}

/** Ticks these in All Transcripts, in this order, and confirms deleting them. */
async function deleteTicked(page: Page, ...titles: string[]) {
  await page.goto('/transcripts')
  for (const title of titles) await page.getByRole('checkbox', { name: `Select ${title}` }).check()
  await page.getByRole('region', { name: 'Selected transcripts' }).getByRole('button', { name: 'Delete' }).click()
  const question = page.getByRole('alertdialog', { name: `Delete ${titles.length} transcripts?` })
  await expect(question.getByRole('listitem')).toHaveCount(titles.length)
  await question.getByRole('button', { name: 'Delete' }).click()
  await expect(question).toBeHidden()
}

const storedTitles = async (account: Account) =>
  (await db.from('transcripts').select('title').eq('user_id', await account.id()).order('title')).data?.map(({ title }) => title)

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

test('several are deleted from page to page, one whose answer is lost included', async ({ page, account }) => {
  const titles = ['Harbour at dusk', 'Site visit', 'Weekly catch-up']
  for (const title of titles) await upload(page, title)
  for (const title of titles) await transcriptId(account, title)
  await expect.poll(() => storedFiles(account)).toHaveLength(9)

  // The server deletes the first, and the connection drops before it can say so.
  let lost = false
  let answer!: () => void
  const held = new Promise<void>((resolve) => { answer = resolve })
  await page.route('**/api/transcripts/*/delete', async (route) => {
    if (!lost) {
      lost = true
      await route.fetch()
      await route.abort('connectionreset')
    } else {
      await held
      await route.continue()
    }
  })
  await deleteTicked(page, ...titles)
  const notice = page.getByRole('group', { name: 'Deleting' })
  await expect(notice).toContainText('No answer yet. Trying again…')
  await expect(transcriptRow(page, 'Site visit')).toContainText('Deleting…')
  await page.getByRole('link', { name: 'People', exact: true }).click()
  await expect(page).toHaveURL(/\/people/)
  await expect(notice).toContainText('1 of 3')
  answer()
  await expect(page.getByText('Deleted 3 transcripts', { exact: true })).toBeVisible()
  await expect(notice).toBeHidden()
  expect(await storedTitles(account)).toEqual([])
  expect(await storedFiles(account)).toEqual([])
})

test('signing out in another tab stops deleting, and keeps those not started', async ({ page, account, context }) => {
  await upload(page, 'Harbour at dusk')
  await upload(page, 'Weekly catch-up')
  await transcriptId(account, 'Harbour at dusk')
  await transcriptId(account, 'Weekly catch-up')
  const second = await context.newPage()
  await second.goto('/transcripts')

  let asked = 0
  let answer!: () => void
  const held = new Promise<void>((resolve) => { answer = resolve })
  await page.route('**/api/transcripts/*/delete', async (route) => {
    asked += 1
    const response = await route.fetch()
    await held
    await route.fulfill({ response })
  })
  await deleteTicked(page, 'Harbour at dusk', 'Weekly catch-up')
  await expect.poll(() => storedTitles(account)).toHaveLength(1)
  await second.getByRole('button', { name: 'Account menu' }).click()
  await second.getByRole('menuitem', { name: 'Sign out' }).click()
  await expect(second).toHaveURL('/auth')
  // Seen while the first is still unanswered, so that its account isn't what stops the second.
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
  await expect(page.getByRole('group', { name: 'Deleting' })).toBeHidden()
  const answered = page.waitForResponse('**/api/transcripts/*/delete')
  answer()
  await answered
  await expect(page.getByText(/^Deleted/)).toHaveCount(0)
  expect(asked).toBe(1)
  expect(await storedTitles(account)).toHaveLength(1)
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

test('several ticked transcripts move together, and Undo sends each back to its own project', async ({ page, account }) => {
  await newProject(page, 'Fieldwork')
  await newProject(page, 'Finished')
  await page.goto('/')
  await upload(page, 'Harbour at dusk')
  await upload(page, 'Weekly catch-up')
  await transcriptId(account, 'Harbour at dusk')
  await transcriptId(account, 'Weekly catch-up')
  await page.goto('/transcripts')
  await moveTranscript(page, 'Harbour at dusk', 'Fieldwork')

  const owner = await account.id()
  const stored = async () => {
    const { data } = await db.from('transcripts').select('title, projects(name)').eq('user_id', owner).order('title')
    return data?.map((row) => [row.title, row.projects?.name ?? 'Unfiled'])
  }
  await expect.poll(stored).toEqual([['Harbour at dusk', 'Fieldwork'], ['Weekly catch-up', 'Unfiled']])

  await page.getByRole('checkbox', { name: 'Select Harbour at dusk' }).check()
  await page.getByRole('textbox', { name: 'Search transcripts' }).fill('weekly')
  await page.getByRole('checkbox', { name: 'Select all 1 shown' }).check()
  const bar = page.getByRole('region', { name: 'Selected transcripts' })
  await expect(bar).toContainText('2 selected')
  await expect(bar).toContainText('1 not shown')
  await bar.getByRole('button', { name: 'Move' }).click()
  const dialog = page.getByRole('dialog', { name: 'Move 2 transcripts' })
  await expect(dialog.getByRole('listitem').filter({ hasText: 'Harbour at dusk' })).toContainText('Not shown')
  await dialog.getByRole('treeitem', { name: 'Finished' }).click()
  await dialog.getByRole('button', { name: 'Move', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(bar).toBeHidden()
  expect(await stored()).toEqual([['Harbour at dusk', 'Finished'], ['Weekly catch-up', 'Finished']])

  await page.locator('li', { hasText: 'Moved 2 transcripts to Finished' }).getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByText('Moved 2 transcripts back', { exact: true })).toBeVisible()
  expect(await stored()).toEqual([['Harbour at dusk', 'Fieldwork'], ['Weekly catch-up', 'Unfiled']])
})

test('two ticked in Unfiled move to a project together, and are exported from it as one ZIP', async ({ page, account }) => {
  await newProject(page, 'Fieldwork')
  await page.goto('/')
  // The same title twice: their files would have the same name.
  await upload(page, 'Harbour at dusk')
  await upload(page, 'Harbour at dusk')
  const owner = await account.id()
  await expect.poll(async () => {
    const { data } = await db.from('transcripts').select('status').eq('user_id', owner)
    return data?.map(({ status }) => status)
  }, { timeout: 30_000 }).toEqual(['completed', 'completed'])
  await page.goto('/unfiled')
  // With Shift, which also shows how the keyboard reaches the bar: that must not move the buttons as one is pressed.
  await page.getByRole('checkbox', { name: 'Select Harbour at dusk' }).first().click()
  await page.getByRole('checkbox', { name: 'Select Harbour at dusk' }).last().click({ modifiers: ['Shift'] })
  const bar = page.getByRole('region', { name: 'Selected transcripts' })
  await expect(bar).toContainText('2 selected')
  await bar.getByRole('button', { name: 'Move' }).click()
  const moving = page.getByRole('dialog', { name: 'Move 2 transcripts' })
  await moving.getByRole('treeitem', { name: 'Fieldwork' }).click()
  await moving.getByRole('button', { name: 'Move', exact: true }).click()
  await page.locator('li', { hasText: 'Moved 2 transcripts to Fieldwork' }).getByRole('link', { name: 'Open Fieldwork' }).click()
  await expect(page).toHaveURL(/\/projects\//)

  await page.getByRole('checkbox', { name: 'Select all 2 shown' }).check()
  await bar.getByRole('button', { name: 'Export' }).click()
  const dialog = page.getByRole('dialog', { name: 'Export 2 transcripts' })
  await dialog.getByRole('radio', { name: 'TXT' }).click()
  const downloading = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Export' }).click()
  const zip = await downloading
  expect(zip.suggestedFilename()).toMatch(/^Transcripts_TXT_.*\.zip$/)
  const { files } = await JSZip.loadAsync(await contentOf(zip))
  const [first, second, ...rest] = Object.values(files)
  expect(rest).toEqual([])
  expect(first.name).toMatch(/^Harbour_at_dusk_TXT_[\d-]+\.txt$/)
  expect(second.name).toBe(first.name.replace('.txt', ' (2).txt'))
  for (const file of [first, second]) expect(await file.async('string')).toContain(FIRST_LINE)
  await expect(dialog).toBeHidden()
  await expect(bar).toBeHidden()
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

test('on a phone, a long recording leaves its project’s name to be read and pressed', async ({ page, account }) => {
  const user_id = await account.id()
  const { data: projects } = await db.from('projects').insert(['Listening Tests', 'Studio'].map((name) => ({ user_id, name }))).select('id, name')
  const { error } = await db.from('transcripts').insert(projects!.flatMap(({ id, name }) => [
    // As wide as a date gets, whatever day this runs.
    { user_id, project_id: id, title: `Long, ${name}`, status: 'completed', duration_seconds: 4320, meeting_date: '2026-05-28' },
    { user_id, project_id: id, title: `Short, ${name}`, status: 'completed', duration_seconds: 60, meeting_date: '2026-05-28' },
  ]))
  expect(error).toBeNull()

  const seen = (title: string, text: string) => transcriptRow(page, title).locator('a, span').filter({ hasText: new RegExp(`^·?${text}$`) }).last()
  await page.setViewportSize({ width: 320, height: 700 })
  await page.goto('/transcripts')
  await expect(seen('Long, Studio', '1 hr 12 mins')).toBeAttached()
  await page.evaluate(() => document.fonts.ready)
  // Each stays on the line, whole or shortened, and tabbing to one moves nothing.
  for (const width of [320, 360]) {
    await page.setViewportSize({ width, height: 700 })
    for (const name of ['Listening Tests', 'Studio']) {
      for (const title of [`Long, ${name}`, `Short, ${name}`]) {
        const link = seen(title, name)
        await link.focus()
        await expect(link, `${title} at ${width}`).toBeInViewport({ ratio: 1 })
        // At 320px a scrollbar that takes its own room, as on Linux, leaves a name only its “…”.
        if (width === 360) expect((await link.boundingBox())!.width, title).toBeGreaterThan(34)
        await expect(seen(title, 'May 28, 2026')).toBeInViewport({ ratio: 1 })
      }
    }
    await expect(seen('Long, Studio', '1 hr 12 mins')).not.toBeInViewport()
  }
  await seen('Long, Listening Tests', 'Listening Tests').click()
  await expect(page.getByRole('heading', { level: 1, name: 'Listening Tests' })).toBeVisible()

  // With room for all three. Not a tight fit: a scrollbar takes 15px of this on Linux.
  await page.goBack()
  await page.setViewportSize({ width: 420, height: 700 })
  await expect(seen('Short, Studio', '1 min')).toBeInViewport({ ratio: 1 })
})

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true })

  test('columns keep their order, the tap that closes a menu opens nothing, and one beside a title ticks its row', { tag: '@full' }, async ({ page, account }) => {
    await page.goto('/')
    await upload(page, 'Interview one')
    await transcriptId(account, 'Interview one')
    await page.goto('/transcripts')
    const headings = page.getByRole('columnheader', { includeHidden: true })
    await expect(headings).toHaveText(['', 'Transcript', 'Date', 'Project', 'Duration', 'Tags', 'Actions'])
    const title = await transcriptRow(page, 'Interview one').getByRole('link').boundingBox()

    await page.getByRole('button', { name: 'Columns' }).tap()
    const tags = page.getByRole('menuitemcheckbox', { name: /^Tags/ })
    await tags.focus()
    await page.keyboard.press('Alt+ArrowUp')
    await expect(headings).toHaveText(['', 'Transcript', 'Date', 'Project', 'Tags', 'Duration', 'Actions'])
    await page.keyboard.press('Alt+ArrowUp')
    await expect(headings).toHaveText(['', 'Transcript', 'Date', 'Tags', 'Project', 'Duration', 'Actions'])
    await expect(tags).toBeFocused()

    await page.touchscreen.tap(title!.x + 20, title!.y + title!.height / 2)
    await expect(page.getByRole('menu')).toHaveCount(0)
    await page.reload()
    await expect(page).toHaveURL('/transcripts')
    await expect(headings).toHaveText(['', 'Transcript', 'Date', 'Tags', 'Project', 'Duration', 'Actions'])
    // Well off the little box, but still in its cell.
    const box = page.getByRole('checkbox', { name: 'Select Interview one' })
    const cell = await box.boundingBox()
    await page.touchscreen.tap(cell!.x + cell!.width - 4, cell!.y + 4)
    await expect(box).toBeChecked()
    await expect(page).toHaveURL('/transcripts')
    await page.touchscreen.tap(title!.x + 20, title!.y + title!.height / 2)
    await expect(page).toHaveURL(/\/editor\//)
    // Opening one clears the ticks.
    await page.goBack()
    await expect(box).not.toBeChecked()
  })
})
