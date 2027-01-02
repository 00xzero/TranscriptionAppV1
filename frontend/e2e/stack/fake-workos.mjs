// A stand-in for WorkOS: accounts with a password, emailed codes, sessions
// that renew, and the same error shapes the real API answers with.
import { createHash, createPublicKey, randomBytes, randomUUID } from 'node:crypto'
import { SignJWT, importJWK } from 'jose'
import { WORKOS_CLIENT_ID, WORKOS_ISSUER, FAKES_URL } from './config.mjs'
import { newKey, stepNow, totp } from './totp.mjs'

const NOW = '2026-10-01T12:00:00.000Z'
/** Stands in for the QR code: the tests type the key. */
const BLANK_GIF = 'R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=='
/** A code to confirm an address. A test reads it as a person would read the email. */
const newCode = () => String(Math.floor(100000 + Math.random() * 900000))

export function fakeWorkos(privateJwk) {
  const { d, p, q, dp, dq, qi, ...publicJwk } = privateJwk
  createPublicKey({ key: publicJwk, format: 'jwk' }) // throws if the key is not one
  /** By email. */
  const accounts = new Map()
  const refreshTokens = new Map()
  const pending = new Map()
  const oauthCodes = new Map()
  const resets = new Map()
  /** Authenticator apps, and the questions put to them, by id. */
  const factors = new Map()
  const challenges = new Map()
  /** Sessions of people who were deleted. */
  const goneSessions = new Set()

  const byId = (id) => [...accounts.values()].find((account) => account.user.id === id)

  function create({ email, password, verified = true, tokenLife = '5m' }) {
    const account = {
      password,
      verified,
      tokenLife,
      /** 'ok', 'down' (an outage), or 'over' (the session was ended). */
      sessions: 'ok',
      /** Each sign-in, by session id, until it is ended. */
      signedIn: new Map(),
      /** The providers it has come through. */
      providers: new Set(),
      code: null,
      user: {
        object: 'user', id: `user_${randomUUID().replaceAll('-', '')}`, email, email_verified: verified,
        first_name: null, last_name: null, profile_picture_url: null, last_sign_in_at: null,
        external_id: null, metadata: {}, locale: null, created_at: NOW, updated_at: NOW,
      },
    }
    accounts.set(email, account)
    return account
  }

  async function session(account, { body, sid = `session_${randomUUID()}`, method = 'Password' }) {
    const refresh = `refresh_${randomUUID()}`
    if (!account.signedIn.has(sid)) {
      const at = new Date().toISOString()
      account.signedIn.set(sid, {
        object: 'session', id: sid, user_id: account.user.id, status: 'active', auth_method: method === 'Password' ? 'password' : 'oauth',
        ip_address: body.ip_address ?? null, user_agent: body.user_agent ?? null,
        expires_at: new Date(Date.now() + 86_400_000).toISOString(), ended_at: null, created_at: at, updated_at: at,
      })
    }
    refreshTokens.set(refresh, { account, sid })
    const key = await importJWK(privateJwk, 'RS256')
    const token = await new SignJWT({ sid, role: 'authenticated', client_id: WORKOS_CLIENT_ID })
      .setProtectedHeader({ alg: 'RS256', kid: privateJwk.kid })
      .setIssuer(WORKOS_ISSUER).setSubject(account.user.id).setIssuedAt()
      .setExpirationTime(account.tokenLife).setJti(randomUUID()).sign(key)
    return [200, { user: account.user, organization_id: null, access_token: token, refresh_token: refresh, authentication_method: method }]
  }

  function askForCode(account) {
    account.code = newCode()
    const token = randomUUID()
    const verificationId = `email_verification_${randomUUID()}`
    pending.set(token, account)
    pending.set(verificationId, account)
    return [403, {
      code: 'email_verification_required', message: 'Email ownership must be verified before authentication.',
      email: account.user.email, email_verification_id: verificationId, pending_authentication_token: token,
    }]
  }

  const factorsOf = (account) => [...factors.values()].filter((factor) => factor.account === account && factor.confirmedAt)
  const factorJson = ({ id, account, key, confirmedAt }, withKey) => ({
    object: 'authentication_factor', id, user_id: account.user.id, type: 'totp', created_at: NOW, updated_at: confirmedAt ?? NOW,
    totp: { issuer: 'Olivetti', user: account.user.email, ...(withKey && { secret: key, qr_code: `data:image/gif;base64,${BLANK_GIF}`, uri: `otpauth://totp/Olivetti?secret=${key}` }) },
  })

  /** A newer challenge for the same app ends the older ones, as at WorkOS. */
  function challenge(factor) {
    const id = `auth_challenge_${randomUUID()}`
    for (const old of challenges.values()) if (old.factor === factor) old.over = true
    challenges.set(id, { factor, wrong: 0, over: false })
    return { object: 'authentication_challenge', id, created_at: NOW, updated_at: NOW, expires_at: NOW, authentication_factor_id: factor.id }
  }

  /** 'right', 'wrong', or the error WorkOS answers. Three wrong ones end it, and a code works once. */
  function check(asked, code) {
    const factor = asked && factors.get(asked.factor.id)
    if (!factor) return [404, { code: 'entity_not_found', message: 'Not found' }]
    if (asked.over) return [400, { code: 'one_time_code_expired', message: 'Expired.' }]
    if (asked.wrong >= 3) return [400, { code: 'one_time_code_too_many_attempts', message: 'Too many attempts.' }]
    const now = stepNow()
    const step = [now - 2, now - 1, now, now + 1, now + 2].find((each) => each > factor.lastStep && totp(factor.key, each) === code)
    if (step === undefined) {
      asked.wrong += 1
      return 'wrong'
    }
    factor.lastStep = step
    return 'right'
  }

  /** Signed in, unless they have an authenticator app: then its code is asked for first, whichever way they came. */
  function enter(account, options) {
    const on = factorsOf(account)
    if (on.length === 0) return session(account, options)
    const token = randomUUID()
    pending.set(token, { account, options })
    return [403, {
      code: 'mfa_challenge', message: 'The user must complete an MFA challenge to finish authenticating.',
      pending_authentication_token: token, user: account.user, authentication_factors: on.map(({ id }) => ({ id, type: 'totp' })),
    }]
  }

  async function authenticate(body) {
    switch (body.grant_type) {
      case 'password': {
        const account = accounts.get(body.email)
        if (!account || account.password !== body.password) {
          return [400, { code: 'invalid_credentials', message: 'Invalid credentials.' }]
        }
        return account.verified ? enter(account, { body }) : askForCode(account)
      }
      case 'refresh_token': {
        const found = refreshTokens.get(body.refresh_token)
        if (!found || found.account.sessions === 'over' || !found.account.signedIn.has(found.sid)) {
          return [400, { error: 'invalid_grant', error_description: 'Session has already ended.' }]
        }
        if (found.account.sessions === 'down') return [503, { message: 'Service unavailable' }]
        return session(found.account, { body, sid: found.sid })
      }
      case 'urn:workos:oauth:grant-type:email-verification:code': {
        const account = pending.get(body.pending_authentication_token)
        if (!account) return [400, { code: 'invalid_pending_authentication_token', message: 'Invalid token.' }]
        if (account.code !== body.code) return [400, { code: 'invalid_one_time_code', message: 'Invalid code.' }]
        account.verified = account.user.email_verified = true
        pending.delete(body.pending_authentication_token)
        return enter(account, { body })
      }
      case 'urn:workos:oauth:grant-type:mfa-totp': {
        const signingIn = pending.get(body.pending_authentication_token)
        if (!signingIn?.options) return [400, { code: 'invalid_pending_authentication_token', message: 'Invalid token.' }]
        const asked = challenges.get(body.authentication_challenge_id)
        const answer = check(asked?.factor.account === signingIn.account ? asked : null, body.code)
        if (answer === 'wrong') return [400, { code: 'invalid_one_time_code', message: 'Invalid one-time code' }]
        if (answer !== 'right') return answer
        pending.delete(body.pending_authentication_token)
        return session(signingIn.account, signingIn.options)
      }
      case 'authorization_code': {
        const attempt = oauthCodes.get(body.code)
        oauthCodes.delete(body.code)
        // Only whoever began the sign-in holds the text this was made from.
        const challenge = createHash('sha256').update(body.code_verifier ?? '').digest('base64url')
        if (!attempt || attempt.challenge !== challenge) return [400, { error: 'invalid_grant', error_description: 'The code is invalid.' }]
        return enter(attempt.account, { body, method: 'GoogleOAuth' })
      }
      default:
        return [400, { error: 'unsupported_grant_type', error_description: String(body.grant_type) }]
    }
  }

  /** Answers `[status, body]`, `{ redirect, cookie? }`, or null for an address WorkOS doesn't have. */
  async function handle(method, url, headers, body) {
    const path = url.pathname
    if (path === `/sso/jwks/${WORKOS_CLIENT_ID}`) return [200, { keys: [publicJwk] }]
    if (path.endsWith('/.well-known/openid-configuration')) {
      return [200, { issuer: WORKOS_ISSUER, jwks_uri: `${FAKES_URL}/sso/jwks/${WORKOS_CLIENT_ID}` }]
    }
    if (path === '/user_management/sessions/revoke') {
      const account = [...accounts.values()].find(({ signedIn }) => signedIn.has(body.session_id))
      if (!account) return [404, { code: 'entity_not_found', message: 'Not found' }]
      account.signedIn.delete(body.session_id)
      return [200, {}]
    }
    const person = path.match(/^\/user_management\/users\/([^/]+)(?:\/(identities|sessions|auth_factors))?$/)
    const found = person && byId(person[1])
    if (found && person[2] === 'sessions') {
      return [200, { object: 'list', data: [...found.signedIn.values()].reverse(), list_metadata: { before: null, after: null } }]
    }
    if (found && person[2] === 'auth_factors') {
      if (method === 'GET') return [200, { object: 'list', data: factorsOf(found).map((factor) => factorJson(factor)), list_metadata: { before: null, after: null } }]
      const factor = { id: `auth_factor_${randomUUID()}`, account: found, key: newKey(randomBytes), confirmedAt: null, lastStep: 0 }
      factors.set(factor.id, factor)
      return [201, { authentication_factor: factorJson(factor, true), authentication_challenge: challenge(factor) }]
    }
    const [, kind, id] = path.match(/^\/auth\/(factors|challenges)\/([^/]+)(?:\/(?:challenge|verify))?$/) ?? []
    if (kind === 'factors') {
      if (!factors.has(id)) return [404, { code: 'entity_not_found', message: 'Not found' }]
      if (method === 'POST') return [201, challenge(factors.get(id))]
      factors.delete(id)
      return [200, null]
    }
    if (kind === 'challenges') {
      const asked = challenges.get(id)
      const answer = check(asked, body.code)
      if (Array.isArray(answer)) return answer
      if (answer === 'right') asked.factor.confirmedAt ??= new Date().toISOString()
      return [201, { valid: answer === 'right', challenge: { object: 'authentication_challenge', id, created_at: NOW, updated_at: NOW, authentication_factor_id: asked.factor.id } }]
    }
    if (found && person[2] === 'identities') {
      return [200, [...found.providers].map((provider) => ({ idp_id: randomUUID(), type: 'OAuth', provider }))]
    }
    if (found && method === 'PUT') {
      for (const part of ['first_name', 'last_name']) if (body[part] !== undefined) found.user[part] = body[part] || null
      return [200, found.user]
    }
    if (person && !person[2] && method === 'DELETE') {
      if (!found) return [404, { code: 'entity_not_found', message: 'Not found' }]
      if (found.sessions === 'down') return [503, { message: 'Service unavailable' }]
      // Their sessions go too, and the address is free again.
      for (const sid of found.signedIn.keys()) goneSessions.add(sid)
      found.signedIn.clear()
      accounts.delete(found.user.email)
      return [200, null]
    }
    if (path === '/user_management/sessions/logout') {
      // A blank page, as WorkOS answers for someone it has deleted.
      if (goneSessions.has(url.searchParams.get('session_id'))) return [200, null]
      for (const { signedIn } of accounts.values()) signedIn.delete(url.searchParams.get('session_id'))
      return { redirect: url.searchParams.get('return_to') }
    }
    if (path === '/user_management/authorize') {
      // The provider's own page is skipped: someone new is signed in there, and
      // the browser remembers them, as it does at Google.
      const provider = url.searchParams.get('provider').toLowerCase()
      const known = headers.cookie?.match(new RegExp(`${provider}=([^;]+)`))?.[1]
      const email = known ?? `${provider}-${randomUUID()}@example.test`
      const code = randomUUID()
      const account = accounts.get(email) ?? create({ email, password: null })
      account.providers.add(url.searchParams.get('provider'))
      oauthCodes.set(code, {
        account,
        challenge: url.searchParams.get('code_challenge'),
      })
      return {
        redirect: `${url.searchParams.get('redirect_uri')}?code=${code}&state=${encodeURIComponent(url.searchParams.get('state'))}`,
        cookie: `${provider}=${email}; Path=${path}; HttpOnly`,
      }
    }
    if (path === '/user_management/authenticate') return authenticate(body)
    if (path === '/user_management/users' && method === 'POST') {
      if (accounts.has(body.email)) {
        return [400, { code: 'user_creation_error', message: 'Could not create user.', errors: [{ code: 'email_not_available', message: 'This email is not available.' }] }]
      }
      return [201, create({ email: body.email, password: body.password, verified: false }).user]
    }
    if (path.startsWith('/user_management/email_verification/')) {
      const id = path.split('/').pop()
      const account = pending.get(id)
      if (!account) return [404, { code: 'entity_not_found', message: 'Not found' }]
      return [200, { object: 'email_verification', id, user_id: account.user.id, email: account.user.email, expires_at: NOW, created_at: NOW, updated_at: NOW }]
    }
    if (path.endsWith('/email_verification/send')) {
      const account = byId(path.split('/')[3])
      account.code = newCode()
      return [200, { user: account.user }]
    }
    if (path === '/user_management/password_reset') {
      const account = accounts.get(body.email)
      if (!account) return [404, { code: 'entity_not_found', message: 'Not found' }]
      account.resetToken = randomUUID()
      resets.set(account.resetToken, account)
      return [201, { object: 'password_reset', id: randomUUID(), user_id: account.user.id, email: body.email, password_reset_token: account.resetToken, password_reset_url: '', expires_at: NOW, created_at: NOW }]
    }
    if (path === '/user_management/password_reset/confirm') {
      const account = resets.get(body.token)
      if (!account) return [400, { code: 'password_reset_token_not_found', message: 'Not found', errors: [] }]
      resets.delete(body.token)
      account.password = body.new_password
      return [200, { user: account.user }]
    }
    return null
  }

  return {
    handle,
    create,
    /** What a test may see or change: an account's emailed code, reset token, session state and token life. */
    account: (email) => accounts.get(email),
  }
}
