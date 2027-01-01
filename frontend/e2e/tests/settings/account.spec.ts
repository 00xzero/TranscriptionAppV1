import type { Page } from '@playwright/test'
import { Account, expect, fillSignIn, prepare, test } from '../../fixtures'

const accountMenu = (page: Page) => page.getByRole('button', { name: 'Account menu' })

async function openAccount(page: Page) {
  await accountMenu(page).click()
  await page.getByRole('menuitem', { name: 'Settings' }).click()
  return page.getByRole('dialog', { name: 'Settings' })
}

test('a changed name shows at once, and is still there after a reload', async ({ page }) => {
  const settings = await openAccount(page)
  await settings.getByRole('button', { name: 'Change name' }).click()
  const naming = page.getByRole('dialog', { name: 'Change name' })
  await naming.getByRole('textbox', { name: 'Name' }).fill('Robin Vale')
  await naming.getByRole('button', { name: 'Save' }).click()
  await expect(naming).toBeHidden()
  await expect(settings.getByText('Robin Vale')).toBeVisible()
  await settings.getByRole('button', { name: 'Close' }).click()
  await expect(accountMenu(page)).toContainText('Robin Vale')
  await page.reload()
  await expect(accountMenu(page)).toContainText('Robin Vale')
})

test('someone who came with Google sees it connected', async ({ signedOut: page }) => {
  await page.goto('/auth')
  await page.getByRole('button', { name: 'Continue with Google' }).click()
  const connected = (await openAccount(page)).getByRole('group', { name: 'Connected accounts' })
  await expect(connected.getByRole('listitem').filter({ hasText: 'Google' })).toContainText('Connected')
  await expect(connected.getByRole('listitem').filter({ hasText: 'Microsoft' })).toContainText('Not connected')
})

test('signing out everywhere signs out the other device too', async ({ signedOut: here, browser }) => {
  // The other device goes on until its token runs out, which is five minutes on real ones.
  const account = await Account.create({ tokenLife: '10s' })
  const context = await browser.newContext()
  await prepare(context)
  const there = await context.newPage()
  for (const page of [here, there]) {
    await page.goto('/auth')
    await fillSignIn(page, account.email, account.password)
    await expect(accountMenu(page)).toContainText(account.email)
  }

  const settings = await openAccount(here)
  const devices = settings.getByRole('list', { name: 'Devices signed in' }).getByRole('listitem')
  await expect(devices).toHaveCount(2)
  await expect(devices.first()).toContainText('This browser')
  await settings.getByRole('button', { name: 'Sign out everywhere' }).click()
  await expect(here).toHaveURL('/auth')
  await there.goto('/projects')
  await expect(there).toHaveURL(/\/auth\?next=/, { timeout: 40_000 })
  await context.close()
})
