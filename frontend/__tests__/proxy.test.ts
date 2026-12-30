/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, type Mock, test, vi } from 'vitest'

import { NextRequest } from 'next/server'
import { authkit } from '@workos-inc/authkit-nextjs'
import { SESSION_OVER_MESSAGE } from '../contracts/auth'
import { config, proxy } from '../proxy'

const authkitMock = authkit as unknown as Mock

function request(path: string) {
  return new NextRequest(`http://localhost:3000${path}`)
}

function sessionFor(user: { id: string } | null) {
  authkitMock.mockResolvedValue({
    session: { user },
    headers: new Headers(),
  })
}

describe('proxy', () => {
  beforeEach(() => {
    authkitMock.mockReset()
    sessionFor(null)
  })

  test('leaves the Inngest endpoint alone', async () => {
    const response = await proxy(request('/api/inngest'))

    expect(authkitMock).not.toHaveBeenCalled()
    expect(response.headers.get('location')).toBeNull()
  })

  describe.each([null, 'wos-session=arbitrary'])('webhook bypass with cookie %s', (cookie) => {
    test.each([
      ['POST', '/api/webhooks/deepgram?delivery=1'],
      ['POST', '/api/webhooks/soniox?delivery=1'],
      ['POST', '/api/webhooks/assemblyai?delivery=1'],
      ['GET', '/api/webhooks/deepgram/health'],
      ['POST', '/api/webhooks/future/provider?delivery=1'],
    ])('forwards %s %s without AuthKit', async (method, path) => {
      authkitMock.mockImplementation(() => {
        throw new Error('Webhook requests must not call AuthKit')
      })
      const headers = new Headers()
      if (cookie) headers.set('cookie', cookie)
      const response = await proxy(new NextRequest(`http://localhost:3000${path}`, { method, headers }))

      expect(authkitMock).not.toHaveBeenCalled()
      expect(response.status).toBe(200)
      expect(response.headers.get('x-middleware-next')).toBe('1')
      expect(response.headers.get('location')).toBeNull()
      expect(response.headers.get('set-cookie')).toBeNull()
      expect(response.headers.get('x-action-redirect')).toBeNull()
      expect(response.headers.get('x-workos-middleware')).toBeNull()
    })
  })

  test('forwards webhook authorization upstream and leaves the request body unread', async () => {
    authkitMock.mockImplementation(() => {
      throw new Error('Webhook requests must not call AuthKit')
    })
    const authorization = `Basic ${Buffer.from('deepgram:test-secret').toString('base64')}`
    const body = '{\n  "request_id": "request-1"\n}\n'
    const callback = new NextRequest('http://localhost:3000/api/webhooks/deepgram?delivery=1', {
      method: 'POST',
      headers: { authorization, 'content-type': 'application/json' },
      body,
    })

    const response = await proxy(callback)

    expect(authkitMock).not.toHaveBeenCalled()
    expect(response.headers.get('x-middleware-next')).toBe('1')
    expect(response.headers.get('x-middleware-request-authorization')).toBe(authorization)
    expect(response.headers.get('x-middleware-request-content-type')).toBe('application/json')
    expect(response.headers.get('authorization')).toBeNull()
    expect(callback.headers.get('authorization')).toBe(authorization)
    expect(callback.method).toBe('POST')
    expect(callback.nextUrl.search).toBe('?delivery=1')
    expect(callback.bodyUsed).toBe(false)
    await expect(callback.text()).resolves.toBe(body)
  })

  test.each(['/api/webhooks', '/api/webhooks-other/deepgram', '/api/transcripts'])(
    'keeps AuthKit processing for %s',
    async (path) => {
      const incoming = request(path)

      await proxy(incoming)

      expect(authkitMock).toHaveBeenCalledTimes(1)
      expect(authkitMock).toHaveBeenCalledWith(incoming)
    }
  )

  test('sends signed-out visitors on every page to our sign-in page, with where they were going', async () => {
    expect((await proxy(request('/'))).headers.get('location')).toBe('http://localhost:3000/auth')
    for (const path of ['/transcripts', '/editor/abc?t=12', '/recording/new', '/projects/p1', '/people', '/a-page-added-later', '/authors']) {
      const response = await proxy(request(path))
      expect(response.headers.get('location')).toBe(
        `http://localhost:3000/auth?${new URLSearchParams({ next: path })}`
      )
    }
  })

  // The local tunnel, through which an engine fetches media and sends results (next.config.mjs).
  test.each([
    ['true', '/storage/v1/object/sign/media/u/t/a.m4a?token=x', true],
    ['true', '/storage/v1/object/sign/waveforms/u/t/a.json?token=x', false],
    ['true', '/storage/v1/object/media/u/t/a.m4a', false],
    ['false', '/storage/v1/object/sign/media/u/t/a.m4a?token=x', false],
    ['true', '/functions/v1/deepgram-results/u/t/j', true],
    ['true', '/functions/v1/elevenlabs-results', true],
    ['true', '/functions/v1/another', false],
    ['false', '/functions/v1/deepgram-results/u/t/j', false],
  ])('with the tunnel %s, %s passes without a session: %s', async (tunnel, path, passes) => {
    vi.stubEnv('DEEPGRAM_USE_PROXY', tunnel)

    const response = await proxy(request(path))

    expect(authkitMock).toHaveBeenCalledTimes(passes ? 0 : 1)
    expect(response.headers.get('location') === null).toBe(passes)
  })

  test.each([
    ['/_next/static/chunks/a.js', false],
    ['/_next/webpack-hmr', false],
    ['/icon.svg', false],
    ['/projects', true],
    ['/_nextdoor', true],
  ])('Next’s own files are left out of the proxy: %s runs it: %s', (path, runs) => {
    expect(new RegExp(`^${config.matcher[0]}$`).test(path)).toBe(runs)
  })

  // An eager token is read before AuthKit knows the user, so an account switch
  // in another tab at that moment leaves this tab with the old account's token.
  test('does not hand pages an eager access token', async () => {
    sessionFor({ id: 'user_01' })

    await proxy(request('/'))

    expect(authkitMock).toHaveBeenCalledTimes(1)
    expect(authkitMock.mock.calls[0][1]?.eagerAuth).toBeFalsy()
  })

  test('lets signed-in visitors through protected routes', async () => {
    sessionFor({ id: 'user_01' })

    const response = await proxy(request('/editor/abc'))

    expect(response.headers.get('location')).toBeNull()
  })

  test('sends signed-in visitors away from the sign-in entry point', async () => {
    sessionFor({ id: 'user_01' })

    const response = await proxy(request('/auth'))

    expect(response.headers.get('location')).toBe('http://localhost:3000/')
  })

  test('lets signed-in visitors post to sign-out instead of bouncing them to /', async () => {
    sessionFor({ id: 'user_01' })

    const response = await proxy(
      new NextRequest('http://localhost:3000/auth/sign-out', { method: 'POST' })
    )

    expect(response.headers.get('location')).toBeNull()
  })

  test('never redirects the sign-in callback', async () => {
    sessionFor({ id: 'user_01' })
    expect((await proxy(request('/auth/callback?code=c'))).headers.get('location')).toBeNull()

    sessionFor(null)
    expect((await proxy(request('/auth/callback?code=c'))).headers.get('location')).toBeNull()
  })

  test('lets the finish step check the session itself, signed in or not', async () => {
    expect((await proxy(request('/auth/finish?to=%2F'))).headers.get('location')).toBeNull()

    sessionFor({ id: 'user_01' })
    expect((await proxy(request('/auth/finish?to=%2F'))).headers.get('location')).toBeNull()
  })

  test('leaves the Google/Microsoft start and the reset link alone, signed in or not', async () => {
    for (const user of [null, { id: 'user_01' }]) {
      sessionFor(user)
      const start = await proxy(new NextRequest('http://localhost:3000/auth/oauth/google', { method: 'POST' }))
      const reset = await proxy(request('/auth/reset-password?token=t'))
      expect(start.headers.get('location')).toBeNull()
      expect(reset.headers.get('location')).toBeNull()
    }
  })

  // Signed out in another tab, expired or revoked: the page covers itself
  // (AuthProvider) and keeps its unsaved work, so nothing may take it away.
  test.each([
    ['a Server Action', { method: 'POST', headers: { 'next-action': 'abc123' } }],
    ['an in-app navigation', { headers: { 'sec-fetch-dest': 'empty' } }],
  ])('tells an open page that its session is over, for %s, with no redirect', async (_name, init) => {
    authkitMock.mockResolvedValue({
      session: { user: null },
      headers: new Headers({ 'set-cookie': 'wos-session=; Max-Age=0; Path=/', 'x-workos-middleware': 'true' }),
    })

    const response = await proxy(new NextRequest('http://localhost:3000/projects?view=grid', init))

    expect(response.status).toBe(401)
    await expect(response.text()).resolves.toBe(SESSION_OVER_MESSAGE)
    expect(response.headers.get('location')).toBeNull()
    expect(response.headers.get('x-action-redirect')).toBeNull()
    // Next passes on the text only for exactly this type.
    expect(response.headers.get('content-type')).toBe('text/plain')
    expect(response.headers.get('cache-control')).toBe('no-store')
    // AuthKit's own session headers still reach the browser; its internal ones don't.
    expect(response.headers.get('set-cookie')).toContain('wos-session=;')
    expect(response.headers.get('x-workos-middleware')).toBeNull()
  })

  test('a page load still goes to sign-in', async () => {
    const response = await proxy(new NextRequest('http://localhost:3000/projects', { headers: { 'sec-fetch-dest': 'document' } }))

    expect(response.headers.get('location')).toBe('http://localhost:3000/auth?next=%2Fprojects')
  })

  test('lets a signed-in Server Action through', async () => {
    sessionFor({ id: 'user_01' })
    const response = await proxy(
      new NextRequest('http://localhost:3000/projects', { method: 'POST', headers: { 'next-action': 'abc123' } })
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('location')).toBeNull()
  })

  test('a signed-out Server Action on the sign-in page itself is left alone', async () => {
    const response = await proxy(new NextRequest('http://localhost:3000/auth', { method: 'POST', headers: { 'next-action': 'abc123' } }))

    expect(response.status).toBe(200)
    expect(response.headers.get('location')).toBeNull()
  })

  // A second sign-in tab, left open while another one signed in.
  test('a signed-in Server Action on the sign-in page runs, though loading the page goes to the Library', async () => {
    sessionFor({ id: 'user_01' })
    const action = await proxy(new NextRequest('http://localhost:3000/auth', { method: 'POST', headers: { 'next-action': 'abc123' } }))
    const load = await proxy(new NextRequest('http://localhost:3000/auth', { headers: { 'next-action': 'abc123' } }))

    expect(action.status).toBe(200)
    expect(action.headers.get('location')).toBeNull()
    expect(load.headers.get('location')).toBe('http://localhost:3000/')
  })

  test('leaves public routes and API routes to answer for themselves', async () => {
    const page = await proxy(request('/auth'))
    const api = await proxy(request('/api/transcripts'))

    expect(page.headers.get('location')).toBeNull()
    expect(api.headers.get('location')).toBeNull()
  })
})

