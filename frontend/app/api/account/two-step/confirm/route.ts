/** POST /api/account/two-step/confirm — turns it on with the app's first code. Safe to repeat. */
import { NextResponse } from 'next/server'
import { TwoStepConfirmBodySchema } from '@/contracts/account'
import { confirmTwoStep } from '@/lib/account/two-step.server'
import { forTwoStep } from '@/lib/account/two-step-request.server'

export function POST(request: Request) {
  return forTwoStep(request, async (session) => {
    const body = TwoStepConfirmBodySchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return 'WRONG_CODE'
    return await confirmTwoStep(session, body.data.setup, body.data.code) ?? NextResponse.json({ twoStep: true })
  })
}
