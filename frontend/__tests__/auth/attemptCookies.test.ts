/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import '../helpers/authEnv'
import { sealData } from 'iron-session'
import { createCookieJar } from '../helpers/cookieJar'
import { codeAttempts, newAttemptId, oauthAttempts } from '@/lib/auth/attempt-cookies.server'

const mockJar = createCookieJar()
vi.mock('next/headers', () => ({ cookies: async () => mockJar.jar }))

const PASSWORD = process.env.WORKOS_COOKIE_PASSWORD!

const emailAttempt = (email = 'ada@example.com') => ({
  challenge: 'email-verification' as const,
  pendingAuthenticationToken: 'pending-1',
  email,
  emailVerificationId: 'email_verification_1',
  next: '/editor/abc',
})

describe('sign-in attempt cookies', () => {
  let now = Date.UTC(2026, 9, 28, 12)

  beforeEach(() => {
    mockJar.clear()
    vi.spyOn(Date, 'now').mockImplementation(() => now)
  })

  afterEach(() => vi.restoreAllMocks())

  test('a Google/Microsoft attempt is sealed under its own state, HttpOnly, Lax, scoped to /auth, for 10 minutes', async () => {
    const state = newAttemptId()
    await oauthAttempts.save({ state, provider: 'google', codeVerifier: 'v'.repeat(43), next: '/', signalsId: 'sig' })

    const stored = mockJar.store.get(`olivetti-oauth-${state}`)!
    expect(stored.value).not.toContain('v'.repeat(43))
    expect(stored.options).toEqual({ httpOnly: true, sameSite: 'lax', secure: false, path: '/auth', maxAge: 600 })
    await expect(oauthAttempts.read(state)).resolves.toMatchObject({ provider: 'google', signalsId: 'sig' })
  })

  // Strict would keep the cookie off the way back from Google or Microsoft, over https only.
  test('on https both kinds are Lax and Secure', async () => {
    vi.stubEnv('NEXT_PUBLIC_WORKOS_REDIRECT_URI', 'https://app.example/auth/callback')
    vi.resetModules()
    const hosted = await import('@/lib/auth/attempt-cookies.server')
    const state = newAttemptId()
    await hosted.oauthAttempts.save({ state, provider: 'google', codeVerifier: 'v'.repeat(43), next: '/' })
    const id = await hosted.codeAttempts.save(emailAttempt())

    for (const name of [`olivetti-oauth-${state}`, `olivetti-code-${id}`]) {
      expect(mockJar.store.get(name)!.options, name).toMatchObject({ httpOnly: true, sameSite: 'lax', secure: true })
    }
  })

  test('a code attempt keeps the pending token server-side; the page only gets its id', async () => {
    const id = (await codeAttempts.save(emailAttempt()))!

    expect(id).toMatch(/^[a-z0-9]+-[a-f0-9]{24}$/)
    expect(mockJar.store.get(`olivetti-code-${id}`)!.value).not.toContain('pending-1')
    await expect(codeAttempts.read(id)).resolves.toEqual(emailAttempt())
  })

  test('refuses a tampered, wrong-shaped, expired or unknown cookie', async () => {
    const id = (await codeAttempts.save(emailAttempt()))!
    const name = `olivetti-code-${id}`

    const sealed = mockJar.store.get(name)!.value
    // Alter the MAC, rather than the unsigned ~version suffix v9 ignores.
    const macStart = sealed.lastIndexOf('*') + 1
    const tampered = sealed.slice(0, macStart)
      + (sealed[macStart] === 'a' ? 'b' : 'a')
      + sealed.slice(macStart + 1)
    mockJar.store.set(name, { value: tampered })
    await expect(codeAttempts.read(id)).resolves.toBeNull()

    mockJar.store.set(name, { value: await sealData({ hello: 'world' }, { password: PASSWORD, ttl: 600 }) })
    await expect(codeAttempts.read(id)).resolves.toBeNull()

    mockJar.store.set(name, { value: await sealData(emailAttempt(), { password: PASSWORD, ttl: 600 }) })
    now += 11 * 60 * 1000
    await expect(codeAttempts.read(id)).resolves.toBeNull()

    await expect(codeAttempts.read('not-an-id')).resolves.toBeNull()
    await expect(oauthAttempts.read(newAttemptId())).resolves.toBeNull()
  })

  test('an unsigned version marker cannot reinterpret the authenticated attempt', async () => {
    const id = (await codeAttempts.save(emailAttempt()))!
    const name = `olivetti-code-${id}`
    const body = mockJar.store.get(name)!.value.split('~')[0]

    mockJar.store.set(name, { value: `${body}~1` })

    await expect(codeAttempts.read(id)).resolves.toEqual(emailAttempt())
  })

  test('two attempts stay independent, and clearing one leaves the other', async () => {
    const first = (await codeAttempts.save(emailAttempt('first@example.com')))!
    now += 1
    const second = (await codeAttempts.save(emailAttempt('second@example.com')))!

    await codeAttempts.clear(first)

    await expect(codeAttempts.read(first)).resolves.toBeNull()
    await expect(codeAttempts.read(second)).resolves.toMatchObject({ email: 'second@example.com' })
  })

  test('keeps at most five of each kind: a sixth replaces the oldest', async () => {
    const ids: string[] = []
    for (let i = 0; i < 6; i++) {
      now += 1000
      ids.push((await codeAttempts.save(emailAttempt(`person${i}@example.com`)))!)
    }
    const state = newAttemptId()
    await oauthAttempts.save({ state, provider: 'microsoft', codeVerifier: 'v'.repeat(43), next: '/' })

    const codes = mockJar.names().filter((name) => name.startsWith('olivetti-code-'))
    expect(codes).toHaveLength(5)
    await expect(codeAttempts.read(ids[0])).resolves.toBeNull()
    await expect(codeAttempts.read(ids[5])).resolves.toMatchObject({ email: 'person5@example.com' })
    // The other kind is counted on its own.
    await expect(oauthAttempts.read(state)).resolves.toMatchObject({ provider: 'microsoft' })
  })

  test('refuses an attempt that would not fit in a cookie, says how big it was, and keeps the older ones', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const kept: (string | null)[] = []
    for (let i = 0; i < 5; i++) {
      now += 1000
      kept.push(await codeAttempts.save(emailAttempt(`person${i}@example.com`)))
    }
    const before = mockJar.names()

    now += 1000
    await expect(codeAttempts.save({ ...emailAttempt(), pendingAuthenticationToken: 'p'.repeat(3000) })).resolves.toBeNull()
    const state = newAttemptId()
    await expect(
      oauthAttempts.save({ state, provider: 'google', codeVerifier: 'v'.repeat(43), next: '/', signalsId: 's'.repeat(4000) })
    ).resolves.toBe(false)

    expect(mockJar.names()).toEqual(before)
    await expect(codeAttempts.read(kept[0]!)).resolves.not.toBeNull()
    expect(JSON.parse(warn.mock.calls[0][1])).toMatchObject({
      event: 'auth.attempt-cookie.refused', category: 'too-large', bytes: expect.any(Number),
    })
  })

  test('the whole line counts, name and attributes included, up to 4,096 bytes', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { setCookieLine } = await vi.importActual<typeof import('@/lib/auth/set-cookie.server')>('@/lib/auth/set-cookie.server')
    let largest = 0
    // The sealed value grows in steps, so walk up to the first that is refused.
    for (let length = 2400; ; length += 16) {
      const id = await codeAttempts.save({ ...emailAttempt(), pendingAuthenticationToken: 'p'.repeat(length) })
      if (!id) break
      const { value, options } = mockJar.store.get(`olivetti-code-${id}`)!
      largest = setCookieLine(`olivetti-code-${id}`, value, options).length
      mockJar.clear()
    }
    expect(largest).toBeLessThanOrEqual(4096)
    expect(largest).toBeGreaterThan(4096 - 64)
  })
})
