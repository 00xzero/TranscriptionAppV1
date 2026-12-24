/** @vitest-environment node */
import { afterAll, afterEach, beforeEach, expect, type Mock, test, vi } from 'vitest'

import React from 'react'
import { JSDOM } from 'jsdom'
import { AuthProvider, useAuth } from '@/lib/auth/AuthProvider'
import { useCapture } from '@/lib/capture/useCapture'
import { POST } from '@/app/api/transcripts/route'
import { withAuth } from '@workos-inc/authkit-nextjs'
import {
  accessTokenFor,
  mockGetAccessToken,
  mockRefreshAuth,
  resetAuthKitState,
  setAuthKitState,
  workosUser,
} from '@/__mocks__/workos-authkit-nextjs-components'
import { accessTokenSubject } from '@/infra/workos/access-token'
import { ACCOUNT_CHANGED_CODE, ACCOUNT_CHANGED_MESSAGE, EXPECTED_USER_HEADER } from '@/lib/auth/account-boundary'

// Keep Node's real Request/Response/fetch types for the real Supabase clients
// and route handler, with a DOM for the auth provider and capture hook.
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost:3000' })
Object.assign(global, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement })
Object.defineProperty(global, 'navigator', { configurable: true, value: dom.window.navigator })
const { act, cleanup, renderHook, waitFor } = (await import('@testing-library/react/pure')) as typeof import('@testing-library/react/pure')

const USER_A = '00000000-0000-4000-8000-00000000000a'
const USER_B = '00000000-0000-4000-8000-00000000000b'
const TRANSCRIPT = '00000000-0000-4000-8000-000000000010'
const userIdFor = (subject: string | null) => subject === 'user_A' ? USER_A : USER_B
let cookieSubject = 'user_A'
let switchAfterCreate = false
let switchDuringUpload = false
const inserts: Array<{ user_id: string }> = []
const storageSubjects: Array<string | null> = []
const startAccounts: Array<string | null> = []
const apiResponses: Response[] = []
const link = vi.fn()

/** What the browser's account cookie says (account-marker.ts). */
function markAccount(userId: string) {
  document.cookie = `olivetti-account=${userId}; path=/`
}

/** Another tab signs in as B: the session cookie, its account cookie and AuthKit all move. */
function switchToB() {
  cookieSubject = 'user_B'
  markAccount(USER_B)
  mockGetAccessToken.mockResolvedValue(accessTokenFor('user_B'))
  setAuthKitState({ user: workosUser('user_B') })
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = String(input)
  const headers = new Headers(init?.headers)
  const subject = accessTokenSubject((headers.get('authorization') ?? '').replace(/^Bearer /, ''))
  if (url.includes('/rest/v1/rpc/current_user_id')) return json(userIdFor(subject))

  if (url === '/api/transcripts') {
    const response = await POST(new Request('http://localhost:3000/api/transcripts', init) as never)
    apiResponses.push(response.clone())
    if (response.ok && switchAfterCreate) switchToB()
    return response
  }
  if (url.includes('/rest/v1/transcripts') && (!init?.method || init.method === 'GET')) {
    if (url.includes('upload_intent_id=eq.') && !inserts.length) return json(null)
    const inserted = inserts[0] as { user_id: string; upload_intent_id?: string } | undefined
    return json(inserted ? { ...inserted, id: TRANSCRIPT, source_object_key: null, project_id: null } : null)
  }
  if (url.includes('/rest/v1/transcripts') && init?.method === 'POST') {
    const row = JSON.parse(String(init.body))
    inserts.push(row)
    return json({ ...row, id: TRANSCRIPT, status: 'created', created_at: '2026-10-26T00:00:00Z', updated_at: '2026-10-26T00:00:00Z' })
  }
  if (url.includes('/storage/v1/object/media/')) {
    storageSubjects.push(subject)
    if (switchDuringUpload) switchToB()
    return json({ Key: `media/${USER_A}/${TRANSCRIPT}/clip.wav`, Id: 'object-id' })
  }
  if (url.includes('/rest/v1/rpc/link_transcript_source')) {
    link(subject)
    return new Response(null, { status: 204 })
  }
  if (url === `/api/transcripts/${TRANSCRIPT}/start`) {
    startAccounts.push(headers.get(EXPECTED_USER_HEADER))
    return json({ jobId: 'job-id' })
  }
  throw new Error(`Unexpected request: ${init?.method} ${url}`)
})

function mountCapture() {
  return renderHook(() => ({ auth: useAuth(), capture: useCapture() }), { wrapper: AuthProvider })
}

