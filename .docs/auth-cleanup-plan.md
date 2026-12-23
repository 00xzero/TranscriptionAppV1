# Auth and account isolation: fixes and simplification

Status: revised 2026-12-23 after two rounds with an independent Claude reviewer and
two with Codex; built the same day on `auth-cleanup`. Written against `main` at `e211b36` (AuthKit 4.6.2,
Next 16.5.3).
Source: a review of this area, each finding rechecked on that commit.

One PR, `auth-cleanup` into `main`. No migration, no hosted step, no new
dependency.

## Working rules

- One commit per numbered item, so each can be reviewed or reverted alone. Code
  that only moves gets its own commit.
- Existing tests pass unchanged for items marked *no behaviour change*, apart
  from import paths and mocks of what was removed.
- Local Docker stack only. Host `next dev` and a plain `next build` read
  `frontend/.env.local`, which points at hosted.
- No logs, results, screenshots or one-off scripts committed. No personal details.
- `CHANGELOG.md` gets one entry. `CLAUDE.md` is edited in the commit that changes what it describes.

Build order: as numbered, the lost session cookie first.

## Fixes

1. **A renewed session reaches the browser.** (P1, live today) When the proxy renews
   the session it then calls `response.cookies.set()` for the account cookie, which
   rebuilds `Set-Cookie` and drops AuthKit's own. Confirmed by running `proxy.ts` with
   the real AuthKit: only `olivetti-account` comes out. The browser keeps the used
   refresh token. Replayed against a stand-in with WorkOS's 30 s reuse window: coming
   back after a break, the next token refresh is refused and the person is signed out
   a few minutes later. Since `3a9a133`.
   - The account cookie is added to AuthKit's own headers, once, straight after
     `authkit()` and before any response is built, so every answer (page, redirect,
     API, 401) carries both. Never set a cookie on a response that carries AuthKit's.
2. **An ended session covers the page instead of leaving it.** (P1) When the
   session is over, the proxy answers AuthKit's background token refresh with
   `x-action-redirect`, and Next loads `/auth` in full. An open editor or a running
   recording has only the browser's "Leave site?" prompt. This happens after a
   sign-out in another tab, and also when a session expires or is revoked. The
   redirect is older than `AccountChangedScreen`, which now does its job.
   - **Proxy.** A signed-out request made by an open app page, not a page load, gets a
     401 with a fixed text (`SESSION_OVER_MESSAGE`) as `text/plain`. That is a Server
     Action (`next-action`) or any fetch (`sec-fetch-dest: empty`; Next hides its own
     `rsc` header from the proxy). Page loads keep today's redirect, and so does a
     request with neither header. An outage keeps its own 503.
     - *Actions:* Next rejects with exactly that text and stays on the page. The only
       ones on app pages are AuthKit's.
     - *In-app navigation:* tested in Chrome on a small Next 16.5.3 app with the same
       layout. Today's redirect moves to `/auth` inside the page: no prompt, the
       recording's controls gone, the recorder still running. With the 401 the browser
       prompts; Stay leaves the cover and the controls working, Leave goes to `/auth`.
       With nothing to lose there is no prompt.
   - **Account cookie.** It follows the session cookie in the same response: when
     AuthKit deletes the session cookie, the proxy writes `none`, the way item 1 does. Every open tab
     then freezes within 2 s of being visible. It is never written when AuthKit
     deleted nothing, or a slow answer could mark a sign-in made meanwhile as
     signed out. This covers page loads, fetches, the API and a load of `/auth`
     itself, but not that page's actions, nor any of `CALLBACK_ROUTES`: those write
     their own.
   - **`AuthProvider`.** A settled page freezes as `signed-out` when AuthKit's token
     error is that text, hidden or not. A page that has not settled goes to
     `/auth?next=…`, as today, when `refreshAuth()` in `readSession` answers with
     that text, or a token error does while the identity is still being looked up.
     It is not counted as a failed read, or item 3 would retry it for ever.
   - **The cover believes a confirmed end.** The session cookie can be gone with the
     account cookie still naming this page's account; the cover then reads that as the
     account being back and offers Reload. While the account cookie is unchanged since
     the page stopped, it shows the reason it stopped. If it changes, the cover follows
     it, as now.
   - *Known limit:* during a WorkOS outage, an in-app navigation still becomes a full
     load of the "trying again" page. The browser asks first if there is work to lose.
   - The screen's heading becomes "You're signed out", since it may not have been
     another tab.
3. **A sign-in check that hangs or keeps failing says so.** Until the page knows who
   is signed in, the lists only show that they are loading.
   - When that takes over 20 s, a toast says we can't confirm the sign-in yet and
     offers Reload. It stays (`durationMs: Infinity`) until the page settles or it is
     dismissed. A stalled AuthKit
     call can't be cancelled or repeated (later ones queue behind it), so Reload is
     the way out; nothing reloads on its own.
   - The token getter waits at most 20 s for AuthKit to know the user, and 20 s for
     a token, then fails with `SIGN_IN_UNCONFIRMED_MESSAGE`. The wait itself rejects:
     asking `decideTokenRequest` after it would let the request go without a token.
     An unmount still answers null. A page with work in progress stays as it is.
   - `useRetryWhileFailing` keeps retrying every 30 s after its first five tries,
     instead of stopping until the tab is focused.
4. **Every page is protected unless listed.** `/auth` and `/api` are the only
   exceptions; `PROTECTED_ROUTES` goes. Signed media links
   (`/storage/v1/object/sign/media/`) join the webhooks in the early bypass, only when
   `DEEPGRAM_USE_PROXY` is `true`, as for the rewrite they serve; Storage checks the
   signature. `_next/` as a whole leaves the matcher.
