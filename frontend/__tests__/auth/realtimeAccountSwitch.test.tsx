/** @vitest-environment node */
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest'

import React from 'react'
import { JSDOM } from 'jsdom'
import { AuthProvider, useAuth } from '@/lib/auth/AuthProvider'
import { createClient } from '@/infra/supabase/client'
import { accessTokenSubject } from '@/infra/workos/access-token'
import { useListSignals, useLiveList } from '@/lib/supabase/realtime'
import {
  accessTokenFor,
  mockGetAccessToken,
  resetAuthKitState,
  setAuthKitState,
  workosUser,
} from '@/__mocks__/workos-authkit-nextjs-components'

// Real AuthProvider, application client, live list and channel hooks, and installed
// Supabase/Phoenix SDK. Only HTTP and the websocket server are simulated.
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost:3000' })
Object.assign(global, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement })
Object.defineProperty(global, 'navigator', { configurable: true, value: dom.window.navigator })
const { act, cleanup, renderHook, waitFor } = (await import('@testing-library/react/pure')) as typeof import('@testing-library/react/pure')

const USER_A = '00000000-0000-4000-8000-00000000000a'
const USER_B = '00000000-0000-4000-8000-00000000000b'
type Membership = { joinRef: string; subject: string | null; isPrivate: boolean }
const joins: Array<{ topic: string; subject: string | null }> = []

class RealtimeServer {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSING = 2
  static CLOSED = 3
  static sockets: RealtimeServer[] = []
  readyState = 0
  onopen: (() => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  memberships = new Map<string, Membership>()

  constructor() {
    RealtimeServer.sockets.push(this)
    queueMicrotask(() => {
      if (this.readyState !== 0) return
      this.readyState = 1
      this.onopen?.()
    })
  }

  receive(joinRef: string | null, ref: string | null, topic: string, event: string, payload: unknown) {
    this.onmessage?.({ data: JSON.stringify([joinRef, ref, topic, event, payload]) })
  }

  send(encoded: string) {
    const [joinRef, ref, topic, event, payload] = JSON.parse(encoded)
    if (event === 'phx_join') {
      const subject = accessTokenSubject(payload.access_token ?? '')
      joins.push({ topic, subject })
      this.memberships.set(topic, { joinRef, subject, isPrivate: payload.config.private })
    } else if (event === 'phx_leave') {
      this.memberships.delete(topic)
    } else if (event === 'access_token') {
      const membership = this.memberships.get(topic)
      if (membership) membership.subject = accessTokenSubject(payload.access_token ?? '')
    }
    queueMicrotask(() => this.receive(joinRef, ref, topic, 'phx_reply', { status: 'ok', response: {} }))
  }

  /** What broadcast_list_change sends, to whoever joined the topic as that person. */
  signal(userId: string, subject: string) {
    const topic = `realtime:projects-v1:${userId}`
    const membership = this.memberships.get(topic)
    // Server authorization uses the token actually sent, never the SDK's
    // subsequently updated accessTokenValue or mutable join payload.
    if (!membership?.isPrivate || membership.subject !== subject) return
    this.receive(membership.joinRef, null, topic, 'broadcast', {
      type: 'broadcast', event: 'changed', payload: { table: 'transcripts' },
    })
  }

  close() {
    this.readyState = 3
    this.memberships.clear()
    queueMicrotask(() => this.onclose?.())
  }
}

const readTranscripts = vi.fn(async (): Promise<Array<{ id: string }>> => [])
const readProjects = vi.fn(async (): Promise<Array<{ id: string }>> => [])
const originalWebSocket = global.WebSocket
const originalFetch = global.fetch

beforeAll(() => {
  Object.defineProperty(global, 'WebSocket', { configurable: true, writable: true, value: RealtimeServer })
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321'
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key'
  global.fetch = vi.fn(async (_input, init) => {
    const token = new Headers(init?.headers).get('authorization')?.replace(/^Bearer /, '') ?? ''
    return new Response(JSON.stringify(accessTokenSubject(token) === 'user_A' ? USER_A : USER_B), {
      headers: { 'Content-Type': 'application/json' },
    })
  })
})

afterEach(async () => {
  cleanup()
  // The hook owns unsubscribe. Wait for it instead of issuing a second
  // leave on the same SDK channel while its first leave is still pending.
  await waitFor(() => expect(createClient().getChannels()).toHaveLength(0))
  await createClient().realtime.disconnect()
  resetAuthKitState()
})
afterAll(() => {
  global.WebSocket = originalWebSocket
  global.fetch = originalFetch
  dom.window.close()
})

test('a page whose account changes in another tab stops live updates and never joins as the new account', async () => {
  resetAuthKitState()
  // Signed in as A, as a sign-in writes it.
  document.cookie = `olivetti-account=${USER_A}; path=/`
  setAuthKitState({ user: workosUser('user_A') })
  mockGetAccessToken.mockResolvedValue(accessTokenFor('user_A'))
  const { result } = renderHook(() => {
    const auth = useAuth()
    const scope = { enabled: Boolean(auth.userId), scopeKey: auth.userId }
    const transcripts = useLiveList(readTranscripts, scope)
    const projects = useLiveList(readProjects, scope)
    const status = useListSignals(auth.userId, {
      transcripts: transcripts.reloads,
      projects: projects.reloads,
    })
    return { auth, transcripts, status }
  }, { wrapper: AuthProvider })

  await waitFor(() => expect(result.current.status).toBe('connected'))
  expect(joins).toEqual([{ topic: `realtime:projects-v1:${USER_A}`, subject: 'user_A' }])
  const signalA = () => act(() => RealtimeServer.sockets.forEach(socket => socket.signal(USER_A, 'user_A')))
  await waitFor(() => expect(readTranscripts).toHaveBeenCalledTimes(2))
  readTranscripts.mockResolvedValue([{ id: 'added-elsewhere' }])
  signalA()
  await waitFor(() => expect(result.current.transcripts.data).toEqual([{ id: 'added-elsewhere' }]))

  // Another tab signs in as B: the shared session now refreshes into B's token.
  // This tab is on screen (jsdom's own document never is).
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
  document.cookie = `olivetti-account=${USER_B}; path=/`
  mockGetAccessToken.mockResolvedValue(accessTokenFor('user_B'))
  act(() => {
    window.dispatchEvent(new dom.window.Event('focus'))
  })

  await waitFor(() => expect(RealtimeServer.sockets.every(socket => socket.readyState === 3)).toBe(true))
  expect(result.current.auth.accountChange).toBe('switched')
  expect(result.current.auth.userId).toBe(USER_A)
  await act(async () => {})

  // Nothing more arrives for A, and nothing ever joins as B.
  readTranscripts.mockResolvedValue([{ id: 'late-a' }])
  signalA()
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 400)) })
  expect(result.current.transcripts.data).toEqual([{ id: 'added-elsewhere' }])
  expect(joins.filter(join => join.subject === 'user_B')).toEqual([])
  document.cookie = 'olivetti-account=; max-age=0; path=/'
})
