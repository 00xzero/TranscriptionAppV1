/** Two-step verification: turning it on and off in Settings, and the code asked for at sign-in. */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { expect, fillSignIn, inbox, signIn, test } from '../../fixtures'
import { stepNow, totp } from '../../stack/totp.mjs'

const accountMenu = (page: Page) => page.getByRole('button', { name: 'Account menu' })
const WRONG = "That code didn't work. Wait for a new one in your app, then try again."
const asksForCode = (page: Page) => expect(page.getByRole('heading', { name: 'One more step.' })).toBeVisible()

/** Someone's authenticator app. WorkOS takes a code once, and the ones just before and after it, so nobody waits here. */
class Phone {
  private last = 0
  constructor(private readonly key: string) {}
  code() {
    this.last = Math.max(stepNow() - 1, this.last + 1)
    return totp(this.key, this.last)
  }
  wrongCode() {
    const right = [-3, -2, -1, 0, 1, 2, 3].map((steps) => totp(this.key, stepNow() + steps))
    return ['000000', '111111', '222222', '333333', '444444', '555555', '666666', '777777'].find((code) => !right.includes(code))!
  }
}

/** Typed into six boxes, at a quick typist's speed. */
async function enterCode(page: Page, code: string) {
  await page.getByLabel('Character 1 of 6').click()
  await page.keyboard.type(code, { delay: 30 })
}

async function openTwoStep(page: Page) {
  await accountMenu(page).click()
  await page.getByRole('menuitem', { name: 'Settings' }).click()
  return page.getByRole('dialog', { name: 'Settings' }).getByRole('group', { name: 'Two-step verification', exact: true })
}

/** As far as the first code: the boxes wait for it, and the phone has the key. */
async function setUp(page: Page) {
  const row = await openTwoStep(page)
  await row.getByRole('button', { name: 'Turn on' }).click()
  const setup = row.getByRole('region', { name: 'Turn on two-step verification' })
  await expect(setup.getByRole('link', { name: /^Google Authenticator for iPhone/ })).toBeVisible()
  await setup.getByRole('button', { name: 'Next' }).click()
  await expect(setup.getByRole('img', { name: /QR code/ })).toBeVisible()
  const key = (await setup.getByText(/^([A-Z2-7]{4} ?){8}$/).innerText()).replace(/\s/g, '')
  await setup.getByRole('button', { name: 'Next' }).click()
  await expect(page.getByLabel('Character 1 of 6')).toBeFocused()
  return { row, setup, phone: new Phone(key) }
}

async function turnOn(page: Page) {
  const { row, setup, phone } = await setUp(page)
  await enterCode(page, phone.code())
  await expect(setup).toBeHidden()
  await expect(row.getByText('On', { exact: true })).toBeVisible()
  await expect(row.getByRole('button', { name: 'Turn off' })).toBeFocused()
  await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Close' }).click()
  return phone
}

async function signOut(page: Page) {
  await accountMenu(page).click()
  await page.getByRole('menuitem', { name: 'Sign out' }).click()
  await expect(page).toHaveURL('/auth')
}

test('once on, signing in takes a code from the app, until it is turned off', async ({ page, account }) => {
  const phone = await turnOn(page)
  await signOut(page)

  await page.goto('/auth?next=%2Fprojects')
  await fillSignIn(page, account.email, account.password)
  await asksForCode(page)
  // Nobody is signed in on the password alone.
  const tab = await page.context().newPage()
  await tab.goto('/projects')
  await expect(tab).toHaveURL(/\/auth\?next=/)
  await tab.close()

  await enterCode(page, phone.wrongCode())
  await expect(page.getByText(WRONG)).toBeVisible()
  await expect(page.getByLabel('Character 1 of 6')).toBeFocused()
  // A lost phone and back, and a refresh, keep the sign-in.
  await page.getByRole('button', { name: "I've lost my phone" }).click()
  await expect(page.getByRole('heading', { name: 'Lost your phone?' })).toBeVisible()
  await page.reload()
  await asksForCode(page)
  await enterCode(page, phone.code())
  await expect(page).toHaveURL('/projects')
  await expect(accountMenu(page)).toContainText(account.email)

  const row = await openTwoStep(page)
  await row.getByRole('button', { name: 'Turn off' }).click()
  const asking = row.getByRole('region', { name: 'Turn off two-step verification' })
  await enterCode(page, phone.wrongCode())
  await asking.getByRole('button', { name: 'Turn off' }).click()
  await expect(asking.getByText(WRONG)).toBeVisible()
  await enterCode(page, phone.code())
  await asking.getByRole('button', { name: 'Turn off' }).click()
  await expect(asking).toBeHidden()
  await expect(row.getByRole('button', { name: 'Turn on' })).toBeVisible()
  await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Close' }).click()
  await signOut(page)
  await signIn(page, account)
})

