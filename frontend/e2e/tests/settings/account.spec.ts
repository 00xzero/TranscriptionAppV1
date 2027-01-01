import type { Page } from '@playwright/test'
import { Account, expect, fillSignIn, signIn, test } from '../../fixtures'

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

test('signing out everywhere signs out the other device too', async ({ signedOut: here, context }) => {
  // The other device goes on until its token runs out, which is five minutes on real ones.
  const account = await Account.create({ tokenLife: '10s' })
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
})

test('signing out everywhere leaves whoever signs in meanwhile signed in', async ({ page: old, context, other }) => {
  // The answer is held until someone else has signed in.
  let answer = () => {}
  const held = new Promise<void>((resolve) => { answer = resolve })
  await context.route('**/api/account/sign-out-others', async (route) => {
    const response = await route.fetch()
    await held
    await route.fulfill({ response })
  })
  const settings = await openAccount(old)
  await settings.getByRole('button', { name: 'Sign out everywhere' }).click()
  await expect(old.getByText('Signing out everywhere…', { exact: true })).toBeVisible()

  const tab = await context.newPage()
  await tab.goto('/')
  await accountMenu(tab).click()
  await tab.getByRole('menuitem', { name: 'Sign out' }).click()
  await expect(tab).toHaveURL('/auth')
  await signIn(tab, other)
  await expect(old.getByRole('alertdialog', { name: "You've signed in to another account" })).toBeVisible()

  const answered = old.waitForEvent('requestfinished', (request) => request.url().endsWith('/sign-out-others'))
  answer()
  await answered
  // Long enough for the old tab to have left, if it were going to.
  await old.waitForTimeout(1_000)
  await expect(old.getByRole('alertdialog', { name: "You've signed in to another account" })).toBeVisible()
  await tab.goto('/projects')
  await expect(tab).toHaveURL('/projects')
  await expect(accountMenu(tab)).toContainText(other.email)
})
