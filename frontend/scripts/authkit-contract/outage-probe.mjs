/**
 * Runs the installed AuthKit's `authkit()` (what proxy.ts calls) against a
 * local stand-in for WorkOS, and prints, for each way a session can fail,
 * whether AuthKit found a user and whether it deleted the session cookie.
 * proxy.ts tells a WorkOS outage from a sign-out by exactly that, so
 * __tests__/authkitOutageContract.test.ts checks it on every run.
 *
 *   node --import ./scripts/authkit-contract/register.mjs scripts/authkit-contract/outage-probe.mjs
 */
import { createRequire } from 'node:module'
import { SignJWT } from 'jose'
import { sealData, unsealData } from 'iron-session'
import { PASSWORD, expiredToken, sealSession as seal, startWorkos, tokenExpiring } from './fake-workos.mjs'

let mode = { jwks: 'ok', refresh: 'ok' }
const workos = await startWorkos({
  get jwksDown() { return mode.jwks === 'down' },
  onRefresh: () => (mode.refresh === 'ok' ? 'refresh-2' : mode.refresh),
})
// After the environment: AuthKit reads it when it loads.
const { NextRequest } = await import('next/server')
const { authkit } = await import('@workos-inc/authkit-nextjs')
const authkitIron = createRequire(import.meta.resolve('@workos-inc/authkit-nextjs'))('iron-session')

const foreignSignature = await new SignJWT({}).setProtectedHeader({ alg: 'HS256', kid: 'k1' })
  .setSubject('user_A').setExpirationTime('5m').sign(new TextEncoder().encode('another-key-of-at-least-32-bytes!!'))

// AuthKit keeps the signing keys once fetched, so the keys-down case runs first.
const cases = [
  ['signing keys unreachable', await seal(await tokenExpiring('5m')), { jwks: 'down', refresh: 'ok' }],
  ['valid session', await seal(await tokenExpiring('5m')), { jwks: 'ok', refresh: 'ok' }],
  ['expired token, refresh works', await seal(await expiredToken()), { jwks: 'ok', refresh: 'ok' }],
  ['expired token, refresh service down', await seal(await expiredToken()), { jwks: 'ok', refresh: 'down' }],
  ['expired token, refresh refused', await seal(await expiredToken()), { jwks: 'ok', refresh: 'refused' }],
  ['invalid token', await seal(foreignSignature), { jwks: 'ok', refresh: 'ok' }],
  ['unreadable cookie', 'not-a-sealed-value', { jwks: 'ok', refresh: 'ok' }],
  ['cookie sealed with another password', await sealData({ accessToken: 'a' }, { password: 'z'.repeat(40) }), { jwks: 'ok', refresh: 'ok' }],
]

const results = {}
const attempt = {
  challenge: 'email-verification',
  pendingAuthenticationToken: 'synthetic-pending-token',
  email: 'a@example.com',
  next: '/projects',
  emailVerificationId: undefined,
}
const sealOptions = { password: PASSWORD, ttl: 600 }
const previousSeal = await authkitIron.sealData(attempt, sealOptions)
const currentSeal = await sealData(attempt, sealOptions)
const expectedAttempt = JSON.stringify(attempt)
results['mixed iron-session compatibility'] = {
  existingAttempt: JSON.stringify(await unsealData(previousSeal, sealOptions)) === expectedAttempt,
  rollback: JSON.stringify(await authkitIron.unsealData(currentSeal, sealOptions)) === expectedAttempt,
}
for (const [name, cookie, nextMode] of cases) {
  mode = nextMode
  const { session, headers } = await authkit(
    new NextRequest('http://localhost:3000/editor/x', { headers: { cookie: `wos-session=${cookie}` } })
  )
  results[name] = {
    user: session.user?.id ?? null,
    cookieDeleted: headers.getSetCookie().some((value) => value.split(';')[0].trim() === 'wos-session='),
  }
  if (session.user) {
    // Covers reading an existing v10-style seal as well as SDK v12's refresh response.
    results[`${name} timestamps`] = Object.fromEntries(
      ['createdAt', 'updatedAt', 'lastSignInAt'].map((key) => {
        const value = session.user[key]
        return [key, value instanceof Date && Number.isFinite(value.getTime())]
      })
    )
  }
}
workos.close()
process.stdout.write(JSON.stringify(results))