// What real AuthKit answers (checked against the package by
// authkitOutageContract.test.ts): "no user" with the session cookie kept is an
// outage; with it deleted, the session is over.
describe('proxy during a WorkOS outage', () => {
  const COOKIE = 'wos-session=sealed-session'
  const DELETE_COOKIE = 'wos-session=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/; HttpOnly; SameSite=Lax'

  function answer({ deleted }: { deleted: boolean }) {
    const headers = new Headers()
    if (deleted) headers.append('Set-Cookie', DELETE_COOKIE)
    authkitMock.mockResolvedValue({ session: { user: null }, headers })
  }

  function withCookie(path: string, init: { method?: string; headers?: Record<string, string> } = {}) {
    return new NextRequest(`http://localhost:3000${path}`, {
      method: init.method,
      headers: { cookie: COOKIE, ...init.headers },
    })
  }

  beforeEach(() => { authkitMock.mockReset() })

  test('a page load waits on a page that tries again, instead of going to sign-in', async () => {
    answer({ deleted: false })

    const response = await proxy(withCookie('/editor/abc'))

    expect(response.status).toBe(503)
    expect(response.headers.get('location')).toBeNull()
    expect(response.headers.get('content-type')).toContain('text/html')
    expect(response.headers.get('cache-control')).toBe('no-store')
    const page = await response.text()
    expect(page).toContain('<meta http-equiv="refresh" content="5">')
    expect(page).toContain('trying again')
  })

  test('a Server Action (such as the browser’s token refresh) fails, with no redirect', async () => {
    answer({ deleted: false })

    const response = await proxy(withCookie('/editor/abc', { method: 'POST', headers: { 'next-action': 'action-id' } }))

    expect(response.status).toBe(503)
    expect(response.headers.get('x-action-redirect')).toBeNull()
    expect(response.headers.get('location')).toBeNull()
  })

  test('an API route answers 503 AUTH_UNAVAILABLE rather than 401', async () => {
    answer({ deleted: false })

    const response = await proxy(withCookie('/api/transcripts/t1/media-url'))

    expect(response.status).toBe(503)
    await expect(response.json()).resolves.toEqual({
      error: 'Sign-in is unavailable right now. Try again shortly.',
      code: 'AUTH_UNAVAILABLE',
    })
  })

  test('never deletes the session cookie', async () => {
    answer({ deleted: false })

    for (const response of [
      await proxy(withCookie('/projects')),
      await proxy(withCookie('/api/transcripts')),
      await proxy(withCookie('/', { method: 'POST', headers: { 'next-action': 'action-id' } })),
    ]) {
      expect(response.headers.getSetCookie().filter((cookie) => cookie.startsWith('wos-session='))).toEqual([])
    }
  })

  test('the sign-in pages are left as they are', async () => {
    answer({ deleted: false })

    const response = await proxy(withCookie('/auth'))

    expect(response.status).toBe(200)
    expect(response.headers.get('location')).toBeNull()
  })

  // Its address keeps `to`, so the page's own reload carries on to it.
  test('the finish step tries again too, rather than say the browser lost the session', async () => {
    answer({ deleted: false })
    expect((await proxy(withCookie('/auth/finish?to=%2Feditor%2Fabc'))).status).toBe(503)

    // No cookie at all: the browser did lose it, and the step says so itself.
    expect((await proxy(new NextRequest('http://localhost:3000/auth/finish?to=%2F'))).status).toBe(200)
  })

  describe('when WorkOS does not answer', () => {
    beforeEach(() => {
      vi.useFakeTimers()
      // A renewal hangs; with no session there is nothing to renew.
      authkitMock.mockImplementation((asked: NextRequest) =>
        asked.cookies.has('wos-session')
          ? new Promise(() => {})
          : Promise.resolve({ session: { user: null }, headers: new Headers() })
      )
    })
    afterEach(() => vi.useRealTimers())

    test.each([
      ['a page load', '/editor/abc', {}, 503],
      ['an API route', '/api/transcripts', {}, 503],
      ['a Server Action', '/editor/abc', { method: 'POST', headers: { 'next-action': 'action-id' } }, 503],
      ['the sign-in page', '/auth', {}, 200],
      ['sign-out', '/auth/sign-out', { method: 'POST' }, 200],
    ])('%s is answered after 8 seconds, as in any outage', async (_name, path, init, status) => {
      let response: Awaited<ReturnType<typeof proxy>> | undefined
      const answered = proxy(withCookie(path, init)).then((value) => { response = value })

      await vi.advanceTimersByTimeAsync(7_900)
      expect(response).toBeUndefined()
      await vi.advanceTimersByTimeAsync(100)
      await answered

      expect(response?.status).toBe(status)
      expect(response?.headers.get('location')).toBeNull()
      expect(response?.headers.getSetCookie()).toEqual([])
    })

    test('an answer just inside the limit is used', async () => {
      authkitMock.mockImplementation(() => new Promise((resolve) => {
        setTimeout(() => resolve({ session: { user: { id: 'user_01' } }, headers: new Headers() }), 7_900)
      }))
      const answered = proxy(withCookie('/projects'))
      await vi.advanceTimersByTimeAsync(7_900)

      expect((await answered).status).toBe(200)
      expect(authkitMock).toHaveBeenCalledTimes(1)
      expect(vi.getTimerCount()).toBe(0)
    })
  })

  test('a session that is over (cookie deleted) is not an outage', async () => {
    answer({ deleted: true })

    const page = await proxy(withCookie('/editor/abc'))
    const action = await proxy(withCookie('/editor/abc', { method: 'POST', headers: { 'next-action': 'action-id' } }))

    expect(page.headers.get('location')).toBe(`http://localhost:3000/auth?${new URLSearchParams({ next: '/editor/abc' })}`)
    expect(action.status).toBe(401)
  })

  test('no session cookie at all is simply signed out', async () => {
    answer({ deleted: false })

    const response = await proxy(new NextRequest('http://localhost:3000/transcripts'))

    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toBe(`http://localhost:3000/auth?${new URLSearchParams({ next: '/transcripts' })}`)
  })
})

