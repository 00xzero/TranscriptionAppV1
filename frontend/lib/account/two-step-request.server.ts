import 'server-only'

import { NextResponse } from 'next/server'
import type { TwoStepProblem } from '@/contracts/account'
import { checkRateLimit, RATE_LIMITS } from '@/core/limits/rate-limit'
import { forAccount } from './request.server'

const STATUS: Record<TwoStepProblem, number> = { WRONG_CODE: 400, SETUP_OVER: 400, ALREADY_ON: 409, TOO_MANY_TRIES: 429 }
const refuse = (code: TwoStepProblem) => NextResponse.json({ error: 'Two-step verification was not changed', code }, { status: STATUS[code] })

/** The three /api/account/two-step routes: counted together for each person, and a problem answered by its name. */
export function forTwoStep(
  request: Request,
  answer: (session: Parameters<Parameters<typeof forAccount>[2]>[0]) => Promise<NextResponse | TwoStepProblem>
): Promise<NextResponse> {
  return forAccount(request, { writes: true }, async (session) => {
    if (!checkRateLimit(`two-step:${session.userId}`, RATE_LIMITS.TWO_STEP).allowed) return refuse('TOO_MANY_TRIES')
    const answered = await answer(session)
    return typeof answered === 'string' ? refuse(answered) : answered
  })
}
