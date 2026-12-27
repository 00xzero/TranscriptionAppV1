/**
 * What every browser test starts from. Each test gets an account of its own,
 * already signed in through the real sign-in page, so tests can run side by
 * side and never see each other's data.
 */
import { randomUUID } from 'node:crypto'
import { test as base, expect, type BrowserContext, type Page } from '@playwright/test'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/infra/supabase/database.types'
import { APP_URL, FAKES_URL, SUPABASE_URL } from './stack/config.mjs'

export { expect }

async function fakes<T>(path: string, body: unknown = {}): Promise<T> {
  const response = await fetch(`${FAKES_URL}/test/${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`${path}: ${await response.text()}`)
  return response.json() as Promise<T>
}

/** Reads what is really stored, past every permission. For checking results, never for doing what a person would do. */
export const db: SupabaseClient<Database> = createClient<Database>(SUPABASE_URL, process.env.E2E_SERVICE_KEY!, {
  auth: { persistSession: false },
})

export type Plan = 'complete' | 'long' | 'hold' | 'fail' | 'early' | 'lose' | 'refuse'
export interface EngineJob { id: string; engine: string; model: string; plan: Plan; status: string; callbacks: number[]; audioBytes: number; deleted?: boolean }

export class Account {
  constructor(readonly email: string, readonly password: string, readonly workosId: string) {}

  static async create(options: { verified?: boolean; tokenLife?: string } = {}): Promise<Account> {
    const email = `${randomUUID()}@example.test`
    const password = randomUUID()
    const { id } = await fakes<{ id: string }>('account/create', { email, password, ...options })
    return new Account(email, password, id)
  }

  /** Our own id for them, which exists once they have signed in. */
  async id(): Promise<string> {
    const { data, error } = await db.from('app_users').select('id').eq('workos_user_id', this.workosId).single()
    if (error) throw error
    return data.id
  }

  /** What WorkOS says when their session is renewed: fine, an outage, or that it is over. */
  sessions(state: 'ok' | 'down' | 'over') {
    return fakes('account/change', { email: this.email, sessions: state })
  }

  /** What this account's next transcriptions do, in order; the last one repeats. */
  async engine(...plan: Plan[]) {
    await fakes('engine/plan', { owner: await this.id(), plan })
  }

  /** Lets the engine answer the jobs it was holding. */
  async releaseEngine(plan: 'complete' | 'fail' = 'complete') {
    await fakes('engine/release', { owner: await this.id(), plan })
  }

  /** Sends the callbacks of the finished jobs once more; how the app answered each. */
  async repeatCallbacks(): Promise<number[]> {
    return fakes('engine/repeat', { owner: await this.id() })
  }

  async engineJobs(): Promise<EngineJob[]> {
    return fakes('engine/jobs', { owner: await this.id() })
  }
}

/** What WorkOS emailed: the code to confirm an address, or a reset token. */
export const inbox = (email: string) => fakes<{ code: string | null; resetToken: string | null }>('account/read', { email })

let visitors = 0
const uncaught = new WeakMap<BrowserContext, string[]>()
/**
 * Sign-in allows ten tries a minute from one address, so each context gets its
 * own, as if each test ran on another computer. Bot protection's script is on
 * WorkOS's site, which is never reached; the form carries on without it.
 */
export async function prepare(context: BrowserContext) {
  const webkit = context.browser()?.browserType().name() === 'webkit'
  const errors: string[] = []
  uncaught.set(context, errors)
  context.on('weberror', (thrown) => {
    // WebKit reports a request begun as its page is left, even one whose
    // failure the page catches. A request really refused breaks the journey.
    if (webkit && / due to access control checks\.$/.test(thrown.error().message)) return
    errors.push(String(thrown.error().stack ?? thrown.error()))
  })
  const n = ++visitors
  const address = `10.${process.pid % 250}.${Math.floor(n / 250)}.${n % 250}`
  await context.route((url) => url.origin !== APP_URL && url.origin !== SUPABASE_URL && url.origin !== FAKES_URL && url.protocol.startsWith('http'), (route) => route.abort())
  await context.route((url) => url.origin === APP_URL && url.pathname === '/auth', (route) =>
    route.continue({ headers: { ...route.request().headers(), 'x-forwarded-for': address } }))
}

export async function fillSignIn(page: Page, email: string, password: string) {
  await page.getByLabel('Email').fill(email)
  await page.getByRole('button', { name: 'Continue with email' }).click()
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
}

export async function signIn(page: Page, account: Account) {
  await page.goto('/auth')
  await fillSignIn(page, account.email, account.password)
  // Hidden counts: a recording found on this device opens its dialog over the menu at once.
  await expect(page.getByRole('button', { name: 'Account menu', includeHidden: true })).toContainText(account.email)
}

/**
 * How far this account's transcriptions got, for reading after a failure: every
 * job as stored, and as the engine saw it, with our answer to each callback.
 */
async function pipelineEvidence(account: Account) {
  const { data: person } = await db.from('app_users').select('id').eq('workos_user_id', account.workosId).maybeSingle()
  if (!person) return 'never signed in'
  const stored = await db.from('transcripts')
    .select('id, title, status, waveform_status, jobs(id, status, engine_request_id, created_at, started_at, finished_at, error_message, error_detail)')
    .eq('user_id', person.id)
  return JSON.stringify({ stored: stored.data ?? stored.error, engine: await account.engineJobs() }, null, 2)
}

interface Fixtures {
  account: Account
  /** Another person, not signed in anywhere yet. */
  other: Account
  /** A page nobody has signed in on. */
  signedOut: Page
}

export const test = base.extend<Fixtures>({
  context: async ({ context }, provide) => {
    await prepare(context)
    await provide(context)
    expect(uncaught.get(context), 'errors the page threw and nothing caught').toEqual([])
  },
  account: async ({}, provide, testInfo) => {
    const account = await Account.create()
    await provide(account)
    if (testInfo.status !== testInfo.expectedStatus) {
      const body = await pipelineEvidence(account).catch((error) => `could not be read: ${error}`)
      await testInfo.attach('transcriptions', { body, contentType: 'text/plain' })
    }
  },
  other: async ({}, provide) => provide(await Account.create()),
  signedOut: async ({ browser }, provide) => {
    const context = await browser.newContext()
    await prepare(context)
    await provide(await context.newPage())
    expect(uncaught.get(context), 'errors the page threw and nothing caught').toEqual([])
    await context.close()
  },
  page: async ({ page, account }, provide) => {
    await signIn(page, account)
    await provide(page)
  },
})
