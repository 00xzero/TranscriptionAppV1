/**
 * A local stand-in for WorkOS, for the probes here: signing keys, and refresh
 * tokens answered by `onRefresh(refreshToken)`. Importing it points AuthKit's
 * environment at it, so import AuthKit (or anything using it) only afterwards.
 */
import http from 'node:http'
import { SignJWT, exportJWK, generateKeyPair } from 'jose'
import { sealData } from 'iron-session'

export const PASSWORD = 'contract-cookie-password-at-least-32-chars'
export const user = {
  object: 'user',
  id: 'user_A',
  email: 'a@example.com',
  created_at: '2026-10-01T12:00:00.000Z',
  updated_at: '2026-10-02T12:00:00.000Z',
  last_sign_in_at: '2026-10-03T12:00:00.000Z',
}

const { publicKey, privateKey } = await generateKeyPair('RS256')
const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' }

export const tokenExpiring = (exp) =>
  new SignJWT({ sid: 'session_1' }).setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setSubject(user.id).setIssuedAt().setExpirationTime(exp).sign(privateKey)
/** A token that ran out a minute ago. */
export const expiredToken = () => tokenExpiring(Math.floor(Date.now() / 1000) - 60)

/** A session cookie holding this access token, as AuthKit seals it. */
export const sealSession = (accessToken) =>
  sealData({
    accessToken,
    refreshToken: 'refresh-1',
    user: {
      id: user.id,
      email: user.email,
      createdAt: user.created_at,
      updatedAt: user.updated_at,
      lastSignInAt: user.last_sign_in_at,
    },
  }, { password: PASSWORD })

/**
 * `answers.jwksDown`; `answers.onRefresh(token)`: 'down', 'refused', 'stalled'
 * (never answered) or the next refresh token; and `answers.tokenLife`, for the access tokens it hands out.
 */
export async function startWorkos(answers) {
  const server = http.createServer(async (request, response) => {
    const send = (status, body) => {
      response.writeHead(status, { 'content-type': 'application/json' })
      response.end(JSON.stringify(body))
    }
    if (request.url.startsWith('/sso/jwks/')) {
      return answers.jwksDown ? send(503, { message: 'down' }) : send(200, { keys: [jwk] })
    }
    if (request.url === '/user_management/authenticate') {
      let body = ''
      for await (const chunk of request) body += chunk
      const next = answers.onRefresh(JSON.parse(body).refresh_token)
      if (next === 'stalled') return
      if (next === 'down') return send(503, { message: 'down' })
      if (next === 'refused') return send(400, { error: 'invalid_grant', error_description: 'refresh token revoked' })
      return send(200, { user, access_token: await tokenExpiring(answers.tokenLife ?? '5m'), refresh_token: next })
    }
    send(404, {})
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  Object.assign(process.env, {
    WORKOS_API_HOSTNAME: '127.0.0.1',
    WORKOS_API_PORT: String(server.address().port),
    WORKOS_API_HTTPS: 'false',
    WORKOS_CLIENT_ID: 'client_contract',
    WORKOS_API_KEY: 'sk_test_contract',
    WORKOS_COOKIE_PASSWORD: PASSWORD,
    NEXT_PUBLIC_WORKOS_REDIRECT_URI: 'http://localhost:3000/auth/callback',
  })
  return server
}
