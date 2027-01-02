/**
 * POST /api/account/two-step/start — a new key for an authenticator app, as a
 * QR code and as text. Nothing is on until its first code comes back.
 */
import { NextResponse } from 'next/server'
import { startTwoStep } from '@/lib/account/two-step.server'
import { forTwoStep } from '@/lib/account/two-step-request.server'

export function POST(request: Request) {
  return forTwoStep(request, async (session) => {
    const setup = await startTwoStep(session)
    return typeof setup === 'string' ? setup : NextResponse.json(setup, { headers: { 'cache-control': 'no-store' } })
  })
}
