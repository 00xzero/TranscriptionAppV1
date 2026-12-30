/**
 * Next.js Proxy for WorkOS AuthKit.
 *
 * - Skips session processing for `/api/inngest` and `/api/webhooks/` requests,
 *   whose handlers check their callers themselves, and for the local tunnel's
 *   signed media links, which Storage checks
 * - Refreshes the AuthKit session on other matched requests (so `withAuth()`
 *   works in routes and pages)
 * - Protects every page but the sign-in pages; API routes answer signed-out
 *   requests themselves
 * - Sends signed-out visitors to our sign-in page
 *   (app/auth/page.tsx), which returns them to the page they asked for; an
 *   open page whose session ended is told so instead, and keeps its work
 * - Never treats a WorkOS outage as being signed out (see `sessionUnconfirmed`),
 *   and counts a WorkOS that doesn't answer in time as one (see `readSession`)
 */
import {
  applyResponseHeaders,
  authkit,
  handleAuthkitHeaders,
  partitionAuthkitHeaders,
} from '@workos-inc/authkit-nextjs'
import { NextRequest, NextResponse } from 'next/server'
import { SESSION_OVER_MESSAGE } from '@/contracts/auth'
import { renewedAccountMark, signedOutMark } from '@/lib/auth/account-marker.server'
import { authDiagnostics } from '@/lib/auth/diagnostics'
import { signInPath } from '@/lib/auth/sign-in-page'

// Routes that should be excluded from auth redirect logic (callbacks, etc).
// Sign-out is posted by signed-in visitors, so it must not bounce to /;
// finish and the OAuth callback check the session themselves; and a reset
// link must work whoever is signed in.
const CALLBACK_ROUTES = ['/auth/callback', '/auth/finish', '/auth/sign-out', '/auth/oauth', '/auth/reset-password']

const SESSION_COOKIE = process.env.WORKOS_COOKIE_NAME || 'wos-session'

const AUTH_UNAVAILABLE_CODE = 'AUTH_UNAVAILABLE'
const AUTH_UNAVAILABLE_MESSAGE = 'Sign-in is unavailable right now. Try again shortly.'
const RETRY_SECONDS = 5

// A page load while the session can't be confirmed: it tries again by itself,
// and the session cookie is still there when WorkOS answers.
const UNAVAILABLE_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="${RETRY_SECONDS}">
<title>Trying again · Olivetti</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 16px;
    font: 16px/1.5 system-ui, sans-serif; background: Canvas; color: CanvasText; }
  p { margin: 0; max-width: 28rem; text-align: center; }
