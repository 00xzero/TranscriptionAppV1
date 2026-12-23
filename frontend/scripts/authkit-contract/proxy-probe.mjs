/**
 * Runs our own proxy.ts on the installed AuthKit against a local stand-in for
 * WorkOS, keeping cookies as a browser would, and prints how each request was
 * answered. Someone comes back after a break: the proxy renews the session on
 * the page load, and that renewal must reach the browser, because WorkOS
 * refuses a used refresh token once its 30 seconds are over.
 *
 *   node --import ./scripts/authkit-contract/register.mjs scripts/authkit-contract/proxy-probe.mjs
 */
import { expiredToken, sealSession, startWorkos } from './fake-workos.mjs'

const issued = new Map()
let graceOver = false
const workos = await startWorkos({
  // Already due for renewal (AuthKit renews with under 30 s left), so every
  // request here has to renew again, with whatever refresh token it was left.
  tokenLife: '10s',
  onRefresh(token) {
    if (issued.has(token)) return graceOver ? 'refused' : issued.get(token)
    issued.set(token, `refresh-${issued.size + 2}`)
    return issued.get(token)
  },
})
const { NextRequest } = await import('next/server')
const { proxy } = await import('@/proxy')

const jar = { 'wos-session': await sealSession(await expiredToken()), 'olivetti-account': 'app-user-a' }

async function visit(headers = {}) {
  const cookie = Object.entries(jar).map(([name, value]) => `${name}=${value}`).join('; ')
  const method = headers['next-action'] ? 'POST' : 'GET'
  const response = await proxy(new NextRequest('http://localhost:3000/projects', { method, headers: { cookie, ...headers } }))
  for (const line of response.headers.getSetCookie()) {
    const [name, ...value] = line.split(';')[0].split('=')
    if (value.join('=')) jar[name] = value.join('=')
    else delete jar[name]
  }
  return {
    status: response.status,
    redirect: response.headers.get('location') ?? response.headers.get('x-action-redirect'),
    account: jar['olivetti-account'] ?? null,
    session: 'wos-session' in jar,
    renewals: issued.size,
  }
}

const results = { load: await visit() }
graceOver = true
results.laterRefresh = await visit({ 'next-action': 'refresh' })
workos.close()
process.stdout.write(JSON.stringify(results))
