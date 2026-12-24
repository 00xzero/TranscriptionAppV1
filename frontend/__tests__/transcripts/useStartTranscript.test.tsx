import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { accountBoundFetch } from '@/lib/auth/account-bound-fetch'
import { useStartTranscript } from '@/lib/transcripts/useStartTranscript'
import { setTestAuth } from '../helpers/auth'

vi.mock('@/lib/auth/AuthProvider', async () => (await import('@/__tests__/helpers/auth')).authProviderMock)
vi.mock('@/lib/auth/account-bound-fetch', () => ({ accountBoundFetch: vi.fn() }))

const send = vi.mocked(accountBoundFetch)
const a = { id: 'a', status: 'error' as const }
const b = { id: 'b', status: 'error' as const }

/** Requests that settle when told to, in the order they were sent. */
function heldRequests() {
  const requests: { url: string; answer: (ok: boolean) => void }[] = []
  send.mockImplementation((url) => new Promise((resolve) => {
    requests.push({
      url: String(url),
      answer: (ok) => resolve({ ok, status: ok ? 200 : 500, text: async () => '{"error":"No engine"}' } as Response),
    })
  }))
  return requests
}

const renderStart = () => {
  const refetch = vi.fn(async () => {})
  return renderHook(() => useStartTranscript(refetch)).result
}

beforeEach(() => {
  setTestAuth({ userId: 'account-a', ready: true })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { vi.mocked(console.error).mockRestore() })

test('two starts of one transcript in the same moment send one request', async () => {
  const requests = heldRequests()
  const result = renderStart()
  await act(async () => { void result.current.startTranscript(a); void result.current.startTranscript(a) })
  expect(requests).toHaveLength(1)
  await act(async () => requests[0].answer(true))
  expect(result.current.starting).toEqual({})
})

test("one transcript's success leaves another's failure on screen until the next start", async () => {
  const requests = heldRequests()
  const result = renderStart()
  await act(async () => { void result.current.startTranscript(a); void result.current.startTranscript(b) })
  await act(async () => requests[0].answer(false))
  await act(async () => requests[1].answer(true))
  expect(result.current.startError).toBe('Failed to start transcript: No engine')

  await act(async () => { void result.current.startTranscript(a) })
  expect(result.current.startError).toBeNull()
  await act(async () => requests[2].answer(true))
})
