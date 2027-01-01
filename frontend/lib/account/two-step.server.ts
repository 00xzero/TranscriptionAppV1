import 'server-only'

import { getWorkOS } from '@workos-inc/authkit-nextjs'
import { sealData, unsealData } from 'iron-session'
import { z } from 'zod'
import type { TwoStepProblem, TwoStepSetup } from '@/contracts/account'
import { sealPassword } from '@/lib/auth/attempt-cookies.server'

/**
 * Two-step verification with an authenticator app. WorkOS keeps the app's key
 * and checks its codes, and asks for one at sign-in by itself once an app is
 * confirmed. We hold no copy: an app counts as on when WorkOS lists it, and it
 * lists only confirmed ones, so an abandoned set-up changes nothing.
 */

/** How long a set-up can wait for its first code. */
const SETUP_SECONDS = 60 * 60

/**
 * The page carries this from the start of a set-up to its end. Bound to the
 * person and their session, so nobody else's app can be confirmed for them.
 */
const SetupSchema = z.object({
  purpose: z.literal('two-step-setup'),
  workosUserId: z.string().min(1),
  sessionId: z.string().min(1),
  factorId: z.string().min(1),
})

/** A newer challenge for the same app took this one's place. WorkOS says it in either way. */
const ASKED_AGAIN = new Set(['authentication_challenge_expired', 'one_time_code_expired'])

const factors = () => getWorkOS().multiFactorAuth
const isGone = (error: unknown) => (error as { status?: number } | null)?.status === 404

/** The first confirmed comes first: WorkOS dates an app when its first code is right, and not again after. */
async function confirmedApps(workosUserId: string): Promise<string[]> {
  // Never with a limit: the SDK would then stop after the first page.
  const listed = await (await factors().listUserAuthFactors({ userId: workosUserId })).autoPagination()
  const confirmed = new Map(listed.map(({ id, updatedAt }) => [id, new Date(updatedAt).getTime()]))
  // By id, since the SDK can list one twice once there are several.
  return [...confirmed].sort(([a, at], [b, bt]) => at - bt || a.localeCompare(b)).map(([id]) => id)
}

export const hasTwoStep = async (workosUserId: string) => (await confirmedApps(workosUserId)).length > 0

/** Whether this app shows that code now. Asked afresh each time: WorkOS takes three wrong codes for each time it is asked. */
async function checkCode(factorId: string, code: string): Promise<'right' | 'wrong' | 'gone'> {
  try {
    const { id } = await factors().challengeFactor({ authenticationFactorId: factorId })
    return (await factors().verifyChallenge({ authenticationChallengeId: id, code })).valid ? 'right' : 'wrong'
  } catch (error) {
    if (isGone(error)) return 'gone'
    // Asked again elsewhere in the same instant. A new code settles it.
    if (ASKED_AGAIN.has((error as { code?: string } | null)?.code ?? '')) return 'wrong'
    throw error
  }
}

async function remove(factorId: string): Promise<void> {
  try {
    await factors().deleteFactor(factorId)
  } catch (error) {
    if (!isGone(error)) throw error
  }
}

export async function startTwoStep(session: { workosUserId: string; sessionId: string; email: string }): Promise<TwoStepSetup | TwoStepProblem> {
  const { workosUserId, sessionId, email } = session
  if (await hasTwoStep(workosUserId)) return 'ALREADY_ON'
  const { authenticationFactor: app } = await factors().createUserAuthFactor({
    userId: workosUserId, type: 'totp', totpIssuer: 'Olivetti', totpUser: email,
  })
  if (!app.totp) throw new Error('WorkOS sent no key for the authenticator app')
  const setup: z.infer<typeof SetupSchema> = { purpose: 'two-step-setup', workosUserId, sessionId, factorId: app.id }
  return {
    setup: await sealData(setup, { password: sealPassword(), ttl: SETUP_SECONDS }),
    qrCode: app.totp.qrCode,
    key: app.totp.secret,
  }
}

async function openSetup(sealed: string, workosUserId: string, sessionId: string): Promise<string | null> {
  // A seal that was changed or is too old opens as {} or throws.
  const opened = SetupSchema.safeParse(await unsealData(sealed, { password: sealPassword(), ttl: SETUP_SECONDS }).catch(() => null))
  return opened.success && opened.data.workosUserId === workosUserId && opened.data.sessionId === sessionId ? opened.data.factorId : null
}

/**
 * Turns it on with the app's first code. Null once it is on, which is also the
 * answer when it already was with this app, so it can be sent again.
 */
export async function confirmTwoStep(
  { workosUserId, sessionId }: { workosUserId: string; sessionId: string }, setup: string, code: string
): Promise<TwoStepProblem | null> {
  const factorId = await openSetup(setup, workosUserId, sessionId)
  if (!factorId) return 'SETUP_OVER'
  let apps = await confirmedApps(workosUserId)
  if (!apps.includes(factorId)) {
    if (apps.length > 0) return 'ALREADY_ON'
    const answer = await checkCode(factorId, code)
    if (answer !== 'right') return answer === 'gone' ? 'SETUP_OVER' : 'WRONG_CODE'
    apps = await confirmedApps(workosUserId)
  }
  // Turned off again elsewhere in the same moment: not known to be on.
  if (apps.length === 0) throw new Error('The confirmed authenticator app is not listed')
  // Another tab may have finished its own at the same moment. With two apps,
  // sign-in would ask for one of them only, perhaps the one they don't keep. So
  // the first confirmed stays: its tab may already have said that it is on.
  const [kept, ...others] = apps
  for (const other of others) await remove(other)
  return kept === factorId ? null : 'ALREADY_ON'
}

/** Turns it off, given a current code. Null once no app is left. */
export async function turnOffTwoStep(workosUserId: string, code: string): Promise<TwoStepProblem | null> {
  const apps = await confirmedApps(workosUserId)
  if (apps.length === 0) return null
  let proven: string | undefined
  for (const app of apps) {
    if (await checkCode(app, code) !== 'right') continue
    proven = app
    break
  }
  if (!proven) return 'WRONG_CODE'
  // The one they have goes last: if this stops halfway, they can still sign in and try again.
  for (const app of apps) if (app !== proven) await remove(app)
  await remove(proven)
  if (await hasTwoStep(workosUserId)) throw new Error('An authenticator app is still listed')
  return null
}
