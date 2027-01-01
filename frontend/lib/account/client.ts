import { AccountAccessSchema, AccountNameBodySchema, type AccountAccess } from '@/contracts/account'
import { accountBoundFetch, pageAccountFetch } from '@/lib/auth/account-bound-fetch'
import { withinLimit } from '@/lib/withinLimit'

// Everything here can be asked again, so nobody waits for WorkOS longer than this.
const LIMIT_MS = 20_000
const late = () => new Error('The account request took too long.')

async function answered(response: Response): Promise<unknown> {
  if (!response.ok) throw new Error(`The account request failed (${response.status}).`)
  return response.json()
}

export function fetchAccountAccess(): Promise<AccountAccess> {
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
