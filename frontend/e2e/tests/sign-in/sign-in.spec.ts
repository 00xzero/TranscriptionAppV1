import { Account, expect, fillSignIn, signIn, test } from '../../fixtures'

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
