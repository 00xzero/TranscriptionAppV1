import type { Page } from '@playwright/test'
import { Account, db, expect, fillSignIn, inbox, signIn, test } from '../../fixtures'
import { openNewTranscript, storedFiles } from '../../steps'

const accountMenu = (page: Page) => page.getByRole('button', { name: 'Account menu' })

async function openAccount(page: Page) {
  await accountMenu(page).click()
  await page.getByRole('menuitem', { name: 'Settings' }).click()
  return page.getByRole('dialog', { name: 'Settings' })
}

test('a changed name shows at once, and is still there after a reload', async ({ page }) => {
  const settings = await openAccount(page)
  await settings.getByRole('button', { name: 'Change name' }).click()
  const naming = settings.getByRole('group', { name: 'Name', exact: true })
  await naming.getByRole('textbox', { name: 'Name' }).fill('Robin Vale')
  await naming.getByRole('button', { name: 'Save' }).click()
  await expect(naming.getByRole('textbox')).toBeHidden()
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

/** Settings, Delete account, and its own email typed to confirm. Not yet pressed. */
async function askToDelete(page: Page, email: string) {
  const settings = await openAccount(page)
  await settings.getByRole('button', { name: 'Delete account' }).click()
  const asking = page.getByRole('alertdialog', { name: 'Delete your account?' })
  await asking.getByRole('textbox').fill(email)
  return asking.getByRole('button', { name: 'Delete account' })
}

test('a deleted account loses everything, and the same email starts an empty one', async ({ page, account }) => {
  await openNewTranscript(page, account, 'Private notes')
  await expect.poll(() => storedFiles(account)).toHaveLength(3)
  const old = await account.id()
  const owned = async () => {
    const { data } = await db.from('transcripts').select('id').eq('user_id', old)
    return data
  }

  await (await askToDelete(page, account.email)).click()
  await expect(page).toHaveURL('/auth?notice=account_deleted')
  await expect(page.getByText('Your account has been deleted.')).toBeVisible()
  await expect.poll(owned, { timeout: 30_000 }).toEqual([])
  await expect.poll(() => storedFiles(account), { timeout: 30_000 }).toEqual([])
  // Once WorkOS has let go of them too, the address is free.
  await expect.poll(async () => (await inbox(account.email)).code, { timeout: 30_000 }).toBeUndefined()

  await page.goto('/auth')
  await page.getByRole('button', { name: 'Create an account' }).click()
  await page.getByLabel('Email').fill(account.email)
  await page.getByRole('button', { name: 'Continue with email' }).click()
  await page.getByLabel('Password', { exact: true }).fill(account.password)
  await page.getByRole('button', { name: 'Create account' }).click()
  await page.getByLabel('Character 1 of 6').click()
  await page.keyboard.type((await inbox(account.email)).code!, { delay: 60 })
  await expect(accountMenu(page)).toContainText(account.email)
  await expect(page.getByRole('heading', { name: 'A page waiting for a voice' })).toBeVisible()
})

test('deleting an account leaves whoever signs in meanwhile signed in', async ({ page: old, context, account, other }) => {
  // The answer is held until someone else has signed in.
  let answer = () => {}
  const held = new Promise<void>((resolve) => { answer = resolve })
  await context.route('**/api/account/delete', async (route) => {
    const response = await route.fetch()
    await held
    await route.fulfill({ response })
  })
  const signOuts: string[] = []
  old.on('request', (request) => { if (request.url().endsWith('/auth/sign-out')) signOuts.push(request.url()) })
  const settings = `settings:${await account.id()}`
  const confirm = await askToDelete(old, account.email)
  await old.evaluate((key) => localStorage.setItem(key, '{}'), settings)
  await confirm.click()
  await expect(old.getByRole('button', { name: 'Deleting…' })).toBeVisible()

  const tab = await context.newPage()
  // As on any other device: the session is still there, and the account is not.
  await tab.goto('/')
  await tab.getByRole('button', { name: 'Sign in again' }).click()
  await expect(tab).toHaveURL('/auth')
  await signIn(tab, other)
  await expect(old.getByRole('alertdialog', { name: "You've signed in to another account" })).toBeVisible()

  answer()
  // The old tab forgets the account's settings once it has the answer, right before it would sign out.
  await expect.poll(() => old.evaluate((key) => localStorage.getItem(key), settings)).toBeNull()
  await tab.goto('/projects')
  await expect(accountMenu(tab)).toContainText(other.email)
  expect(signOuts).toEqual([])
  await expect(old.getByRole('alertdialog', { name: "You've signed in to another account" })).toBeVisible()
})
