/** @vitest-environment node */
import { describe, expect, test } from 'vitest'

import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { SESSION_OVER_MESSAGE } from '@/contracts/auth'

// proxy.ts tells a WorkOS outage from a sign-out by whether AuthKit deleted
// the session cookie. This runs the installed AuthKit itself (every other
// test has a double) against a local stand-in for WorkOS, so an AuthKit
// upgrade that changes that answer fails here.
function runProbe(name: string) {
  return JSON.parse(
    execFileSync(
      process.execPath,
      ['--no-warnings', '--import', './scripts/authkit-contract/register.mjs', `scripts/authkit-contract/${name}.mjs`],
      { cwd: path.resolve(__dirname, '..'), encoding: 'utf8', timeout: 30_000 }
    )
  )
}

describe('AuthKit, as proxy.ts relies on it', () => {
  const results = runProbe('outage-probe') as Record<string, { user: string | null; cookieDeleted: boolean }>

  test('existing attempt seals and rollback remain compatible with AuthKit\'s sealing dependency', () => {
    expect(results['mixed iron-session compatibility']).toEqual({ existingAttempt: true, rollback: true })
  })

  test.each(['signing keys unreachable', 'expired token, refresh service down'])(
    'an outage (%s) finds no user and keeps the session cookie',
    (name) => {
      expect(results[name]).toEqual({ user: null, cookieDeleted: false })
    }
  )

  test.each([
    'expired token, refresh refused',
    'invalid token',
    'unreadable cookie',
    'cookie sealed with another password',
  ])('a session that is over (%s) finds no user and deletes the cookie', (name) => {
    expect(results[name]).toEqual({ user: null, cookieDeleted: true })
  })

  test.each(['valid session', 'expired token, refresh works'])('a working session (%s) finds the user', (name) => {
    expect(results[name]).toEqual({ user: 'user_A', cookieDeleted: false })
  })

  test.each(['valid session', 'expired token, refresh works'])(
    '%s returns valid SDK v12 user timestamps, including from existing seals',
    (name) => {
      expect(results[`${name} timestamps`]).toEqual({
        createdAt: true,
        updatedAt: true,
        lastSignInAt: true,
      })
    }
  )
})

describe('proxy.ts on the installed AuthKit', () => {
  test('a session that is over leaves the page open, and reaches it as AuthKit’s token error', () => {
    expect(runProbe('session-over-probe')).toEqual({
      status: 401,
      cookies: ['wos-session=', 'olivetti-account=none'],
      url: '/editor/abc',
      leavesPage: false,
      tokenError: SESSION_OVER_MESSAGE,
    })
  })

  const results = runProbe('proxy-probe')

  test('coming back after a break, the renewed session reaches the browser and outlives the next refresh', () => {
    const signedIn = { status: 200, redirect: null, account: 'app-user-a', session: true }
    expect(results.load).toEqual({ ...signedIn, renewals: 1 })
    expect(results.laterRefresh).toEqual({ ...signedIn, renewals: 2 })
  })

  test('a WorkOS that never answers is an outage: it holds nothing up for long, and the session is there afterwards', () => {
    const unavailable = { status: 503, redirect: null, account: 'app-user-a', session: true, renewals: 2 }
    expect(results.stalledLoad).toEqual(unavailable)
    expect(results.stalledFinish).toEqual(unavailable)
    expect(results.recovered).toEqual({ ...unavailable, status: 200, renewals: 3 })
  })
})
