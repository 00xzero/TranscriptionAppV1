import 'server-only'

import { withAuth } from '@workos-inc/authkit-nextjs'
import { NextResponse } from 'next/server'
import { createClient } from '@/infra/supabase/server'
import { getAccountChangeError } from '@/lib/auth/account-boundary.server'
import { getCurrentUser } from '@/lib/auth/current-user.server'

interface Session {
  /** Our own id for them. */
  userId: string
  workosUserId: string
  sessionId: string
  email: string
}

const currentUserId = async () => (await getCurrentUser(await createClient()))?.id ?? null

/**
 * Runs an /api/account route for whoever is signed in. One that `writes` also
 * checks that they are who the page belongs to. WorkOS failing answers 502,
 * never 401: it is not a sign-out. `findUserId` is for the one route that must
 * also know an account already being deleted, which is nobody to the rest.
 */
export async function forAccount(
  request: Request,
  { writes, findUserId = currentUserId }: { writes: boolean; findUserId?: (workosUserId: string) => Promise<string | null> },
  answer: (session: Session) => Promise<NextResponse>
): Promise<NextResponse> {
  try {
    const session = await withAuth()
    const userId = session.user && await findUserId(session.user.id)
    if (!session.user || !userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const accountError = writes ? getAccountChangeError(request, userId) : null
    if (accountError) return NextResponse.json(accountError, { status: 409 })

    return await answer({ userId, workosUserId: session.user.id, sessionId: session.sessionId, email: session.user.email })
  } catch (error) {
    // WorkOS's messages can hold the email address.
    const { name, status, code } = (error ?? {}) as { name?: string; status?: number; code?: string }
    console.error('[account] Request failed:', { path: new URL(request.url).pathname, name, status, code })
    return NextResponse.json({ error: 'Your account could not be reached' }, { status: 502 })
  }
}
