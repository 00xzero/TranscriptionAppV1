import { vi } from 'vitest'
/**
 * Test double for `@workos-inc/authkit-nextjs` (sign-in is WorkOS's,
 * not ours to test). Mapped in vitest.config.mts. Signed out by
 * default; suites set `withAuth` / `authkit` results per test.
 */
import { NextResponse, type NextRequest } from 'next/server'

export const withAuth = vi.fn(async () => ({ user: null }))

export const refreshSession = vi.fn(async () => ({ user: null }))

export const authkit = vi.fn(async () => ({
  session: { user: null },
  headers: new Headers(),
}))

/** As AuthKit does: only browser-safe headers (cookies, cache control) reach the response. */
export const partitionAuthkitHeaders = vi.fn((request: NextRequest, authkitHeaders: Headers) => {
  const responseHeaders = new Headers()
  for (const [name, value] of authkitHeaders) {
    if (['set-cookie', 'cache-control', 'vary'].includes(name.toLowerCase())) responseHeaders.append(name, value)
  }
  return { requestHeaders: new Headers(request.headers), responseHeaders }
})

export const applyResponseHeaders = vi.fn((response: Response, responseHeaders: Headers) => {
  for (const [name, value] of responseHeaders) response.headers.append(name, value)
  return response
})

/** As AuthKit does: the answer carries AuthKit's browser-safe headers. */
export const handleAuthkitHeaders = vi.fn(
  (request: NextRequest, authkitHeaders: Headers, options?: { redirect?: string | URL }) =>
    applyResponseHeaders(
      options?.redirect
        ? NextResponse.redirect(new URL(options.redirect, request.url))
        : NextResponse.next({ request }),
      partitionAuthkitHeaders(request, authkitHeaders).responseHeaders
    )
)

export const signOut = vi.fn(async (_options?: { returnTo?: string }) => undefined)

export const saveSession = vi.fn(async (_session: unknown, _url: string) => undefined)

/** The WorkOS client; suites stub the calls they need. */
export const mockWorkOS = {
  userManagement: {
    authenticateWithPassword: vi.fn(),
    authenticateWithEmailVerification: vi.fn(),
    authenticateWithRadarEmailChallenge: vi.fn(),
    authenticateWithTotp: vi.fn(),
    authenticateWithCode: vi.fn(),
    createUser: vi.fn(),
    getEmailVerification: vi.fn(),
    sendVerificationEmail: vi.fn(),
    createPasswordReset: vi.fn(),
    resetPassword: vi.fn(),
    updateUser: vi.fn(),
    getUserIdentities: vi.fn(),
    listSessions: vi.fn(),
    revokeSession: vi.fn(),
    getAuthorizationUrl: vi.fn(
      (options: { provider: string; state: string; codeChallenge: string }) =>
        `https://api.workos.test/authorize?provider=${options.provider}&state=${options.state}&code_challenge=${options.codeChallenge}`
    ),
  },
  multiFactorAuth: {
    createUserAuthFactor: vi.fn(),
    listUserAuthFactors: vi.fn(async () => ({ autoPagination: async () => [] as { id: string }[] })),
    challengeFactor: vi.fn(),
    verifyChallenge: vi.fn(),
    deleteFactor: vi.fn(),
  },
  pkce: {
    generate: vi.fn(async () => ({
      codeVerifier: 'v'.repeat(43),
      codeChallenge: 'challenge-123',
      codeChallengeMethod: 'S256',
    })),
  },
}

export const getWorkOS = vi.fn(() => mockWorkOS)