describe('the account cookie lives as long as the session', () => {
  const RENEWED_SESSION = 'wos-session=renewed; Path=/; HttpOnly; Max-Age=34560000'

  function answer(setCookie?: string) {
    const headers = new Headers()
    if (setCookie) headers.append('Set-Cookie', setCookie)
    authkitMock.mockResolvedValue({ session: { user: { id: 'user_01A' } }, headers })
  }

  function withCookies(path: string, marker: string | null, init: { method?: string; headers?: Record<string, string> } = {}) {
    const cookie = ['wos-session=sealed', marker && `olivetti-account=${marker}`].filter(Boolean).join('; ')
    return new NextRequest(`http://localhost:3000${path}`, { ...init, headers: { ...init.headers, cookie } })
  }

  /** The account cookie this response writes, if any. */
  function accountCookie(response: Response) {
    return response.headers.getSetCookie().find((cookie) => cookie.startsWith('olivetti-account='))
  }

  beforeEach(() => { authkitMock.mockReset() })

  test('renewed with the same account, its lifetime started again, when AuthKit renews the session', async () => {
    answer(RENEWED_SESSION)

    const response = await proxy(withCookies('/editor/abc', 'app-user-a'))

    expect(accountCookie(response)).toMatch(/^olivetti-account=app-user-a;/)
    expect(accountCookie(response)).toMatch(/Max-Age=34560000/)
    expect(accountCookie(response)).not.toMatch(/HttpOnly/i)
  })

  test.each([
    ['a page', '/editor/abc', {}],
    ['an API call', '/api/transcripts', {}],
    ['a Server Action', '/editor/abc', { method: 'POST', headers: { 'next-action': 'refresh' } }],
  ])('and never in place of the renewed session cookie, for %s', async (_name, path, init) => {
    answer(RENEWED_SESSION)

    const response = await proxy(withCookies(path, 'app-user-a', init))

    expect(response.headers.getSetCookie()).toEqual([
      RENEWED_SESSION,
      expect.stringMatching(/^olivetti-account=app-user-a;/),
    ])
  })

  test('a non-renewing Server Action cannot replay an old account marker', async () => {
    answer()

    const response = await proxy(withCookies('/editor/abc', 'app-user-a', { method: 'POST', headers: { 'next-action': 'refresh' } }))

    expect(accountCookie(response)).toBeUndefined()
  })

  test('kept for as long as browsers allow, even when the session cookie is set to last less', async () => {
    vi.stubEnv('WORKOS_COOKIE_MAX_AGE', '3600')
    answer('wos-session=renewed; Path=/; HttpOnly; Max-Age=3600')

    const response = await proxy(withCookies('/editor/abc', 'app-user-a'))

    expect(accountCookie(response)).toMatch(/Max-Age=34560000/)
  })

  test('left alone when the session was not renewed, so pages carry no extra cookie', async () => {
    answer()

    expect(accountCookie(await proxy(withCookies('/editor/abc', 'app-user-a')))).toBeUndefined()
  })

  test.each([
    ['says signed out', 'none'],
    ['is missing (a session from before it)', null],
  ])('left alone when it %s', async (_name, marker) => {
    answer(RENEWED_SESSION)

    expect(accountCookie(await proxy(withCookies('/editor/abc', marker)))).toBeUndefined()
  })

  test('left to the sign-in pages, which write the new account themselves', async () => {
    authkitMock.mockResolvedValue({ session: { user: null }, headers: new Headers({ 'Set-Cookie': RENEWED_SESSION }) })

    const response = await proxy(withCookies('/auth', 'app-user-a', { method: 'POST', headers: { 'next-action': 'sign-in' } }))

    expect(accountCookie(response)).toBeUndefined()
  })

  describe('when AuthKit ends the session', () => {
    const ENDED_SESSION = 'wos-session=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/'
    const ACTION = { method: 'POST', headers: { 'next-action': 'action-id' } }

    beforeEach(() => {
      authkitMock.mockResolvedValue({ session: { user: null }, headers: new Headers({ 'Set-Cookie': ENDED_SESSION }) })
    })

    test.each([
      ['a page load', '/editor/abc', {}],
      ['an in-app navigation', '/editor/abc', { headers: { 'sec-fetch-dest': 'empty' } }],
      ['a Server Action', '/editor/abc', ACTION],
      ['an API call', '/api/transcripts', {}],
      ['a load of the sign-in page', '/auth', {}],
    ])('says signed out beside the deleted session cookie, for %s', async (_name, path, init) => {
      const response = await proxy(withCookies(path, 'app-user-a', init))

      expect(response.headers.getSetCookie()).toEqual([ENDED_SESSION, expect.stringMatching(/^olivetti-account=none;/)])
    })

    test.each([
      ['a sign-in action', '/auth', ACTION],
      ['the OAuth callback', '/auth/callback?code=c&state=s', {}],
      ['the finish step', '/auth/finish', {}],
      ['sign-out', '/auth/sign-out', { method: 'POST' }],
      ['an OAuth start', '/auth/oauth/google', { method: 'POST' }],
      ['a password reset', '/auth/reset-password?token=t', {}],
    ])('left to %s, which writes its own', async (_name, path, init) => {
      expect(accountCookie(await proxy(withCookies(path, 'app-user-a', init)))).toBeUndefined()
    })
  })

  test('not marked signed out when AuthKit deleted nothing: someone may have signed in meanwhile', async () => {
    authkitMock.mockResolvedValue({ session: { user: null }, headers: new Headers() })

    const response = await proxy(new NextRequest('http://localhost:3000/projects', { headers: { cookie: 'olivetti-account=app-user-a' } }))

    expect(accountCookie(response)).toBeUndefined()
  })
})