beforeEach(() => {
  vi.clearAllMocks()
  resetAuthKitState()
  cookieSubject = 'user_A'
  switchAfterCreate = false
  switchDuringUpload = false
  inserts.length = 0
  storageSubjects.length = 0
  startAccounts.length = 0
  apiResponses.length = 0
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321'
  process.env.SUPABASE_URL = 'http://localhost:54321'
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key'
  global.fetch = fetchMock
  markAccount(USER_A)
  setAuthKitState({ user: workosUser('user_A') })
  mockGetAccessToken.mockResolvedValue(accessTokenFor('user_A'))
  ;(withAuth as Mock).mockImplementation(async () => ({ user: workosUser(cookieSubject), accessToken: accessTokenFor(cookieSubject) }))
  mockRefreshAuth.mockImplementation(async () => {
    mockGetAccessToken.mockResolvedValue(accessTokenFor(cookieSubject))
    setAuthKitState({ user: workosUser(cookieSubject) })
  })
})

afterEach(() => cleanup())
afterAll(() => dom.window.close())

test('a tab that has not noticed B yet still cannot create or upload: the route refuses it', async () => {
  const { result } = mountCapture()
  await waitFor(() => expect(result.current.auth.userId).toBe(USER_A))
  // Only the session cookie changes, as if this tab had missed every other
  // sign (its account cookie, AuthKit and its cached token still say A): the
  // route's check against the session is the last line.
  cookieSubject = 'user_B'
  expect(result.current.auth.userId).toBe(USER_A)
  expect(await mockGetAccessToken()).toBe(accessTokenFor('user_A'))

  await act(async () => {
    await result.current.capture.upload(new File(['audio'], 'clip.wav', { type: 'audio/wav' }), 'Private A title', [])
  })

  const createCall = fetchMock.mock.calls.find(([url]) => url === '/api/transcripts')!
  expect(new Headers(createCall[1]?.headers).get(EXPECTED_USER_HEADER)).toBe(USER_A)
  expect(apiResponses[0].status).toBe(409)
  expect(await apiResponses[0].json()).toMatchObject({ code: ACCOUNT_CHANGED_CODE })
  expect(inserts).toEqual([])
  expect(storageSubjects).toEqual([])
  expect(startAccounts).toEqual([])
  expect(result.current.capture.error).toBe(ACCOUNT_CHANGED_MESSAGE)
  // The page stops, keeping A: it never becomes B.
  expect(result.current.auth.accountChange).toBe('switched')
  expect(result.current.auth.userId).toBe(USER_A)
})

test('a tab that sees the account cookie name B sends nothing at all', async () => {
  const { result } = mountCapture()
  await waitFor(() => expect(result.current.auth.userId).toBe(USER_A))
  switchToB()

  await act(async () => {
    await result.current.capture.upload(new File(['audio'], 'clip.wav', { type: 'audio/wav' }), 'Private A title', [])
  })

  expect(fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/api/'))).toEqual([])
  expect(inserts).toEqual([])
  expect(storageSubjects).toEqual([])
  expect(result.current.capture.error).toBe(ACCOUNT_CHANGED_MESSAGE)
  expect(result.current.auth.accountChange).toBe('switched')
})

test('the unchanged account can create, upload, link and start using its own identity', async () => {
  const { result } = mountCapture()
  await waitFor(() => expect(result.current.auth.userId).toBe(USER_A))
  await act(async () => {
    const uploaded = await result.current.capture.upload(new File(['audio'], 'clip.wav', { type: 'audio/wav' }), 'A title', [])
    expect(uploaded?.outcome).toBe('started')
  })
  expect(inserts).toEqual([expect.objectContaining({ user_id: USER_A })])
  expect(storageSubjects).toEqual(['user_A'])
  expect(link).toHaveBeenCalledWith('user_A')
  expect(startAccounts).toEqual([USER_A])
})

test('switching to B after creation cannot upload A’s file with B’s token', async () => {
  switchAfterCreate = true
  const { result } = mountCapture()
  await waitFor(() => expect(result.current.auth.userId).toBe(USER_A))
  await act(async () => {
    await result.current.capture.upload(new File(['audio'], 'clip.wav', { type: 'audio/wav' }), 'A title', [])
  })
  expect(inserts).toEqual([expect.objectContaining({ user_id: USER_A })])
  expect(storageSubjects).toEqual([])
  expect(startAccounts).toEqual([])
  expect(result.current.capture.error).toBe(ACCOUNT_CHANGED_MESSAGE)
})

test('switching during the upload cannot link or start the original capture as B', async () => {
  switchDuringUpload = true
  const { result } = mountCapture()
  await waitFor(() => expect(result.current.auth.userId).toBe(USER_A))
  await act(async () => {
    await result.current.capture.upload(new File(['audio'], 'clip.wav', { type: 'audio/wav' }), 'A title', [])
  })
  expect(storageSubjects).toEqual(['user_A'])
  expect(link).not.toHaveBeenCalled()
  expect(startAccounts).toEqual([])
  expect(result.current.capture.error).toBe(ACCOUNT_CHANGED_MESSAGE)
})
