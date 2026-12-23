/**
 * What an open page is told once its session is over: our own proxy.ts's
 * answer to AuthKit's token refresh, read by the installed Next's Server
 * Action code, then by AuthKit's token store. AuthProvider relies on the page
 * staying, and on exactly our text arriving as AuthKit's token error.
 *
 *   node --import ./scripts/authkit-contract/register.mjs scripts/authkit-contract/session-over-probe.mjs
 */
import { createRequire, registerHooks } from 'node:module'
import { expiredToken, sealSession, startWorkos } from './fake-workos.mjs'

const workos = await startWorkos({ onRefresh: () => 'refused' })
const { NextRequest } = await import('next/server')
const { proxy } = await import('@/proxy')
const answer = await proxy(new NextRequest('http://localhost:3000/editor/abc', {
  method: 'POST',
  headers: { 'next-action': 'refresh', cookie: `wos-session=${await sealSession(await expiredToken())}; olivetti-account=app-user-a` },
}))
workos.close()
const written = answer.headers.getSetCookie().map((line) => line.split(';')[0]).filter((line) => !line.startsWith('wos-auth'))

// The little of a browser that Next's client code and AuthKit's store read.
globalThis.window = globalThis.self = globalThis
globalThis.location = new URL('http://localhost:3000/editor/abc')
globalThis.document = { documentElement: { dataset: {}, removeAttribute() {} }, cookie: '' }
globalThis.addEventListener = () => {}
globalThis.__webpack_require__ = Object.assign(() => ({}), { u: () => '' })
globalThis.fetch = async () => answer

registerHooks({
  resolve: (specifier, context, next) =>
    next(specifier.startsWith('react-server-dom-webpack/') ? `next/dist/compiled/${specifier}` : specifier, context),
  // AuthKit's actions, as Next's client would call them: they end as the proxy's answer did.
  load: (url, context, next) =>
    url.endsWith('/authkit-nextjs/dist/esm/actions.js')
      ? { format: 'module', shortCircuit: true, source: `
          export const getAccessTokenAction = async () => { throw globalThis.actionError }
          export const refreshAccessTokenAction = getAccessTokenAction` }
      : next(url, context),
})

const { serverActionReducer } = createRequire(import.meta.url)('next/dist/client/components/router-reducer/reducers/server-action-reducer.js')
const page = {
  canonicalUrl: '/editor/abc', tree: ['', {}], nextUrl: null, previousNextUrl: null, renderedSearch: '',
  pushRef: { pendingPush: false, mpaNavigation: false },
}
const after = await serverActionReducer(page, {
  actionId: 'refresh', actionArgs: [], resolve() {}, reject(error) { globalThis.actionError = error },
})

const { tokenStore } = await import(new URL('../../node_modules/@workos-inc/authkit-nextjs/dist/esm/components/tokenStore.js', import.meta.url).href)
await tokenStore.getAccessToken().catch(() => {})

process.stdout.write(JSON.stringify({
  status: answer.status,
  cookies: written,
  url: after.canonicalUrl,
  leavesPage: after.pushRef.mpaNavigation,
  tokenError: tokenStore.getSnapshot().error?.message ?? null,
}))
process.exit(0)
