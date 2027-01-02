import { expect, it, vi, type Mock } from 'vitest'
import { confirmTwoStep, fetchAccountAccess, turnOffTwoStep } from '@/lib/account/client'
import { accountBoundFetch, pageAccountFetch } from '@/lib/auth/account-bound-fetch'

vi.mock('@/lib/auth/account-bound-fetch', () => ({ accountBoundFetch: vi.fn(), pageAccountFetch: vi.fn() }))
const write = accountBoundFetch as Mock, read = pageAccountFetch as Mock

it.each([
  ['turning it on', () => confirmTwoStep('sealed', '123456', 'us-1'), true],
  ['turning it off', () => turnOffTwoStep('123456', 'us-1'), false],
])('a read asked for while %s waits for the answer, good or bad', async (_, change, twoStep) => {
  for (const response of [Response.json({ twoStep }), new Response(null, { status: 502 })]) {
    let answer!: (response: Response) => void
    write.mockReturnValueOnce(new Promise((resolve) => { answer = resolve }))
    read.mockReset().mockImplementation(async () => Response.json({ connected: [], twoStep, devices: [] }))
    const changed = change().catch(() => 'failed')
    // Settings closed, and opened again.
    const access = fetchAccountAccess()
    await new Promise((resolve) => { setTimeout(resolve) })
    expect(read).not.toHaveBeenCalled()
    answer(response)
    expect(await changed).toBe(response.ok ? twoStep : 'failed')
    expect(await access).toEqual({ connected: [], twoStep, devices: [] })
  }
})
