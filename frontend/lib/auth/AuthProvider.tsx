'use client'

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  AuthKitProvider,
  useAccessToken,
  useAuth as useAuthKit,
} from '@workos-inc/authkit-nextjs/components'
import { retainedToastTexts, toast } from '@/components/ui/toaster'
import { SESSION_OVER_MESSAGE } from '@/contracts/auth'
import { createClient } from '@/infra/supabase/client'
import {
  accessTokenSubject,
  getAccessToken as getSupabaseAccessToken,
  setAccessTokenGetter,
} from '@/infra/workos/access-token'
import { getCurrentUserId } from '@/lib/auth/current-user-id'
import { AccountChangedError, SIGN_IN_UNCONFIRMED_MESSAGE } from '@/lib/auth/account-boundary'
import { readAccountMarker, SIGNED_OUT_MARKER } from '@/lib/auth/account-marker'
import { authDiagnostics, type AuthStage } from '@/lib/auth/diagnostics'
import { goToSignIn } from '@/lib/auth/sign-in-page'
import { unsavedEditorTexts } from '@/lib/editor/leaveGuard'
import {
  accountChangeFromMarker,
  decideTokenRequest,
  resolveIdentity,
  type AccountChange,
  type AuthSnapshot,
  type Lookup,
} from '@/lib/auth/auth-policy'

/** The signed-in person as the app shows them. */
export interface AppUser {
  email: string
  /** Full name from WorkOS, or null when the person has not given one. */
  name: string | null
}

interface AuthIdentity {
  /** Verified user, or null when signed out or not yet verified. */
  user: AppUser | null
  /** Our own user id, once resolved for the WorkOS session. */
  userId: string | null
  /**
   * True once the current auth state is known: a WorkOS session resolved to
   * our user id, or no signed-in user. Privacy-sensitive callers (e.g.
   * recording recovery) must wait for `ready`.
   */
  ready: boolean
  /**
   * Set once the browser's session no longer belongs to this page's account
   * (another tab signed out or switched), or when whoever is signed in has no
   * account here. The page has stopped for good: `user` and `userId` stay the
   * old account's, if it had one, and nothing more is sent.
   */
  accountChange: AccountChange | null
}

export interface AuthContextValue extends AuthIdentity {
  /** Synchronous account check for local actions that may run without a token. */
  hasStopped: () => boolean
  /**
   * Sign out: leaves the page for `/auth/sign-out`, which ends the WorkOS
   * session and lands on the sign-in page. The page stays as it is until it
   * is replaced, and the promise never settles; callers do nothing after it.
   * `gone`: there is no account any more. `deleted` just now, which the sign-in
   * page says, or `missing` when this page only found none.
   */
  signOut: (options?: { gone: 'deleted' | 'missing' }) => Promise<void>
  /** Shows a name that has just been saved. AuthKit learns it at its next renewal. */
  showName: (name: string) => void
}

export const AuthContext = createContext<AuthContextValue | null>(null)

function displayName(firstName: string | null, lastName: string | null): string | null {
  const name = [firstName, lastName].filter(Boolean).join(' ').trim()
  return name || null
}

/** One failing step's attempts, for the WorkOS user it was made for. */
interface Failures {
  workosUserId: string
  attempt: number
}

function nextFailures(previous: Failures | null, workosUserId: string): Failures {
  return {
    workosUserId,
    attempt: previous?.workosUserId === workosUserId ? previous.attempt + 1 : 1,
  }
}

/** Quick retries of a failing step (1, 2, 4, 8, 16 s), then a steady one. */
const QUICK_RETRIES = 5
const STEADY_RETRY_MS = 30_000

/** How often a visible page reads the account cookie, besides on focus. */
const ACCOUNT_CHECK_MS = 2_000

/**
 * Retries a failing step so one network blip doesn't leave the app unresolved
 * until a reload: after each failed `attempt` (0 = not failing), a few times
 * with backoff and then every 30 s, and whenever the connection or the tab
 * comes back.
 */