</style>
</head>
<body><p>Can't reach sign-in right now — trying again.</p></body>
</html>`

/**
 * How long a session renewal may hold a request. The WorkOS SDK alone would
 * wait a minute, four times over. Longer than a normal renewal and the SDK's
 * quick retries need, and well under the 20 s an open page waits for a token.
 */
const SESSION_LIMIT_MS = 8_000

/**
 * AuthKit's answer or, once the limit is up, what it answers when a renewal
 * fails for a moment: no user, and the session cookie kept. Asking it about the
 * same request without its session gives exactly that, with the headers
 * `withAuth()` needs, and without calling WorkOS as this app is set up.
 *
 * The renewal left behind can't be cancelled; its answer is dropped. That
 * doesn't cost the session: by default WorkOS gives a server with an API
 * key the same refresh token back, so the next request renews with it again.
 */
async function readSession(request: NextRequest): ReturnType<typeof authkit> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), SESSION_LIMIT_MS)
  })
  try {
    const answer = await Promise.race([authkit(request), limit])
    if (answer) return answer
  } finally {
    clearTimeout(timer)
  }
  const withoutSession = new NextRequest(request.url, { method: request.method, headers: request.headers })
  withoutSession.cookies.delete(SESSION_COOKIE)
  return authkit(withoutSession)
}

/**
 * True when a session cookie came in, AuthKit answered "no user", and AuthKit
 * did not delete the cookie. That is an outage, not a sign-out: AuthKit keeps
 * the cookie when a token refresh fails for a moment, or when WorkOS's signing
 * keys can't be fetched (which does not call `onSessionRefreshError`), and
 * deletes it whenever the session is really over (a refresh refused for good,
 * an invalid token, a cookie it can't read).
 */
function sessionUnconfirmed(request: NextRequest, user: unknown, authkitHeaders: Headers): boolean {
  if (user || !request.cookies.get(SESSION_COOKIE)?.value) return false
  return sessionWrite(authkitHeaders) !== 'deleted'
}

/** What AuthKit did to the session cookie in this response, if anything. */
function sessionWrite(authkitHeaders: Headers): 'renewed' | 'deleted' | null {
  for (const cookie of authkitHeaders.getSetCookie()) {
    const [name, value] = cookie.split(';')[0].trim().split('=')
    if (name === SESSION_COOKIE) return value ? 'renewed' : 'deleted'
  }
  return null
}

/**
 * A request made by a page that is already open, not a page load: a Server
 * Action (AuthKit's token refresh) or any fetch, such as an in-app navigation.
 * Next hides its own `rsc` header from the proxy; browsers send this one.
 */
function fromOpenPage(request: NextRequest): boolean {
  return request.headers.has('next-action') || request.headers.get('sec-fetch-dest') === 'empty'
}

/**
 * Tells an open page that its session is over. A redirect would take the page
 * away, with its unsaved text or running recording; this lets it cover itself
 * instead (AuthProvider, AccountChangedScreen). An in-app navigation becomes a
 * full page load, so the browser asks first when there is work to lose.
 */
function sessionOver(request: NextRequest, authkitHeaders: Headers): NextResponse {
  const { responseHeaders } = partitionAuthkitHeaders(request, authkitHeaders)
  const response = new NextResponse(SESSION_OVER_MESSAGE, {
    status: 401,
    headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' },
  })
  return applyResponseHeaders(response, responseHeaders)
}

/** Answers a request whose session can't be confirmed right now, keeping AuthKit's other headers. */
function unavailable(request: NextRequest, authkitHeaders: Headers, path: string): NextResponse {
  const { responseHeaders } = partitionAuthkitHeaders(request, authkitHeaders)
  const headers = { 'cache-control': 'no-store', 'retry-after': String(RETRY_SECONDS) }
  // A Server Action (including AuthKit's own token refresh in the browser):
  // a failed answer, not a redirect, so the page and its unsaved work stay.
  const response = request.headers.has('next-action')
    ? new NextResponse(AUTH_UNAVAILABLE_MESSAGE, { status: 503, headers: { ...headers, 'content-type': 'text/plain' } })
    : path.startsWith('/api/')
      ? NextResponse.json({ error: AUTH_UNAVAILABLE_MESSAGE, code: AUTH_UNAVAILABLE_CODE }, { status: 503, headers })
      : new NextResponse(UNAVAILABLE_PAGE, { status: 503, headers: { ...headers, 'content-type': 'text/html; charset=utf-8' } })
  return applyResponseHeaders(response, responseHeaders)
}

/** `path` is `route` or below it. */
function within(path: string, route: string): boolean {
  return path === route || path.startsWith(`${route}/`)
}

/** Requests from services, not people: no session, and their own checks. */
function skipsSession(path: string): boolean {
  if (path === '/api/inngest' || path.startsWith('/api/webhooks/')) return true
  // Only where next.config.mjs forwards these to local Supabase.
  return process.env.DEEPGRAM_USE_PROXY === 'true' &&
    (path.startsWith('/storage/v1/object/sign/media/') || ['deepgram', 'elevenlabs'].some((engine) => within(path, `/functions/v1/${engine}-results`)))
}

export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname
  if (skipsSession(path)) {
    return NextResponse.next({ request })
  }

  // No eagerAuth: its token cookie is read before AuthKit knows the user, so
  // if another tab switches accounts meanwhile, AuthKit shows the new user
  // with the old account's token and keeps it, since nothing tells it the
  // user changed. Fetching the token once the user is known costs one request.
  const diagnose = authDiagnostics('proxy')
  const { session, headers } = await readSession(request)

  const isAuthRoute = within(path, '/auth')
  const isApiRoute = within(path, '/api')
  const isCallbackRoute = CALLBACK_ROUTES.some((route) => within(path, route))

  // Sign-in pages write the account cookie themselves; only a load of the
  // sign-in page, which writes nothing, passes on that the session is over.
  if (!isAuthRoute) mirrorSession(request, headers)
  else if (!isCallbackRoute && !request.headers.has('next-action') && sessionWrite(headers) === 'deleted') {
    headers.append('Set-Cookie', signedOutMark())
  }

  // A WorkOS outage: answer without sending anyone to sign in. The sign-in
  // pages themselves are left as they are, except the finish step, which would
  // take it for a browser that didn't keep the session cookie.
  if ((!isAuthRoute || within(path, '/auth/finish')) && sessionUnconfirmed(request, session.user, headers)) {
    diagnose('unavailable', undefined, { category: 'unconfirmed' })
    return unavailable(request, headers, path)
  }

  if (isCallbackRoute) {
    return handleAuthkitHeaders(request, headers)
  }

  if (!isAuthRoute && !isApiRoute && !session.user) {
    if (fromOpenPage(request)) return sessionOver(request, headers)
    return handleAuthkitHeaders(request, headers, { redirect: signInPath(`${path}${request.nextUrl.search}`) })
  }

  // Not the sign-in form's own Server Actions: a second sign-in tab still open
  // after another one signed in would get the Library's page as its answer, and
  // report a lost connection. It signs in as usual instead.
  const isFormAction = request.method === 'POST' && request.headers.has('next-action')
  if (isAuthRoute && session.user && !isFormAction) {
    return handleAuthkitHeaders(request, headers, { redirect: '/' })
  }

  return handleAuthkitHeaders(request, headers)
}

/**
 * The account cookie follows the session cookie (account-marker.server.ts):
 * renewed when AuthKit renews it, `none` when AuthKit deletes it, so every open
 * tab learns the session is over. Never when AuthKit wrote neither: a slow
 * answer could then replay an old account, or end one signed in meanwhile.
 *
 * It joins AuthKit's own headers, before any response is built from them.
 * `response.cookies.set()` would rebuild `Set-Cookie` without the session
 * cookie AuthKit put there: the browser then keeps a refresh token already
 * used, and is signed out when that is refused.
 */
function mirrorSession(request: NextRequest, authkitHeaders: Headers): void {
  const write = sessionWrite(authkitHeaders)
  const mark = write === 'renewed' ? renewedAccountMark(request) : write === 'deleted' ? signedOutMark() : null
  if (mark) authkitHeaders.append('Set-Cookie', mark)
}

export const config = {
  matcher: [
    '/((?!_next/|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
