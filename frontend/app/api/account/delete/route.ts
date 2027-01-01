/**
 * POST /api/account/delete — deletes the signed-in person's account. Marking
 * it is the delete: it is locked everywhere from then on, and the
 * delete-accounts job removes what it holds. Safe to repeat.
 *
 * It touches no cookie: someone else may have signed in from another tab by
 * the time the answer arrives. The page signs itself out (/auth/sign-out).
 */
import { NextResponse } from 'next/server'
import { AccountDeleteBodySchema } from '@/contracts/account'
import { sendInngestEvent } from '@/infra/inngest/client'
import { createAdminClient } from '@/infra/supabase/admin'
import { findAccount, markAccountDeleted } from '@/lib/account/delete-account.server'
import { forAccount } from '@/lib/account/request.server'

export function POST(request: Request) {
  const findUserId = (workosUserId: string) => findAccount(createAdminClient(), workosUserId)
  return forAccount(request, { writes: true, findUserId }, async ({ userId, email }) => {
    const body = AccountDeleteBodySchema.safeParse(await request.json().catch(() => null))
    if (!body.success || body.data.email !== email.trim().toLowerCase()) {
      return NextResponse.json({ error: 'That is not the email of this account' }, { status: 400 })
    }
    await markAccountDeleted(createAdminClient(), userId)
    try {
      await sendInngestEvent({ name: 'account/delete-requested', id: `account-delete:${userId}`, data: { userId } })
    } catch (error) {
      // The job's hourly run finds it by its mark.
      console.error(`[account] Could not start deleting ${userId} now:`, error instanceof Error ? error.name : error)
    }
    return NextResponse.json({ deleted: true })
  })
}