function useRetryWhileFailing(attempt: number, retry: () => void) {
  useEffect(() => {
    if (!attempt) return
    const onVisible = () => {
      if (document.visibilityState === 'visible') retry()
    }
    const timer = setTimeout(retry, attempt <= QUICK_RETRIES ? 1000 * 2 ** (attempt - 1) : STEADY_RETRY_MS)
    window.addEventListener('online', retry)
    window.addEventListener('focus', retry)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('online', retry)
      window.removeEventListener('focus', retry)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [attempt, retry])
}

/**
 * How long a request waits for AuthKit before failing, and a page for its
 * account before saying so. A stalled AuthKit call can't be cancelled, and
 * Next runs Server Actions one at a time, so asking again would only queue
 * behind it: reloading is the way out, and only ever the person's choice.
 */
const SIGN_IN_WAIT_MS = 20_000

/** `work`, or a rejection once it has taken too long. */
function withinSignInWait<T>(work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(SIGN_IN_UNCONFIRMED_MESSAGE)), SIGN_IN_WAIT_MS)
    void work.then(resolve, reject).finally(() => clearTimeout(timer))
  })
}

/** Says so while a page can't find out who is signed in: its lists only show that they are loading. */
function useUnsettledNotice(unsettled: boolean) {
  useEffect(() => {
    if (!unsettled) return
    let dismiss: (() => void) | undefined
    const timer = setTimeout(() => {
      dismiss = toast({
        title: "We can't confirm you're signed in yet",
        description: 'Check your connection, or reload the page.',
        durationMs: Infinity,
        action: { label: 'Reload', onClick: () => window.location.reload() },
      })
    }, SIGN_IN_WAIT_MS)
    return () => {
      clearTimeout(timer)
      dismiss?.()
    }
  }, [unsettled])
}

/** The proxy's answer once the session is over, as AuthKit passes it on. */
function isSessionOver(error: unknown): boolean {
  return error instanceof Error && error.message === SESSION_OVER_MESSAGE
}

/** The account a page settled on, for the rest of its life. */
interface PageAccount {
  userId: string
  workosUserId: string
  email: string
  name: string | null
}

/**
 * App-wide owner of client auth identity. WorkOS AuthKit owns the session;
 * this resolves it to our own user id (`current_user_id()`) and registers the
 * token getter for the browser Supabase client.
 *
 * A page belongs to the first account it resolves, for its whole life. The
 * session cookie is shared by every tab, so another tab can sign out or sign
 * in as someone else. This page then never takes on the new account: it
 * stops (`accountChange`), sends nothing more, and the app covers it and asks
 * for a reload (AccountChangedScreen). It learns of the change from the
 * account cookie (account-marker.ts), read before and after every token and
 * whenever the tab is visible; from AuthKit reporting another user; from a
 * token issued for someone else; or from a route answering ACCOUNT_CHANGED.
 * A session that is simply over (expired, revoked) stops it the same way: the
 * proxy says so when AuthKit asks for the next token. A page that has not
 * settled on an account yet goes to sign in, unless it holds unsaved text: the
 * editor can load, and be typed in, while the account is still being looked up.
 * One whose sign-in has no app_users row stops too, rather than look empty:
 * signing in again makes the row.
 *
 * Pages are prerendered, so AuthKit learns the user only after the page has
 * loaded, while pages start their reads at once. Until AuthKit knows, the
 * token getter waits rather than letting a read go out signed out; AuthKit
 * then fetches the token for that user.
 *
 * AuthKit's check on load answers "no user" both when no one is signed in
 * and when the check fails. So "no user" counts only once AuthKit has read
 * the session with `refreshAuth`, which reports its failures. Until then
 * reads wait; while that read keeps failing they fail too (an error with
 * Try again, never an empty library), and it is retried.
 */
