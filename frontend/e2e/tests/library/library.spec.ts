import { db, expect, test } from '../../fixtures'
import { storedFiles, transcriptId, upload } from '../../steps'
import type { Page } from '@playwright/test'

async function createProject(page: Page, name: string) {
  await page.goto('/projects')
  await page.getByRole('button', { name: 'New Project' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'New Project' })
  await dialog.getByRole('textbox', { name: 'Project name' }).fill(name)
  await dialog.getByRole('button', { name: 'Create' }).click()
  await expect(dialog).toBeHidden()
}

async function moveTo(page: Page, title: string, project: string) {
  await page.getByRole('button', { name: `More options for ${title}` }).click()
  await page.getByRole('menuitem', { name: 'Move to Project…' }).click()
  const dialog = page.getByRole('dialog', { name: `Move “${title}”` })
  await dialog.getByRole('treeitem', { name: project }).click()
  await dialog.getByRole('button', { name: 'Move', exact: true }).click()
  await expect(dialog).toBeHidden()
}

test('deleting a transcript removes it and its files', async ({ page, account }) => {
  await upload(page, 'Old notes')
  await upload(page, 'Kept notes')
  const id = await transcriptId(account, 'Old notes')
  await transcriptId(account, 'Kept notes')
  await expect.poll(() => storedFiles(account)).toHaveLength(6)

  await page.goto('/transcripts')
  await page.getByRole('button', { name: 'More options for Old notes' }).click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await page.getByRole('alertdialog', { name: 'Delete "Old notes"?' }).getByRole('button', { name: 'Delete' }).click()

  await expect(page.getByRole('listitem').filter({ hasText: 'Old notes' })).toHaveCount(0)
  await expect(page.getByRole('listitem').filter({ hasText: 'Kept notes' })).toBeVisible()
  const files = await storedFiles(account)
  expect(files).toHaveLength(3)
  expect(files.filter((file) => file.includes(id))).toEqual([])
  for (const table of ['jobs', 'segments'] as const) {
    expect((await db.from(table).select('id').eq('transcript_id', id)).data, table).toEqual([])
  }
})

test('deleting a project deletes what is in it, files included', async ({ page, account }) => {
  await createProject(page, 'Finished client')
  await page.goto('/')
  await upload(page, 'Client call')
  const id = await transcriptId(account, 'Client call')
  await expect.poll(() => storedFiles(account)).toHaveLength(3)
  await page.goto('/transcripts')
  await moveTo(page, 'Client call', 'Finished client')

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
  await createProject(page, 'Research')
  await page.goto('/')
  await upload(page, 'Interview one')
  await upload(page, 'Interview two')
  await transcriptId(account, 'Interview one')
  await transcriptId(account, 'Interview two')

  const second = await context.newPage()
  await second.goto('/')
  const seen = second.getByRole('link', { name: /Interview one/ })
  await expect(seen).toContainText('Unfiled')

  await page.goto('/transcripts')
  await moveTo(page, 'Interview one', 'Research')
  await page.getByRole('button', { name: 'More options for Interview one' }).click()
  await page.getByRole('menuitem', { name: 'Tags…' }).click()
  await page.getByRole('combobox', { name: 'Search or create a tag' }).fill('follow-up')
  await page.getByRole('option', { name: 'Create follow-up' }).click()
  await expect(page.getByRole('button', { name: 'Remove follow-up' })).toBeVisible()

  // The second tab was never touched.
  await expect(seen).toContainText('Research')
  await second.goto('/transcripts')
  await second.getByRole('group', { name: 'Tags' }).getByRole('button', { name: /^follow-up/ }).click()
  await expect(second.getByRole('listitem').filter({ hasText: 'Interview one' })).toBeVisible()
  await expect(second.getByRole('listitem').filter({ hasText: 'Interview two' })).toHaveCount(0)
})
