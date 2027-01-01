import {
  AccountAccessSchema, AccountDeletedSchema, AccountNameBodySchema, TwoStepProblemSchema, TwoStepSetupSchema, TwoStepStateSchema,
  type AccountAccess, type TwoStepProblem, type TwoStepSetup,
} from '@/contracts/account'
import { accountBoundFetch, pageAccountFetch } from '@/lib/auth/account-bound-fetch'
import { isAccountChangedError } from '@/lib/auth/account-boundary'
import { withinLimit } from '@/lib/withinLimit'

// Everything here can be asked again, so nobody waits for WorkOS longer than this.
const LIMIT_MS = 20_000
const late = () => new Error('The account request took too long.')

/** The page's own words, for the dialog that shows them. */
const DELETE_UNCONFIRMED = "We couldn't confirm that your account was deleted. Try again to make sure."
const DELETE_SIGNED_OUT = "You're signed out. Sign in to check whether the account is still there."

async function answered(response: Response): Promise<unknown> {
  if (!response.ok) throw new Error(`The account request failed (${response.status}).`)
  return response.json()
}

/** Two-step verification being turned on or off, whether or not that goes well. */
let changingTwoStep: Promise<unknown> = Promise.resolve()

/** Waits for a change on its way: Settings can be closed and opened again meanwhile, and would show what is about to be untrue. */
export async function fetchAccountAccess(): Promise<AccountAccess> {
  await changingTwoStep
  return withinLimit(LIMIT_MS, late, async (signal) =>
    AccountAccessSchema.parse(await answered(await pageAccountFetch('/api/account/access', { signal }))))
}

/** Resolves to the name as it was saved. */
export function changeAccountName(name: string, userId: string): Promise<string> {
  return withinLimit(LIMIT_MS, late, async (signal) => {
    const response = await accountBoundFetch('/api/account/name', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name }),
      signal,
    }, userId)
    return AccountNameBodySchema.parse(await answered(response)).name
  })
}

/** Signs the account out on every other device. Rejects unless all of them are. */
export function signOutOtherDevices(userId: string): Promise<void> {
  return withinLimit(LIMIT_MS, late, async (signal) => {
    await answered(await accountBoundFetch('/api/account/sign-out-others', { method: 'POST', signal }, userId))
  })
}

/**
 * Deletes the account, or rejects with a sentence to show. It may have been
 * deleted even so: asking again about one already deleted succeeds.
 */
export async function deleteAccount(email: string, userId: string): Promise<void> {
  const deleted = await withinLimit(LIMIT_MS, late, async (signal) => {
    const response = await accountBoundFetch('/api/account/delete', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email }),
      signal,
    }, userId)
    if (response.status === 401) return false
    return AccountDeletedSchema.parse(await answered(response)).deleted
  }).catch((error) => {
    throw isAccountChangedError(error) ? error : new Error(DELETE_UNCONFIRMED)
  })
  if (!deleted) throw new Error(DELETE_SIGNED_OUT)
}

/** Two-step verification was not changed, and why. Any other failure leaves it unknown. */
export class TwoStepError extends Error {
  constructor(readonly problem: TwoStepProblem) {
    super(`Two-step verification was not changed (${problem}).`)
    this.name = 'TwoStepError'
  }
}

function askTwoStep(step: 'start' | 'confirm' | 'turn-off', body: Record<string, string>, userId: string): Promise<unknown> {
  return withinLimit(LIMIT_MS, late, async (signal) => {
    const response = await accountBoundFetch(`/api/account/two-step/${step}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    }, userId)
    if (!response.ok) {
      const said = await response.clone().json().catch(() => null) as { code?: unknown } | null
      const problem = TwoStepProblemSchema.safeParse(said?.code)
      if (problem.success) throw new TwoStepError(problem.data)
    }
    return answered(response)
  })
}

/** A new key for an authenticator app. Nothing is on until its first code comes back. */
export const startTwoStep = async (userId: string): Promise<TwoStepSetup> =>
  TwoStepSetupSchema.parse(await askTwoStep('start', {}, userId))

function changeTwoStep(step: 'confirm' | 'turn-off', body: Record<string, string>, userId: string): Promise<unknown> {
  const change = askTwoStep(step, body, userId)
  changingTwoStep = change.catch(() => {})
  return change
}

/** Both resolve to whether it is on now, and can be sent again. */
export const confirmTwoStep = async (setup: string, code: string, userId: string): Promise<boolean> =>
  TwoStepStateSchema.parse(await changeTwoStep('confirm', { setup, code }, userId)).twoStep
export const turnOffTwoStep = async (code: string, userId: string): Promise<boolean> =>
  TwoStepStateSchema.parse(await changeTwoStep('turn-off', { code }, userId)).twoStep
