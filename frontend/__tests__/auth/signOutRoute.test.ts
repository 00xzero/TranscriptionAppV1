/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, type Mock, test, vi } from 'vitest'

import { createCookieJar } from '../helpers/cookieJar'

const mockJar = createCookieJar()
vi.mock('next/headers', () => ({ cookies: async () => mockJar.jar }))

const LOGOUT_URL =
  'https://api.workos.com/user_management/sessions/logout?session_id=session_01&return_to=http%3A%2F%2Flocalhost%3A3000%2Fauth'

/** Both the route and origin helper read the environment when they load. */
async function loadRoute() {
  vi.resetModules()
  const route = await import('@/app/auth/sign-out/route')
  const workos = await import('@workos-inc/authkit-nextjs')
  const navigation = await import('next/navigation')
  return { POST: route.POST, signOutMock: workos.signOut as unknown as Mock, redirect: navigation.redirect }
}

/** A sign-out post, from this origin (or none), for the account its page belongs to. */
function post(origin: string | null, account?: string, more: Record<string, string> = {}) {
  const headers = origin ? { origin } : undefined
  return new Request('http://localhost:3000/auth/sign-out', { method: 'POST', headers, body: new URLSearchParams({ ...(account && { account }), ...more }) })
}

describe('POST /auth/sign-out', () => {
  beforeEach(() => {
    mockJar.clear()
    vi.stubEnv('NEXT_PUBLIC_WORKOS_REDIRECT_URI', undefined)
    vi.stubEnv('WORKOS_REDIRECT_URI', undefined)
  })
  afterEach(() => vi.restoreAllMocks())

  describe.each([
    {
      name: 'public redirect URI takes precedence over the server-only URI',
      publicUri: 'https://public.example.com/auth/callback',
      serverUri: 'https://server.example.com/auth/callback',
      origin: 'https://public.example.com',
    },
    {
      name: 'server-only redirect URI is the fallback',
      publicUri: undefined,
      serverUri: 'https://server.example.com/auth/callback',
      origin: 'https://server.example.com',
    },
    {
      name: 'request origin is used without a configured URI',
      publicUri: undefined,
      serverUri: undefined,
      origin: 'http://localhost:3000',
    },
  ])('$name', ({ publicUri, serverUri, origin }) => {
    beforeEach(() => {
      if (publicUri) vi.stubEnv('NEXT_PUBLIC_WORKOS_REDIRECT_URI', publicUri)
      if (serverUri) vi.stubEnv('WORKOS_REDIRECT_URI', serverUri)
    })

    test('answers AuthKit’s redirect with a 303, so the browser follows it with a GET', async () => {
      const { POST, signOutMock, redirect } = await loadRoute()
      // A Route Handler's default 307 would POST to WorkOS again.
      signOutMock.mockImplementation(async () => redirect(LOGOUT_URL))

      const response = await POST(post(origin))

      expect(response.status).toBe(303)
      expect(response.headers.get('location')).toBe(LOGOUT_URL)
      expect(signOutMock).toHaveBeenCalledWith({ returnTo: `${origin}/auth` })
      // The app's other open tabs learn the session ended.
      expect(mockJar.store.get('olivetti-account')?.value).toBe('none')
    })

    test('falls back to the app’s sign-in page with a 303 if AuthKit returns', async () => {
      const { POST, signOutMock } = await loadRoute()
      signOutMock.mockResolvedValue(undefined)

      const response = await POST(post(origin))

      expect(response.status).toBe(303)
      expect(response.headers.get('location')).toBe(`${origin}/auth`)
      expect(signOutMock).toHaveBeenCalledWith({ returnTo: `${origin}/auth` })
    })
  })

  test('leaves someone who has signed in since signed in, and takes the page to them', async () => {
    const { POST, signOutMock } = await loadRoute()
    mockJar.jar.set('olivetti-account', 'user-b')

    const response = await POST(post('http://localhost:3000', 'user-a'))

    expect(signOutMock).not.toHaveBeenCalled()
    expect(mockJar.store.get('olivetti-account')?.value).toBe('user-b')
    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toBe('http://localhost:3000/')
  })

  test.each([
    ['deleted', '/auth?notice=account_deleted'],
    ['missing', '/auth'],
  ])('an account that is gone (%s) never goes by WorkOS, whose page is blank for it', async (gone, landsOn) => {
    const { POST, signOutMock, redirect } = await loadRoute()
    signOutMock.mockImplementation(async () => redirect(LOGOUT_URL))
    mockJar.jar.set('olivetti-account', 'user-a')

    const response = await POST(post('http://localhost:3000', 'user-a', { gone }))

    expect(signOutMock).toHaveBeenCalledTimes(1)
    expect(mockJar.store.get('olivetti-account')?.value).toBe('none')
    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toBe(`http://localhost:3000${landsOn}`)
  })

  test.each([
    ['just deleted', 'user-a', 'deleted'],
    ['found missing', 'user-a', 'missing'],
    ['found missing with no account cookie', 'none', 'missing'],
  ])('an account %s signs out nobody who has signed in since', async (_name, account, gone) => {
    const { POST, signOutMock } = await loadRoute()
    mockJar.jar.set('olivetti-account', 'user-b')

    const response = await POST(post('http://localhost:3000', account, { gone }))

    expect(signOutMock).not.toHaveBeenCalled()
    expect(mockJar.store.get('olivetti-account')?.value).toBe('user-b')
    expect(response.headers.get('location')).toBe('http://localhost:3000/')
  })

  test.each([
    ['their own account', 'user-a', 'user-a'],
    ['a session from before the account cookie', 'user-a', undefined],
    ['a session already over', 'user-a', 'none'],
    ['a page that never learned its account', undefined, 'user-a'],
  ])('signs out %s', async (_name, account, mark) => {
    const { POST, signOutMock } = await loadRoute()
    if (mark) mockJar.jar.set('olivetti-account', mark)

    await POST(post('http://localhost:3000', account))

    expect(signOutMock).toHaveBeenCalledTimes(1)
    expect(mockJar.store.get('olivetti-account')?.value).toBe('none')
  })

  test('passes on any failure that is not a redirect', async () => {
    const { POST, signOutMock } = await loadRoute()
    const error = new Error('WorkOS unavailable')
    signOutMock.mockRejectedValue(error)

    await expect(
      POST(post('http://localhost:3000'))
    ).rejects.toBe(error)
  })

  test.each([
    ['another site', 'https://evil.example'],
    ['no origin at all', null],
  ])('refuses a post from %s, leaving the session alone', async (_name, origin) => {
    const { POST, signOutMock } = await loadRoute()

    const response = await POST(post(origin))

    expect(response.status).toBe(403)
    expect(signOutMock).not.toHaveBeenCalled()
    expect(mockJar.names()).toEqual([])
  })
})
