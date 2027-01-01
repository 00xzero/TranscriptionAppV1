import 'server-only'

import { getWorkOS, refreshSession } from '@workos-inc/authkit-nextjs'
import type { AccountAccess } from '@/contracts/account'
import type { OAuthProvider } from '@/contracts/auth'
import { readDevice } from '@/core/account/device'
import { renewAccountMark } from '@/lib/auth/account-marker.server'
import { authDiagnostics } from '@/lib/auth/diagnostics'
import { hasTwoStep } from './two-step.server'

/**
 * What Settings > Account asks of WorkOS, which keeps the name, the linked
 * sign-ins and the sessions. We hold no copy. The WorkOS id always comes from
 * the session, never from the browser.
 */

const PROVIDERS: Record<string, OAuthProvider> = { GoogleOAuth: 'google', MicrosoftOAuth: 'microsoft' }

/** How many sessions are ended at once. */
const AT_ONCE = 10

const userManagement = () => getWorkOS().userManagement

async function activeSessions(workosUserId: string) {
  // Never with a limit: the SDK would then stop after the first page.
  const sessions = await (await userManagement().listSessions(workosUserId)).autoPagination()
  return sessions.filter(({ status }) => status === 'active')
}

export async function readAccountAccess(workosUserId: string, sessionId: string): Promise<AccountAccess> {
  const [identities, sessions, twoStep] = await Promise.all([
    userManagement().getUserIdentities(workosUserId),
    activeSessions(workosUserId),
    hasTwoStep(workosUserId),
  ])
  return {
    connected: [...new Set(identities.flatMap(({ provider }) => PROVIDERS[provider] ?? []))],
    twoStep,
    devices: sessions
      .map(({ id, userAgent, createdAt }) => ({
        ...readDevice(userAgent),
        signedInAt: new Date(createdAt).toISOString(),
        current: id === sessionId,
      }))
      .sort((a, b) => Number(b.current) - Number(a.current) || b.signedInAt.localeCompare(a.signedInAt)),
  }
}

/**
 * Ends every session but this one. True only once WorkOS lists no other: ending
 * one that is already over fails, which is as good as done. A page open on
 * another device stops at its next token, within five minutes.
 */
export async function endOtherSessions(workosUserId: string, sessionId: string): Promise<boolean> {
  const others = async () => (await activeSessions(workosUserId)).filter(({ id }) => id !== sessionId)
  const ending = await others()
  for (let i = 0; i < ending.length; i += AT_ONCE) {
    await Promise.allSettled(ending.slice(i, i + AT_ONCE).map(({ id }) => userManagement().revokeSession({ sessionId: id })))
  }
  return ending.length === 0 || (await others()).length === 0
}

/**
 * Saves the name at WorkOS, which keeps it in two parts: the first word, and the
 * rest. The session cookie holds a copy that a renewal brings up to date.
 * Without one the old name shows after a reload, until the next renewal minutes
 * later, so a renewal that fails doesn't undo anything.
 */
export async function saveAccountName(workosUserId: string, name: string): Promise<void> {
  const [firstName, ...rest] = name.split(' ')
  await userManagement().updateUser({ userId: workosUserId, firstName, lastName: rest.join(' ') })
  try {
    await refreshSession()
    await renewAccountMark()
  } catch (error) {
    authDiagnostics('renewal')('failed', error, { stage: 'save-session' })
  }
}
