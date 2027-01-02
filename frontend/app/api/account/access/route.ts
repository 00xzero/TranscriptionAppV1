/** GET /api/account/access — the linked sign-ins, and the devices signed in. */
import { NextResponse } from 'next/server'
import { AccountAccessSchema } from '@/contracts/account'
import { readAccountAccess } from '@/lib/account/account.server'
import { forAccount } from '@/lib/account/request.server'

export function GET(request: Request) {
  return forAccount(request, { writes: false }, async ({ workosUserId, sessionId }) =>
    NextResponse.json(AccountAccessSchema.parse(await readAccountAccess(workosUserId, sessionId)), {
      headers: { 'cache-control': 'no-store' },
    }))
}
