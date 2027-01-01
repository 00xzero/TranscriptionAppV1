/** Creating an account, codes, Google, Microsoft and a forgotten password. */
import { randomUUID } from 'node:crypto'
import type { Browser, Page } from '@playwright/test'
import { Account, db, expect, fillSignIn, inbox, prepare, test } from '../../fixtures'
import { allowClipboard, FIRST_LINE, openNewTranscript, storedFirstParagraph, typeInFirstParagraph, upload } from '../../steps'

const accountMenu = (page: Page) => page.getByRole('button', { name: 'Account menu' })
/** Typed into six boxes, at a quick typist's speed; the last one sends it. */
const enterCode = async (page: Page, code: string) => {
  await page.getByLabel('Character 1 of 6').click()
  await page.keyboard.type(code, { delay: 60 })
}
/** A busy computer: whatever the page puts off until the next frame happens this much later. */
const lateFrames = (page: Page) => page.evaluate(() => {
  const real = window.requestAnimationFrame.bind(window)
  window.requestAnimationFrame = (callback) => real(() => setTimeout(() => callback(performance.now()), 150))
})
const anotherCode = (code: string) => String((Number(code) - 100000 + 1) % 900000 + 100000)

async function newVisitor(browser: Browser) {
  const context = await browser.newContext()
  await prepare(context)
  return context.newPage()
}

async function signUp(page: Page) {
  const email = `${randomUUID()}@example.test`
  await page.goto('/auth')
  await page.getByRole('button', { name: 'Create an account' }).click()
  await page.getByLabel('Email').fill(email)
  await page.getByRole('button', { name: 'Continue with email' }).click()
  await page.getByLabel('Password', { exact: true }).fill(randomUUID())
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByRole('heading', { name: 'Check your email.' })).toBeVisible()
  return email
}

test('a new account is confirmed by the emailed code, and only the newest one', { tag: '@full' }, async ({ signedOut: page }) => {
  await page.clock.install()
  const email = await signUp(page)
  const first = (await inbox(email)).code!
  await lateFrames(page)
  await expect(page.getByLabel('Character 1 of 6')).toBeFocused()
  await enterCode(page, anotherCode(first))
  await expect(page.getByText("That code isn't right. Check the email and try again.")).toBeVisible()

  // One was just sent, so another waits a minute.
  await expect(page.getByRole('button', { name: /^Send a new code in/ })).toBeDisabled()
  await page.clock.fastForward(60_000)
  await page.getByRole('button', { name: 'Send a new code', exact: true }).click()
  await expect(page.getByText("We've sent a new code.")).toBeVisible()
  const second = (await inbox(email)).code!
  expect(second).not.toBe(first)
  await enterCode(page, first)
  await expect(page.getByText("That code isn't right. Check the email and try again.")).toBeVisible()

  await enterCode(page, second)
  await expect(accountMenu(page)).toContainText(email)
  await expect(page.getByRole('heading', { name: 'A page waiting for a voice' })).toBeVisible()
})

test('a code entered too late asks them to sign in again', { tag: '@full' }, async ({ signedOut: page }) => {
  const email = await signUp(page)
  // What is left once the ten minutes are over: the browser drops the attempt.
  await page.context().clearCookies()
  await enterCode(page, (await inbox(email)).code!)
  await expect(page.getByText('That code has expired. Sign in again.')).toBeVisible()
  await expect(accountMenu(page)).toHaveCount(0)
})

for (const provider of ['Google', 'Microsoft']) {
  test(`signing in with ${provider} lands on the page first asked for`, async ({ signedOut: page }) => {
    await page.goto('/projects')
    await page.getByRole('button', { name: `Continue with ${provider}` }).click()
    await expect(page).toHaveURL('/projects')
    await expect(accountMenu(page)).toContainText(`${provider.toLowerCase()}`)
  })
}

test('coming back with Google opens the same account', async ({ signedOut: page }) => {
  const withGoogle = async () => {
    await page.goto('/auth')
    await page.getByRole('button', { name: 'Continue with Google' }).click()
  }
  await withGoogle()
  await expect(accountMenu(page)).toContainText('google')
  await upload(page, 'Left here last time')
  await accountMenu(page).click()
  await page.getByRole('menuitem', { name: 'Sign out' }).click()
  await expect(page).toHaveURL('/auth')

  await withGoogle()
  await expect(page.getByRole('link', { name: /Left here last time/ }).first()).toBeVisible()
})

test('a forgotten password is replaced through the emailed link, once', async ({ signedOut: page, account, browser }) => {
  await page.goto('/auth')
  await page.getByLabel('Email').fill(account.email)
  await page.getByRole('button', { name: 'Continue with email' }).click()
  await page.getByRole('button', { name: 'Forgot password?' }).click()
  await page.getByRole('button', { name: 'Send reset link' }).click()
  await expect(page.getByText(/^If there's an account for that email/)).toBeVisible()

  const link = `/auth/reset-password?token=${(await inbox(account.email)).resetToken}`
  const password = randomUUID()
  await page.goto(link)
  await page.getByLabel('New password').fill(password)
  await page.getByRole('button', { name: 'Save and sign in' }).click()
  await expect(accountMenu(page)).toContainText(account.email)

  // The old password and the used link are both dead.
  const elsewhere = await newVisitor(browser)
  await elsewhere.goto('/auth')
  await fillSignIn(elsewhere, account.email, account.password)
  await expect(elsewhere.getByText("That email and password don't match.")).toBeVisible()
  await elsewhere.goto(link)
  await elsewhere.getByLabel('New password').fill(randomUUID())
  await elsewhere.getByRole('button', { name: 'Save and sign in' }).click()
  await expect(elsewhere.getByText(/^This reset link has expired or was already used/)).toBeVisible()
  await elsewhere.context().close()
})

test('three first sign-ins at once make one account', async ({ browser, account }) => {
  const pages = await Promise.all([1, 2, 3].map(() => newVisitor(browser)))
  await Promise.all(pages.map(async (page) => {
    await page.goto('/auth')
    await page.getByLabel('Email').fill(account.email)
    await page.getByRole('button', { name: 'Continue with email' }).click()
    await page.getByLabel('Password', { exact: true }).fill(account.password)
  }))
  await Promise.all(pages.map((page) => page.getByRole('button', { name: 'Sign in', exact: true }).click()))
  await Promise.all(pages.map((page) => expect(accountMenu(page)).toContainText(account.email)))

  const { data } = await db.from('app_users').select('id').eq('workos_user_id', account.workosId)
  expect(data).toHaveLength(1)
  await Promise.all(pages.map((page) => page.context().close()))
})

test('a session that ends while text is unsaved still hands the text over', { tag: '@full' }, async ({ signedOut: page }) => {
  await allowClipboard(page.context())
  const account = await Account.create({ tokenLife: '20s' })
  await page.goto('/auth')
  await fillSignIn(page, account.email, account.password)
  const id = await openNewTranscript(page, account)
  await account.sessions('over')
  await page.route('**/rest/v1/rpc/set_segment_texts_guarded', (route) => route.abort())
  await typeInFirstParagraph(page, 'Written as the session ended.')
  const screen = page.getByRole('alertdialog')
  await expect(screen).toContainText("You're signed out", { timeout: 40_000 })
  await screen.getByRole('button', { name: 'Copy unsaved text' }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('Written as the session ended.')
  expect(await storedFirstParagraph(id)).toBe(FIRST_LINE)
})
