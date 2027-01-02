import { beforeEach, expect, test, vi } from 'vitest'

const answer = vi.fn()
vi.mock('@/lib/auth/account-bound-fetch', () => ({ accountBoundFetch: (...args: unknown[]) => answer(...args), pageAccountFetch: vi.fn() }))

import { deleteAccount } from '@/lib/account/client'
import { AccountChangedError } from '@/lib/auth/account-boundary'

const ask = () => deleteAccount('a@b.com', 'u1')
beforeEach(() => { answer.mockReset() })

test('is done only when the server says so itself', async () => {
  answer.mockResolvedValue(Response.json({ deleted: true }))
  await expect(ask()).resolves.toBeUndefined()
  // A network's own sign-in page answers 200 too.
  answer.mockResolvedValue(new Response('<html>Welcome to the Wi-Fi</html>'))
  await expect(ask()).rejects.toThrow("We couldn't confirm that your account was deleted. Try again to make sure.")
})

test('never says that it failed: it may have gone through', async () => {
  answer.mockRejectedValue(new TypeError('Failed to fetch'))
  await expect(ask()).rejects.toThrow("couldn't confirm")
  answer.mockResolvedValue(Response.json({ error: 'x' }, { status: 502 }))
  await expect(ask()).rejects.toThrow("couldn't confirm")
})

test('says when they are signed out, and passes on that the account changed', async () => {
  answer.mockResolvedValue(Response.json({ error: 'Unauthorized' }, { status: 401 }))
  await expect(ask()).rejects.toThrow("You're signed out.")
  answer.mockRejectedValue(new AccountChangedError())
  await expect(ask()).rejects.toBeInstanceOf(AccountChangedError)
})
