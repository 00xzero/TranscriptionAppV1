import { Account, db, expect, fillSignIn, signIn, test } from '../../fixtures'

test('a wrong password, then the right one, lands on the page first asked for', async ({ signedOut: page, account }) => {
  await page.goto('/projects')
  await expect(page).toHaveURL(/\/auth\?next=/)

  await fillSignIn(page, account.email, 'not-the-password')
  await expect(page.getByText("That email and password don't match.")).toBeVisible()

  await page.getByLabel('Password', { exact: true }).fill(account.password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).toHaveURL('/projects')
  await expect(page.getByRole('button', { name: 'Account menu' })).toContainText(account.email)
})

test('a WorkOS outage never signs anyone out', async ({ signedOut: page }) => {
  // A session that has to be renewed on the next page load.
  const account = await Account.create({ tokenLife: '2s' })
  await signIn(page, account)

  await account.sessions('down')
  await expect(async () => {
    await page.goto('/projects')
    await expect(page.getByText("Can't reach sign-in right now — trying again.")).toBeVisible({ timeout: 1000 })
  }).toPass()

  await account.sessions('ok')
  await expect(page.getByRole('button', { name: 'Account menu' })).toContainText(account.email)
  await expect(page).toHaveURL('/projects')
})

test('signing out in one tab covers the other', async ({ page, context }) => {
  const second = await context.newPage()
  await second.goto('/projects')
  await expect(second.getByRole('button', { name: 'Account menu' })).toContainText('@example.test')

  await page.getByRole('button', { name: 'Account menu' }).click()
  await page.getByRole('menuitem', { name: 'Sign out' }).click()
  await expect(page).toHaveURL('/auth')

  await expect(second.getByRole('button', { name: 'Sign in' })).toBeVisible()
  await expect(second.getByRole('navigation', { name: 'Main' })).toBeHidden()
})

test('a sign-in whose account is gone says so, and signing in again starts a new one', async ({ page, account }) => {
  const gone = await account.id()
  // Only its own row goes, so that the same person can sign in again at once.
  await db.from('app_users').update({ workos_user_id: `${account.workosId}_gone` }).eq('id', gone).throwOnError()

  await page.goto('/projects')
  const cover = page.getByRole('alertdialog', { name: "We couldn't find your account" })
  await expect(cover).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeHidden()

  await cover.getByRole('button', { name: 'Sign in again' }).click()
  await expect(page).toHaveURL('/auth')
  await signIn(page, account)
  await expect(cover).toBeHidden()
  expect(await account.id()).not.toBe(gone)
})
