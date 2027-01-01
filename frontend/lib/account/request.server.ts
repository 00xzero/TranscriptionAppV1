import 'server-only'

import { withAuth } from '@workos-inc/authkit-nextjs'
import { NextResponse } from 'next/server'
import { createClient } from '@/infra/supabase/server'
import { getAccountChangeError } from '@/lib/auth/account-boundary.server'
import { getCurrentUser } from '@/lib/auth/current-user.server'

interface Session {
  workosUserId: string
  sessionId: string
}

/**
 * Runs an /api/account route for whoever is signed in. One that `writes` also
 * checks that they are who the page belongs to. WorkOS failing answers 502,
 * never 401: it is not a sign-out.
 */
export async function forAccount(
  request: Request,
  { writes }: { writes: boolean },
  answer: (session: Session) => Promise<NextResponse>
): Promise<NextResponse> {
  try {
    const user = await getCurrentUser(await createClient())
    const session = await withAuth()
    if (!user || !session.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const accountError = writes ? getAccountChangeError(request, user.id) : null
    if (accountError) return NextResponse.json(accountError, { status: 409 })

    return await answer({ workosUserId: session.user.id, sessionId: session.sessionId })
  } catch (error) {
    // WorkOS's messages can hold the email address.
    const { name, status, code } = (error ?? {}) as { name?: string; status?: number; code?: string }
    console.error('[account] Request failed:', { path: new URL(request.url).pathname, name, status, code })
    return NextResponse.json({ error: 'Your account could not be reached' }, { status: 502 })
  }
}
