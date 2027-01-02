/** POST /api/account/two-step/turn-off — turns it off, given a current code. Safe to repeat. */
import { NextResponse } from 'next/server'
import { TwoStepOffBodySchema } from '@/contracts/account'
import { turnOffTwoStep } from '@/lib/account/two-step.server'
import { forTwoStep } from '@/lib/account/two-step-request.server'

export function POST(request: Request) {
  return forTwoStep(request, async ({ workosUserId }) => {
    const body = TwoStepOffBodySchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return 'WRONG_CODE'
    return await turnOffTwoStep(workosUserId, body.data.code) ?? NextResponse.json({ twoStep: false })
  })
}