function AppAuthProvider({ children }: { children: ReactNode }) {
  const { user: workosUser, loading, refreshAuth } = useAuthKit()
  const { getAccessToken, error: tokenError } = useAccessToken()
  const [lookup, setLookup] = useState<Lookup | null>(null)
  const [lookupRun, setLookupRun] = useState(0)
  // Whether AuthKit has read the session since load, and failed reads so far.
  const [sessionRead, setSessionRead] = useState(false)
  const [failedReads, setFailedReads] = useState(0)
  const [account, setAccount] = useState<PageAccount | null>(null)
  const [accountChange, setAccountChange] = useState<AccountChange | null>(null)

  const workosUserId = workosUser?.id ?? null
  const resolved = resolveIdentity(workosUserId, loading, lookup, sessionRead)
  // The first account resolved is this page's for good, so it is settled
  // while rendering: no render ever shows another one.
  if (!account && resolved.userId && workosUser) {
    setAccount({
      userId: resolved.userId,
      workosUserId: workosUser.id,
      email: workosUser.email,
      name: displayName(workosUser.firstName ?? null, workosUser.lastName ?? null),
    })
  }
  const userId = account?.userId ?? resolved.userId
  const ready = Boolean(account) || resolved.ready
  const noUserUnconfirmed = !account && !loading && !workosUserId && !sessionRead
  const readFailing = noUserUnconfirmed && failedReads > 0
  // Reads wait while AuthKit is asking, and while "no user" awaits its first read.
  const authUnknown = !account && (loading || (noUserUnconfirmed && !readFailing))

  const snapshot: AuthSnapshot = {
    workosUserId: account?.workosUserId ?? workosUserId,
    userId,
    readFailing,
    authUnknown,
  }
  const snapshotRef = useRef(snapshot)
  const changeRef = useRef<AccountChange | null>(null)
  // What the account cookie said when the page found no account (`no-account`).
  const markWithNoAccountRef = useRef<string | null>(null)
  const activeRef = useRef(true)
  const readingRef = useRef(false)
  const leavingRef = useRef(false)
  const readDiagnosticsRef = useRef<ReturnType<typeof authDiagnostics> | null>(null)
  const lookupDiagnosticsRef = useRef<{
    workosUserId: string
    report: ReturnType<typeof authDiagnostics>
  } | null>(null)
  const authKnownWaitersRef = useRef(new Set<() => void>())
  const releaseWaiters = useCallback(() => {
    authKnownWaitersRef.current.forEach((release) => release())
    authKnownWaitersRef.current.clear()
  }, [])
  useLayoutEffect(() => {
    snapshotRef.current = snapshot
    if (!snapshot.authUnknown) releaseWaiters()
  })
  useLayoutEffect(() => {
    activeRef.current = true
    return () => {
      activeRef.current = false
      releaseWaiters()
    }
  }, [releaseWaiters])

  /** Rejects when it takes too long, and leaves no waiter behind. */
  const untilAuthKnown = useCallback(() => {
    const waiters = authKnownWaitersRef.current
    let release!: () => void
    const known = new Promise<void>((resolve) => { release = resolve })
    waiters.add(release)
    return withinSignInWait(known).finally(() => waiters.delete(release))
  }, [])

  /**
   * Stops this page for good: nothing more is sent for its account, and
   * nothing plays. Playback pauses here, before the app unmounts under the
   * cover (CurrentAccountOnly), since a removed media element keeps playing.
   */
  const freeze = useCallback((reason: AccountChange) => {
    if (changeRef.current) return
    changeRef.current = reason
    document.querySelectorAll<HTMLMediaElement>('audio, video').forEach((media) => media.pause())
    setAccountChange(reason)
    releaseWaiters()
    void createClient().realtime.disconnect()
  }, [releaseWaiters])

  /** Whether the page has stopped, reading the account cookie first. */
  const hasStopped = useCallback(() => {
    if (changeRef.current) return true
    const change = accountChangeFromMarker(snapshotRef.current.userId, readAccountMarker(document.cookie))
    if (change) freeze(change)
    return Boolean(change)
  }, [freeze])

  const sessionOver = useCallback(() => {
    // The news can come more than once, and the cover may now hold the only
    // copy of the text.
    if (changeRef.current) return
    const holdsText = unsavedEditorTexts().length > 0 || retainedToastTexts().length > 0
    if (snapshotRef.current.userId || holdsText) {
      // The account cookie knows better when someone has signed in since.
      if (!hasStopped()) freeze('signed-out')
    } else if (!leavingRef.current) {
      leavingRef.current = true
      goToSignIn()
    }
  }, [freeze, hasStopped])

  // AuthKit asks for the next token on its own timer, seen or not.
  useEffect(() => {
    if (isSessionOver(tokenError)) sessionOver()
  }, [tokenError, sessionOver])

  // Layout effects run before any component's data-loading effects, so the
  // first Supabase request already carries the token.
  useLayoutEffect(() => {
    setAccessTokenGetter(async (expectedUserId) => {
      if (hasStopped()) throw new AccountChangedError()
      let decision = decideTokenRequest(snapshotRef.current, expectedUserId, { phase: 'entry' })
      // AuthKit hands out no token before it knows the user.
      if (decision === 'wait-for-auth') {
        // Rejects when it takes too long: deciding again then would let the
        // request go without a token.
        await untilAuthKnown()
        if (hasStopped()) throw new AccountChangedError()
        decision = decideTokenRequest(snapshotRef.current, expectedUserId, { phase: 'after-auth-wait' })
      }
      if (decision === 'account-changed') throw new AccountChangedError()
      if (decision === 'no-token') return undefined
      if (decision === 'sign-in-unconfirmed') throw new Error(SIGN_IN_UNCONFIRMED_MESSAGE)
      const token = await withinSignInWait(getAccessToken()).catch((error: unknown) => {
        if (isSessionOver(error)) sessionOver()
        if (changeRef.current) throw new AccountChangedError()
        throw error
      })
      if (!activeRef.current) return undefined
      // The account can change while AuthKit is fetching/refreshing its token.
      if (hasStopped()) throw new AccountChangedError()
      const tokenDecision = decideTokenRequest(snapshotRef.current, expectedUserId, {
        phase: 'after-token',
        hasToken: Boolean(token),
        subject: token ? accessTokenSubject(token) : null,
      })
      if (tokenDecision === 'account-changed') throw new AccountChangedError()
      if (tokenDecision === 'use-token') return token
      // Another account's token: the session is no longer this page's.
      if (tokenDecision === 'freeze') {
        freeze('switched')
        throw new AccountChangedError()
      }
      return undefined
    }, () => freeze('switched'))
    return () => setAccessTokenGetter(null)
  }, [getAccessToken, freeze, hasStopped, sessionOver, untilAuthKnown])

  // Once settled, watch for the account changing while nothing is being
  // sent, so the old account's page is covered as soon as anyone looks.
  useEffect(() => {
    if (!account || accountChange) return
    const check = () => {
      if (document.visibilityState === 'visible') hasStopped()
    }
    check()
    const timer = setInterval(check, ACCOUNT_CHECK_MS)
    window.addEventListener('focus', check)
    window.addEventListener('pageshow', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', check)
      window.removeEventListener('pageshow', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [account, accountChange, hasStopped])

  // AuthKit itself reporting someone else, or no one, after the page settled.
  useEffect(() => {
    if (!account || loading || workosUserId === account.workosUserId) return
    freeze(workosUserId ? 'switched' : 'signed-out')
  }, [account, loading, workosUserId, freeze])

  const readSession = useCallback(() => {
    // Leaving: AuthKit finishing its read would otherwise start another.
    if (readingRef.current || leavingRef.current) return
    readingRef.current = true
    const diagnose = readDiagnosticsRef.current ??= authDiagnostics('session-read', QUICK_RETRIES + 1)
    const failed = (error: unknown) => {
      diagnose('failed', error)
      setFailedReads((reads) => reads + 1)
    }
    void refreshAuth()
      .then((result) => {
        if (result && 'error' in result && result.error === SESSION_OVER_MESSAGE) sessionOver()
        else if (result && 'error' in result) failed(result.error)
        else {
          diagnose('recovered')
          readDiagnosticsRef.current = null
          setSessionRead(true)
        }
      })
      .catch(failed)
      .finally(() => {
        readingRef.current = false
      })
  }, [refreshAuth, sessionOver])
  // "No user" from AuthKit's check on load: confirm it with a read, then
  // retry a failing read with backoff and on reconnect.
  useEffect(() => {
    if (noUserUnconfirmed && failedReads === 0) readSession()
  }, [noUserUnconfirmed, failedReads, readSession])
  useRetryWhileFailing(readFailing && !accountChange ? failedReads : 0, readSession)

  const settled = Boolean(account)
  useEffect(() => {
    if (!workosUserId || settled) return
    if (lookupDiagnosticsRef.current?.workosUserId !== workosUserId) {
      lookupDiagnosticsRef.current = {
        workosUserId,
        report: authDiagnostics('identity', QUICK_RETRIES + 1),
      }
    }
    const diagnose = lookupDiagnosticsRef.current.report
    let stage: AuthStage = 'lookup'
    let current = true
    void (async () => {
      const supabase = createClient()
      const markBefore = readAccountMarker(document.cookie)
      const userId = await getCurrentUserId(supabase)
      if (!current) return
      stage = 'token'
      const token = await getSupabaseAccessToken()
      if (!current) return
      if (!token || accessTokenSubject(token) !== workosUserId) throw new AccountChangedError()
      if (!userId) {
        // Another tab signed in meanwhile, which makes the row: look again.
        if (readAccountMarker(document.cookie) !== markBefore) throw new AccountChangedError()
        markWithNoAccountRef.current = markBefore ?? SIGNED_OUT_MARKER
        freeze('no-account')
        return
      }
      // A channel joins with Realtime's cached token, even when its token
      // callback already returns the new account. Set that cache before
      // exposing this identity to any subscription effects. Passing the
      // validated token also supersedes older in-flight SDK auth callbacks.
      stage = 'realtime'
      await supabase.realtime.setAuth(token)
      if (current) {
        diagnose('recovered', undefined, { stage })
        setLookup({ workosUserId, status: 'resolved', userId })
      }
    })().catch((error) => {
      if (!current) return
      if (!(error instanceof AccountChangedError)) diagnose('failed', error, { stage })
      setLookup((previous) => ({
        status: 'failed',
        ...nextFailures(previous?.status === 'failed' ? previous : null, workosUserId),
      }))
    })
    return () => {
      current = false
    }
  }, [workosUserId, lookupRun, settled, freeze])

  // A failed lookup reruns the lookup above, which only counts for the
  // WorkOS user it was made for.
  const failedLookups =
    !settled && lookup?.status === 'failed' && lookup.workosUserId === workosUserId ? lookup.attempt : 0
  const rerunLookup = useCallback(() => setLookupRun((run) => run + 1), [])
  useRetryWhileFailing(accountChange ? 0 : failedLookups, rerunLookup)
  useUnsettledNotice(!ready && !accountChange)

  const signOut = useCallback((options?: { gone: 'deleted' | 'missing' }) => {
    // A plain form POST: the browser follows the redirects itself, so there
    // is no in-page request to fail while the page leaves. Identity is left
    // as it is: leaving discards all page state anyway, and clearing it
    // first showed the empty signed-out app for the second it takes to go.
    const form = document.createElement('form')
    form.method = 'POST'
    form.action = '/auth/sign-out'
    form.hidden = true
    const field = (name: string, value: string) => {
      const input = document.createElement('input')
      input.name = name
      input.value = value
      form.append(input)
    }
    // Whose page this is: the route signs out nobody else. One that found no
    // account names whoever the cookie did then, usually the account that is gone.
    const owner = userId ?? markWithNoAccountRef.current
    if (owner) field('account', owner)
    if (options) field('gone', options.gone)
    document.body.appendChild(form)
    form.submit()
    return new Promise<void>(() => {})
  }, [userId])

  const showName = useCallback((name: string) => {
    setAccount((current) => current && { ...current, name })
  }, [])

  const email = account?.email ?? ''
  const name = account?.name ?? null
  const value = useMemo<AuthContextValue>(
    () => ({
      user: account ? { email, name } : null,
      userId,
      ready,
      accountChange,
      hasStopped,
      signOut,
      showName,
    }),
    [account, userId, ready, email, name, accountChange, hasStopped, signOut, showName]
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

/**
 * No `initialAuth` from the server: reading the session while rendering the
 * root layout would stop Next from prerendering any page. AuthKit asks the
 * server for the user once the page has loaded instead.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  return (
    // AuthKit's own focus check reloads the page when it can't reach the
    // server, losing unsaved work; the account cookie covers what it checks.
    <AuthKitProvider onSessionExpired={false}>
      <AppAuthProvider>{children}</AppAuthProvider>
    </AuthKitProvider>
  )
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth must be used within AuthProvider')
  return value
}
