# Recording reliability PR 3 — stage 1 review

**Status:** Stage 1 implemented locally on `codex/recording-reliability-pr3`,
targeting `codex/recording-reliability-and-simplification`. Stop here for Hamza
and Claude's review before stage 2. No push or PR has been made. No stage 2
implementation, paid review, dependency upgrade or feature changelog entry.

Hamza authorized stage 1 beginning with real local Storage checks. The approved
[detailed plan](recording-reliability-pr3-plan.md) and its two review corrections
remain the scope. The local integration plan-status commit `d82a936` is preserved.

## Source and implementation

Final application source: `dd6a42b` (full SHA in verification artifacts).

| Commit | Change |
| --- | --- |
| `c6c1873` | Preserve approved detailed plan before implementation |
| `bccd807` | Scoped TUS handles, disabled fingerprint persistence, completion verification, bounded deadlines/watchdog and abandonment helper |
| `c493436` | Required intents, known-ID retry, own-row guards, source-link recovery title, project warning retention and account-bound file context |
| `7be1597` | Exact prepared recording File retention under live/recovery ownership |
| `4a4071c` | Retire previous file submission on selection/replacement, including invalid replacement |
| `dd6a42b` | Preserve ambiguous create/start outcomes through response-body deadlines |

Internal commits group the shared transport/context/deadline foundations before
pipeline integration so they remain coherent. This changes the internal grouping
of plan steps 1–4, not the stage boundary or delivered scope. Stage 1.0 real
Storage checks preceded application edits; later runs added mid-PATCH interruption
and tested the implemented browser transport.

`capture/submission.ts` holds page-local identity, original account, intent,
canonical row/path/provenance, warning and sticky link boundary. `upload.ts`
requires an intent, replays create only while ID is unknown, reads known rows by
ID, preserves missing-project notices, and rejects another source or owner before
transfer. Confirmed disappearance stops that attempt; the next explicit Retry
may create under the planned file/new-intent or recording/persisted-intent rule.
Recovery title edits travel with source linking rather than being swallowed by a
deduped create. Retrying does not replace canonical options/project.

`storageTransfer.ts` retains only the exact prepared File's scoped URL, disables
fingerprint persistence, removes the creation endpoint once a URL exists and
resumes with URL only. Automatic HEAD failures cannot transparently POST a new
upload. Only 404/410 and bounded missing-object completion recovery can restart,
after own-row reconciliation. Before POST/PATCH the pipeline's callback rechecks
that the original row remains unlinked. Tokens remain original-account-bound and
refresh before requests. Account-change errors are not retried.

A complete HEAD is provisional: object info must report the exact File size
before full progress, linking or successful local handoff. Missing visibility is
rechecked briefly, then permits at most one fresh transfer per attempt. Info
refusal, unreadability or size mismatch retains audio. TUS's 120-second inactivity
watchdog counts raw resent progress, aborts without termination and resumes via
HEAD within one retry budget. API create/link/start deadlines are 60 seconds;
timeout is distinct from Cancel. Link timeout reconciles and a dispatched start
without response remains `saved_status_unknown`. Single PUT still has no app
timeout or in-flight cancellation.

Recording Cancel retains row/known ID/intent/audio/claim and clears only its
transfer URL. Discard may detach eligible page-owned remote cleanup without
blocking local discard/new recording. File abandonment retires its context;
new submission uses a fresh intent even for the same File. Background cleanup
captures its original identity, refuses uncertain linking and never resets a new
submission. The form's existing close/remove/selection lifecycle retires context;
new phase-aware file Cancel controls remain stage 2.

`sessionUpload.ts` retains one recording submission. `sessionRecovery.ts` caches
prepared Files under the claim, while the shared reader still rechecks both key
passes/counts, Blob values, byte floor and completeness. Reconstruction replaces
File identity and invalidates the old resume URL. Claims, cleanup-only markers,
matching presence, first-commit cleanup and accepted background deletion stay
under their existing owners. No persistence adapter, deletion batching or cache
abort policy changes were needed in stage 1.

## Real local Storage contract

Docker was initially stopped and there were no containers, but existing database
and Storage volumes were present. Started Docker Desktop and only local Supabase
services; did not run the frontend/Inngest/ngrok startup helper, reset databases,
apply migrations, change app environment files or redirect the running app.

Observed Storage API `v1.80.2`, backend `file`, CLI `2.98.2`. Disposable app users
had locally signed test tokens with WorkOS-shaped subjects, exercising actual
`current_user_id`/RLS. This does not establish real WorkOS token/provider behavior.
All data and media were fixture-owned. Provider requests: zero.

| Check | Observed |
| --- | --- |
| >6 MiB upload interrupted between requests | HEAD accepted offset 6,291,456; subsequent accepted offset 12,582,912 |
| Socket interrupted mid-PATCH | HEAD offset 6,291,456; resume completed and downloaded bytes matched original |
| Final complete HEAD plus info/download | 12,582,931 bytes; exact downloaded bytes match |
| Foreign-owner access | HEAD 200, PATCH 403; object info refused (400) |
| Own unlinked object upsert | Supported; replacement size observed through info |
| Partial termination | DELETE 204; subsequent HEAD 404 |
| Missing info | Local response 400; distinguish its structured missing-object error from general refusal |
| Project marked deleting | Actual source link rejected with `PJ002`, HTTP 400 |

