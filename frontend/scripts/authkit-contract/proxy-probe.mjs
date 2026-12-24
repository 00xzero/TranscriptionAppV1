/**
 * Runs our own proxy.ts on the installed AuthKit against a local stand-in for
 * WorkOS, keeping cookies as a browser would, and prints how each request was
 * answered. Someone comes back after a break: the proxy renews the session on
 * the page load, and that renewal must reach the browser, because WorkOS
 * refuses a used refresh token once its 30 seconds are over. Then WorkOS stops
 * answering for a while: the proxy must not wait for it, nor cost the session.
 *
 *   node --import ./scripts/authkit-contract/register.mjs scripts/authkit-contract/proxy-probe.mjs
 */
import { expiredToken, sealSession, startWorkos } from './fake-workos.mjs'

const issued = new Map()
let graceOver = false
let stalled = false
const workos = await startWorkos({
  // Already due for renewal (AuthKit renews with under 30 s left), so every
  // request here has to renew again, with whatever refresh token it was left.
  tokenLife: '10s',
  onRefresh(token) {
    if (stalled) return 'stalled'
    if (issued.has(token)) return graceOver ? 'refused' : issued.get(token)
    issued.set(token, `refresh-${issued.size + 2}`)
    return issued.get(token)
  },
})
const { NextRequest } = await import('next/server')
const { proxy } = await import('@/proxy')

const jar = { 'wos-session': await sealSession(await expiredToken()), 'olivetti-account': 'app-user-a' }

async function visit(headers = {}, path = '/projects') {
  const cookie = Object.entries(jar).map(([name, value]) => `${name}=${value}`).join('; ')
  const method = headers['next-action'] ? 'POST' : 'GET'
  const response = await proxy(new NextRequest(`http://localhost:3000${path}`, { method, headers: { cookie, ...headers } }))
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

// The proxy's 8 s limit, sped up; the SDK's own 60 s a try is left as it is.
const { setTimeout: realSetTimeout } = globalThis
globalThis.setTimeout = (run, ms, ...args) => realSetTimeout(run, ms === 8_000 ? 200 : ms, ...args)
stalled = true
results.stalledLoad = await visit()
results.stalledFinish = await visit({}, '/auth/finish?to=%2Fprojects')
stalled = false
results.recovered = await visit({}, '/auth/finish?to=%2Fprojects')
// The renewals left behind would keep this process alive.
process.stdout.write(JSON.stringify(results), () => process.exit(0))
