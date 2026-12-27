import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { toast } from '@/components/ui/toaster'
import { accountBoundFetch } from '@/lib/auth/account-bound-fetch'
import { useStartTranscript } from '@/lib/transcripts/useStartTranscript'
import { deleteQueue } from '@/lib/transcripts/deleteQueue'
import { setTestAuth } from '../helpers/auth'
import { holdDeletes } from '../helpers/deletes'

vi.mock('@/lib/auth/AuthProvider', async () => (await import('@/__tests__/helpers/auth')).authProviderMock)
vi.mock('@/lib/auth/account-bound-fetch', () => ({ accountBoundFetch: vi.fn() }))
vi.mock('@/components/ui/toaster', () => ({ toast: vi.fn() }))

const send = vi.mocked(accountBoundFetch)
const a = { id: 'a', status: 'error' as const, title: 'Alpha' }
const b = { id: 'b', status: 'error' as const, title: 'Beta' }

/** Requests that settle when told to, in the order they were sent. */
function heldRequests() {
  const requests: { url: string; answer: (ok: boolean) => void }[] = []
  send.mockImplementation((url) => new Promise((resolve) => {
    requests.push({
      url: String(url),
      answer: (ok) => resolve({ ok, status: ok ? 200 : 500, json: async () => ({ error: 'No engine' }) } as Response),
    })
  }))
  return requests
}

const renderStart = (refetch = vi.fn(async () => {})) => renderHook(() => useStartTranscript(refetch))

beforeEach(() => {
  vi.mocked(toast).mockClear()
  setTestAuth({ userId: 'account-a', ready: true })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { vi.mocked(console.error).mockRestore() })

test('two starts of one transcript in the same moment send one request', async () => {
  const requests = heldRequests()
  const { result } = renderStart()
  await act(async () => { void result.current.startTranscript(a); void result.current.startTranscript(a) })
  expect(requests).toHaveLength(1)
  expect([...result.current.starting]).toEqual(['a'])
  await act(async () => requests[0].answer(true))
  expect(result.current.starting.size).toBe(0)
})

test('one being deleted from this tab isn’t started', async () => {
  const requests = heldRequests()
  holdDeletes('a')
  try {
    const { result } = renderStart()
    await act(async () => { void result.current.startTranscript(a); void result.current.startTranscript(b) })
    expect(requests.map(({ url }) => url)).toEqual([expect.stringContaining('/a/delete'), expect.stringContaining('/b/')])
  } finally {
    deleteQueue.close()
  }
})

test('a start stays under way until the list has been read again', async () => {
  const requests = heldRequests()
  let listed!: () => void
  const { result } = renderStart(vi.fn(() => new Promise<void>((resolve) => { listed = resolve })))
  await act(async () => { void result.current.startTranscript(a) })
  await act(async () => requests[0].answer(true))
  expect([...result.current.starting]).toEqual(['a'])
  await act(async () => listed())
  expect(result.current.starting.size).toBe(0)
})

test('a refused start names its transcript and the reason, whatever happens to the others', async () => {
  const requests = heldRequests()
  const { result } = renderStart()
  await act(async () => { void result.current.startTranscript(a); void result.current.startTranscript(b) })
  await act(async () => requests[0].answer(false))
  await act(async () => requests[1].answer(true))
  expect(toast).toHaveBeenCalledTimes(1)
  expect(toast).toHaveBeenCalledWith(expect.objectContaining({
    variant: 'error', title: 'Couldn’t start “Alpha”', description: 'No engine',
  }))
  expect(result.current.starting.size).toBe(0)
})

test('a first start whose answer was lost is sent again as the same start; a failed one starts anew', async () => {
  send.mockRejectedValue(new TypeError('Failed to fetch'))
  const { result } = renderStart()
  const fresh = { ...a, status: 'created' as const }
  for (const transcript of [fresh, fresh, a]) await act(() => result.current.startTranscript(transcript))

  const keys = send.mock.calls.slice(-3).map(([, init]) => new Headers(init.headers).get('x-idempotency-key'))
  expect(keys[1]).toBe(keys[0])
  expect(keys[2]).not.toBe(keys[0])
  // The browser's own words mean nothing to anyone.
  expect(toast).toHaveBeenLastCalledWith(expect.objectContaining({ description: 'Check your connection and try again.' }))
})

test('says nothing once the account’s pages have gone', async () => {
  const requests = heldRequests()
  const { result, unmount } = renderStart()
  await act(async () => { void result.current.startTranscript(a) })
  unmount()
  await act(async () => requests[0].answer(false))
  expect(toast).not.toHaveBeenCalled()
})