A disposable **headless Chrome 159.0.8154.108** additionally ran the actual bundled
transport against real local Storage:

1. Blocked PATCH requests after creation; exhausted automatic retries; explicit
   Retry used the retained URL/HEAD and resumed from accepted offsets to full size.
2. Forwarded a real final PATCH, injected its response as 500, then observed real
   complete HEAD. Injected four missing-object-info responses. The client withheld
   completion, created one fresh transfer at the same path and completed. One
   object remained. This is fault injection of the client-observed commit gap,
   not an independently reproduced native `onUploadFinish` failure. Claude's
   server-side reproduction remains reviewer-reported evidence.

Local file Storage does not reproduce hosted S3 expiry/partial-chunk semantics.
404/410 fallback statuses are injected in the targeted client tests. Local owner
Storage upsert permits replacement: refusing writes to linked rows is a tested
application boundary, not a claim that Storage itself enforces link immutability.
A separately authorized hosted >6 MiB interrupted upload remains the real-world
follow-up. No hosted provider or policy correctness is claimed.

Fixture identities were verified absent afterward. Local Supabase services were
stopped again with their existing volumes retained. Docker Desktop was left
running; no unrelated application was quit.

## Verification

Reproduction harnesses and credential-free results are retained under
[the artifact directory](recording-reliability-pr3-stage1/). The local harnesses
read credentials from a private temporary `supabase status -o json` output;
credentials and generated browser bundles are excluded from the repository.

See [verification.json](recording-reliability-pr3-stage1/verification.json) for
full source SHA, actual exit codes, source-copy checks and artifact hashes.

| Final-source check | Result |
| --- | --- |
| Full Jest | 235 suites, 3,265 tests, seven snapshots; exit 0, 84.586 s |
| Route generation/typecheck | Passed in source-matched isolated copy; exit 0 |
| Changed-file lint | Zero errors, one existing form effect warning; exit 0 |
| Isolated production build | Unchanged retry passed after existing security reminder; exit 0 |
| Production Chrome app | All 16 named scenarios passed on final application source; exit 0 |
| Real local Storage and browser transport | Ten raw contract cases plus two implemented browser transport scenarios passed |

Before the final deadline-only correction, the focused regression run passed
51 suites/661 tests on `4a4071c`; the final upload deadline suite passed 29 tests.
The final full-suite result above includes those cases and the selection change.
All 749 tracked frontend files other than environment templates matched the
isolated source copy. Dummy environment settings and generated bundles are not
committed.

- Tests cover HEAD commit gap/size/missing/refusal, accepted-offset identity,
  expiration/fallback statuses, canceled/stale progress, inactivity and API timeout
  classification, single flight, canonical absence/read failure, project warnings,
  recovery title, recording Cancel/Retry retention and isolated file abandonment.
- The recovered Retry regression asserts the exact same File and submission
  objects survive, title edits reach linking, and two key checks still run.
- The final-source production Chrome regression exercises the real Next app,
  IndexedDB, Web Locks, MediaRecorder and UI with synthetic backend/auth responses.
  It preserves live Retry/Download, two-tab recovery/chaining, preparation/create/
  TUS cancellation, account changes, frozen recorder, cleanup stalls/deadlines,
  probe guards, off-route notices and duration stopping. The JSON records the
  exact source and scenario count; backend/provider responses remain simulated.

The production harness was adapted from the earlier Codex PR 2 harness, not a
shared Claude-note script. Fixture rows now carry canonical owner/intent/project
fields; preflight reads no longer consume reconciliation-only faults; background
delete responses are intercepted. Isolated builds use dummy settings and separate
dependencies/output, leaving the normal app build untouched. No new UI layout or
controls were introduced, so stage 2 UI captures remain deferred.

The first restricted build became idle in compilation and was terminated. Local
process access allowed compilation. On a changed source, Next's existing security
reminder exited 1; unchanged retry passed without upgrades, warning suppression
or source workarounds. Retained logs and actual exits distinguish compilation
from successful build completion. Raw logs are retained byte for byte, including
terminal progress-line carriage returns and trailing blank lines; their whitespace
is evidence, not source formatting. Next.js reports a known vulnerability and
recommends an upgrade; dependency advisories remain a separate follow-up.
Jest retains the existing listener-limit/delayed-exit warnings. An extra full-suite
attempt in the isolated frontend copy was terminated before completion because
repository-level migration fixtures were absent; it is not counted as a passing
run. The final full suite runs from the owning checkout with those fixtures.

No WebKit run, WKWebView host, visible Safari automation or shared-note script
was launched. Any later WebKit execution, including headless, requires Hamza's
prior permission with reasons. Physical iPhone/Safari, hosted Storage/providers,
native interruption and multi-hour capture are not verified by these checks.

## Review boundary

Review the stage 1 application range `c6c1873..dd6a42b`, along with this report and
artifacts. No server schema or dependency changes. Preserve the integration
branch target and all PR 1/2 guarantees.

Stage 2 remains unstarted: offline UI/reconnect Retry behavior, phase-aware file
controls/unload warning, and immediate caller settlement for stalled local reads
(including `saveRecovered`). Read Cancel still waits for the outstanding local
read as previously documented; stage 1 must not be mistaken for completing that
work. No automatic offline resume or new offline timer was added.

Await Hamza's instruction after review. Do not proceed to stage 2, push, open the
PR or add the final feature changelog as part of this handoff.
