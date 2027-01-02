/**
 * Sign-out: a form POST from AuthProvider, so the browser simply follows the
 * redirects (our session cookie cleared, then WorkOS's logout, then /auth).
 * Run as a Server Action instead, the page leaving mid-action rejects the
 * action's promise and the app reported a failed sign-out that had worked.
 *
 * AuthKit's `signOut()` clears the session cookie and ends with `redirect()`,
 * which a Route Handler answers with 307: after a POST that would POST again
 * to WorkOS. Its target is answered here with 303, which the browser follows
 * with a GET.
 *
 * The account cookie says `none`, so the app's other open tabs freeze.
 *
 * The page names its account. If someone else has signed in since, in another
 * tab, they stay signed in and the page opens as them. The account cookie
 * comes with the session cookie, so this needs no answer from WorkOS.
 *
 * `gone`: the account is no longer there. WorkOS's logout page is blank for
 * someone it has deleted, so it is skipped. Ours says goodbye to one who has
 * just `deleted` theirs.
 *
 * Only our own pages may post here: another site's form would otherwise sign
 * people out.
 */
import { signOut } from '@workos-inc/authkit-nextjs'
import { isRedirectError } from 'next/dist/client/components/redirect-error'
import { getURLFromRedirectError } from 'next/dist/client/components/redirect'
import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'
import { ACCOUNT_MARKER_COOKIE } from '@/lib/auth/account-marker'
import { markAccount } from '@/lib/auth/account-marker.server'
import { accountChangeFromMarker } from '@/lib/auth/auth-policy'
import { appOrigin } from '@/lib/auth/origin.server'

export async function POST(request: Request) {
  const origin = appOrigin(request)
  if (request.headers.get('origin') !== origin) return new NextResponse(null, { status: 403 })
  const form = await request.formData()
  const account = form.get('account')
  const mark = (await cookies()).get(ACCOUNT_MARKER_COOKIE)?.value ?? null
  if (typeof account === 'string' && accountChangeFromMarker(account, mark) === 'switched') {
    return NextResponse.redirect(`${origin}/`, 303)
  }
  await markAccount(null)
  try {
    await signOut({ returnTo: `${origin}/auth` })
  } catch (error) {
    if (isRedirectError(error)) {
      const gone = form.get('gone')
      const next = gone === 'deleted' ? `${origin}/auth?notice=account_deleted`
        : gone ? `${origin}/auth`
        : getURLFromRedirectError(error)
      return NextResponse.redirect(next, 303)
    }
    throw error
  }
  return NextResponse.redirect(`${origin}/auth`, 303)
}