5. **Attempt cookies stay under 4 KB.** `safeReturnPath` answers `/` when the path it
   would return, after encoding, is over 500 characters (ours are under 100). The
   shared cookie writer seals first, and refuses an attempt whose whole `Set-Cookie`
   line, attributes included, passes 4,096 bytes, before it removes an older one. All
   three callers (starting Google or Microsoft, their callback when a code is needed, a
   sign-in that needs a code) turn that into today's sign-in error; now a failed write
   escapes them. The size is logged. Radar's and WorkOS's tokens need no guessed limits.

## Added while building

- **Unsaved text before the account settles.** The editor can load and be typed in
  while the account is still being looked up. Such a page is covered too (item 2),
  instead of going to `/auth`, and stays covered if the end is reported again.
- **A recovered recording on its own.** Signing in again from `/recording/new` opened
  the capture window ("Recording session not found") together with the recovery
  window. The page now waits until the device has been checked for a recording.

## Simplification

6. **Short routes stop renewing sessions.** Every API route renews the WorkOS session
   20 s before the proxy would, so a call that lands in those 20 s waits for WorkOS. Media URL,
   waveform URL, create and start take the plain client: the proxy renews a
   token with under 30 s left, and PostgREST accepts one for 30 s after it expires
   (measured on v14.5 and v14.10). AuthKit can pass on a shorter one when its own
   renewal fails for a moment; these routes finish well within the 30 s after expiry.
   - Exports too, if the largest one (a 10-hour transcript, all four formats) takes
     under 15 s; otherwise they keep renewing. Measured on the local stack: at most
     5.2 s on the first run in development, and 1.3 s after.
   - Both delete routes keep it. They can wait 55 s for a running save and still need
     the token after that.
7. **Archive `IsoSheet`.** `IsoSheet.tsx` and `iso-sheet.ts` move from
   `components/auth/` to a new `components/archive/`, for designs kept to use again
   (the owner's choice). They depend on nothing in the sign-in page and aren't loaded
   by any page. Their test moves with them, so they keep working. `CLAUDE.md` says
   what the folder is for. *No behaviour change.*
8. **Rate-limit tidy-up.** Delete the unused `API_GENERAL` preset and its test. Say
   "fixed window", which it is, in the code and `CLAUDE.md`. *No behaviour change.*

## Reuse first

| Need | Existing piece | Change |
| --- | --- | --- |
| Cover for an ended session | `AccountChangedScreen`, `freeze` | One heading; trusts a confirmed end |
| Telling other tabs | The account cookie and its 2 s check | Also `none` when AuthKit ends the session |
| Failed answer to an open page | `unavailable()` in `proxy.ts` | A 401 beside its 503 |
| "Can't confirm your sign-in" | The toaster | None |
| Checking AuthKit and Next upgrades | `scripts/authkit-contract/` | One more probe |

## Acceptance

- Tests: both cookies are on the final response, for a page, an API call and an
  action, when the session is renewed and when it ends; a signed-out action and a signed-out fetch get the 401 and no redirect, a
  page load still redirects, an outage still gets its 503; `none` is written exactly
  when AuthKit deletes the session cookie, and never on the callback routes; a settled
  page freezes on the token error while hidden; a session that ends with the account
  cookie unchanged offers Sign in, and follows a later account switch; an unsettled one goes to `/auth` with
  `next`, from either signal, and does not retry; a first AuthKit call that never
  answers shows the toast at 20 s, sends nothing and leaves the page alone; a stuck
  token fetch fails after 20 s; a focused tab recovers after more than five failures
  and the toast goes; an unknown path is protected; a signed media link passes only
  with the flag; an attempt that doesn't fit is refused, the older ones are kept, and each of
  the three callers shows the error; an
  accented path is measured encoded; the short routes never renew, the delete routes
  still do.
- Contract probe: the installed Next rejects the 401 with its text and keeps the page,
  and AuthKit's token store reports it as its error. The existing one already covers a
  refused refresh, and gains the return after a break: load, then a refresh once the
  30 s are over, still signed in.
- `typecheck`, `lint`, `test:ci` and a production build.
- Browser, local stack, two tabs. The sidebar won't sign out while another tab
  records, so for that case the second tab posts the sign-out form from its console.
  - Come back after the token has expired, wait 6 minutes: still signed in.
  - Unsaved text: the cover offers it and is still there after 6 minutes.
  - Recording: the cover comes, Stop works, and the recording is recovered after
    signing in. Again, clicking a project first: the prompt, then Stay.
  - A hidden tab. A transcription, which fetches media through the local tunnel. Hot
    reload, and no redirected development requests on `/auth`.

## Not in this plan

- **Splitting `AuthProvider`.** It would move code without making it simpler, and no
  fix here needs it.
- **Replacing the sign-in rate limit.** It is weak but harmless, and its replacement
  (a Vercel firewall rule, Radar enforcing) needs a deployment. Do it then.
- **Preview deployments** refusing sign-in from another address: none exist yet.
- **Removing renewal from the delete routes.** It would need shorter deletes and file
  removal with the service role, for no gain anyone would see. It goes when deletes
  move to a background job (#109).
- **A WorkOS session with no `app_users` row.** Sign-in always creates the row, so only
  a database reset gets there. Account deletion will need an answer; the cover must
  then re-read the account cookie before its button signs anyone out.
- **Moving `account-boundary.ts` to `core/`.** `infra/supabase/server.ts` still needs
  `lib/`, so it would not tidy the layers.
- **WorkOS's weak-password wording.** Shown on purpose; only `CLAUDE.md`, which says
  otherwise, is corrected.