test('after three wrong codes even the right one starts again', async ({ page, account }) => {
  const phone = await turnOn(page)
  await signOut(page)
  await page.goto('/auth')
  await fillSignIn(page, account.email, account.password)
  await asksForCode(page)
  for (let tries = 0; tries < 3; tries++) {
    const answered = page.waitForResponse((response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/auth')
    await enterCode(page, phone.wrongCode())
    await answered
    await expect(page.getByLabel('Character 1 of 6')).toBeFocused()
    await expect(page.getByText(WRONG)).toBeVisible()
  }
  await enterCode(page, phone.code())
  await expect(page.getByText('Too many wrong codes. Sign in again.')).toBeVisible()
  await expect(page).toHaveURL('/auth')

  await fillSignIn(page, account.email, account.password)
  await asksForCode(page)
  await enterCode(page, phone.code())
  await expect(accountMenu(page)).toContainText(account.email)
})

test('a reset link changes the password and still asks for the code', async ({ page, account }) => {
  const phone = await turnOn(page)
  await signOut(page)
  await page.getByLabel('Email').fill(account.email)
  await page.getByRole('button', { name: 'Continue with email' }).click()
  await page.getByRole('button', { name: 'Forgot password?' }).click()
  await page.getByRole('button', { name: 'Send reset link' }).click()
  await expect(page.getByText(/^If there's an account for that email/)).toBeVisible()
  await page.goto(`/auth/reset-password?token=${(await inbox(account.email)).resetToken}`)
  await page.getByLabel('New password').fill(randomUUID())
  await page.getByRole('button', { name: 'Save and sign in' }).click()
  await asksForCode(page)
  await expect(page.getByText('Your new password is saved.')).toBeVisible()
  await enterCode(page, phone.code())
  await expect(accountMenu(page)).toContainText(account.email)
})

test('someone who comes with Google is asked too', async ({ signedOut: page }) => {
  const withGoogle = async () => {
    await page.goto('/projects')
    await page.getByRole('button', { name: 'Continue with Google' }).click()
  }
  await withGoogle()
  const phone = await turnOn(page)
  await signOut(page)
  await withGoogle()
  await asksForCode(page)
  await enterCode(page, phone.code())
  await expect(page).toHaveURL('/projects')
})

test('finishing a set-up never turns it on for whoever signed in meanwhile', async ({ page: old, context, other }) => {
  // The first code is held on its way until someone else has signed in.
  let send = () => {}
  const held = new Promise<void>((resolve) => { send = resolve })
  await context.route('**/api/account/two-step/confirm', async (route) => {
    await held
    await route.continue()
  })
  const { phone } = await setUp(old)
  await enterCode(old, phone.code())

  const tab = await context.newPage()
  await tab.goto('/')
  await signOut(tab)
  await signIn(tab, other)
  await expect(old.getByRole('alertdialog', { name: "You've signed in to another account" })).toBeVisible()
  const answer = old.waitForResponse('**/api/account/two-step/confirm')
  send()
  expect((await answer).status()).toBe(409)
  await expect((await openTwoStep(tab)).getByRole('button', { name: 'Turn on' })).toBeEnabled()
  await tab.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Close' }).click()
  await signOut(tab)
  await signIn(tab, other)
})
