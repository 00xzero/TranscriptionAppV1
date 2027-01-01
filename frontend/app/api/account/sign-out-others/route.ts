/**
 * POST /api/account/sign-out-others — ends every session but the one asking.
 * "Sign out everywhere" then signs this browser out the usual way, which the
 * page can still refuse (a recording under way). Safe to repeat.
 */
import { NextResponse } from 'next/server'
import { endOtherSessions } from '@/lib/account/account.server'
import { forAccount } from '@/lib/account/request.server'

export function POST(request: Request) {
  return forAccount(request, { writes: true }, async ({ workosUserId, sessionId }) =>
    await endOtherSessions(workosUserId, sessionId)
      ? NextResponse.json({ done: true })
      : NextResponse.json({ error: 'Some sessions could not be ended' }, { status: 502 }))
}
