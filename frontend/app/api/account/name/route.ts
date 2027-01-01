/** POST /api/account/name — changes the signed-in person's name. Safe to repeat. */
import { NextResponse } from 'next/server'
import { AccountNameBodySchema } from '@/contracts/account'
import { saveAccountName } from '@/lib/account/account.server'
import { forAccount } from '@/lib/account/request.server'

export function POST(request: Request) {
  return forAccount(request, { writes: true }, async ({ workosUserId }) => {
    const body = AccountNameBodySchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return NextResponse.json({ error: 'Invalid name' }, { status: 400 })
    await saveAccountName(workosUserId, body.data.name)
    return NextResponse.json({ name: body.data.name })
  })
}
