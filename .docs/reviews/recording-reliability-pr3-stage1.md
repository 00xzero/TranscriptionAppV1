# Recording reliability PR 3 — stage 1 review

**Status:** Claude approved stage 1 on recheck of `4664812..63618d4`,
documentation tip `f6a6377`. Findings 1–7 are fixed and evidence 8–10 is accepted.
Branch `codex/recording-reliability-pr3` still targets
`codex/recording-reliability-and-simplification`. Hamza subsequently authorized
stage 2, now approved per Claude's holistic review through `6abdf40`. The small
holistic follow-ups and quick check are in the
[holistic report](recording-reliability-pr3-holistic.md). See
the [stage 2 report](recording-reliability-pr3-stage2.md). No push or PR, paid review, dependency upgrade
or feature changelog entry.

Hamza authorized stage 1 beginning with real local Storage checks. The approved
[detailed plan](recording-reliability-pr3-plan.md) and its two review corrections
remain the scope. The local integration plan-status commit `d82a936` is preserved.

## Stage 1 review corrections — approved on recheck

Claude's recheck **approved** stage 1. On a clean `f6a6377` copy, Claude reran
Jest (236 suites/3,296 tests/seven snapshots), TypeScript and lint of the capture/
recording folders (zero errors, two existing warnings). Build, 17 production
Chrome scenarios and 11 local Storage cases were read-only evidence review, not
new Claude executions. This is reviewer-reported verification, separate from the
Codex runs and hashes below.

Claude reproduced two leftovers and explicitly assigned them to the **first
separate commit in stage 2**, after Hamza authorizes that stage:

- **A — Retry confirms a gone row after an earlier failed absence read.** A row
  can disappear during upload; bytes complete, linking returns PGRST116, and the
  absence read fails. The next Retry confirms absence before transfer, but
  currently clears canonical state without sweeping the original object folder.
  Share the post-link sweep-then-clear helper with the known-ID absent branch,
  under the original account. Test that exact sequence and sweep failure.
- **B — Restoring the original recovered title after creating with an edit.** If
  Save creates title X and fails, restoring original O makes titleEdited false;
  linking currently leaves X. Also treat the submitted title as edited when it
  differs from this submission's create title (`submission.metadata.title`).
  Retain the canonical-title comparison and preserve an external rename for a
  genuinely untouched title. Test the restoration and external-rename cases.

Neither leftover is implemented in this documentation update. Production Chrome
file-upload UI coverage remains due with stage 2 controls. A later separately
authorized hosted >6 MiB interrupted upload must record the returned Location
host. Stage 1 approval does not authorize stage 2 or change WebKit permission.

Claude reviewed `c6c1873..dd6a42b`, verified the original full Jest/typecheck and
artifact/source hashes, and requested findings 1–7 plus evidence 8–10. All are
accepted and addressed. At that initial review, Claude did not rerun lint/build/
Chrome/Storage; results below are Codex checks, distinct from Claude's later
recheck described above.

Correction source: `63618d4b8a461dce71afbc43c9ceda63993d893c`. Review changes since the previous
handoff with `git diff 4664812..63618d4`. Implementation commits:

- `e226662`: accepted-progress retry budgets, known hosted Location origin pair,
  real installed-client TCP contract tests and watchdog/origin regressions.
- `63618d4`: gone-row sweep, recovery abandonment ordering, response handling,
  prepared media, edited-title handling and session/account-bound regressions.

| Finding | Disposition and coverage |
| --- | --- |
| 1. Deleted during transfer leaves an orphan | Failed link followed by a successful by-ID absence read calls the existing delete route under the original account, even with sticky linkingBegan. Clear canonical state and show the removed-transcript message; sweep failure adds cleanup uncertainty. Read errors retain everything. Single-PUT and TUS disappearance, sweep failures and failed absence-read tests cover this. |
| 2. Lifetime retry budget | Replenish only when the server-accepted offset advances beyond the last retry's offset. HTTP errors and watchdogs share four retries without progress; fresh restart stays limited to one. The unmocked installed client over loopback TCP completes with five and eight separated chunk failures and stops after four retries without progress. |
| 3. Failed Discard poisons Save | Abandon recovery context only after local deletion readiness commits. Never reuse an abandoned submission. A real-session failed Save → failed first Discard batch → successful Save keeps intent/claim and sends no remote delete. |
| 4. Non-JSON and raw errors | Create/start refusal uses status-based fallback when JSON parsing fails. A 2xx start is started without reading its body, superseding the earlier stalled-success-body rule. Canonical/link reads use friendly messages; wrapped account refusals retain non-retryable account classification. |
| 5. Server-prepared linked media | Treat the original path or same-owner/same-transcript UUID job `.m4a` path on this intent's canonical row as saved media. Send no bytes and replay the original start key. Other keys remain conflicts. Every observed linked key makes the no-delete flag sticky, including conflicts. |
| 6. Hosted Location origins | Permit only this project's API and direct Storage origins, with the same upload-path boundary; custom/local configurations remain restricted to their configured origin. Tests cover both allowed hosts and different-project, deceptive-host, protocol and path refusals. The later hosted check must record the actual Location hostname. |
| 7. Unedited title undoes rename | RecoveryModal passes whether title differs from its initially displayed value. Only an actual edit is considered for linking, and it is omitted if equal to the canonical row title. Unedited Save preserves external rename; title/edit, equal-title and unedited UI/session tests cover it. |
| 8. Session Cancel/immediate Retry | Real session plus real capture pipeline tests cover live and recovered Cancel, then immediate Retry/Save using the same row, intent and claim during transfer, with no delete request. TUS transport is controlled in these tests; protocol behavior has separate real-client coverage. |
| 9. Successful title/link under RLS | Disposable authenticated local PATCH linked the source and changed title together; authenticated readback confirmed both, under actual RLS/column grants. HTTP 200 for each. No provider request. |
| 10. Missing Chrome scenario and scope | Restore unreadableChunkDoesNotBlockStart from the independent Codex PR 2 harness. Both the original 16 and restored 17 scenario sets cover recording/recovery, not file-upload capture UI. Production file-upload UI coverage remains due with stage 2 controls; the separate browser Storage harness is transport-only. |

| Correction-source validation | Result |
| --- | --- |
| Full Jest | 236 suites, 3,296 tests, seven snapshots; exit 0, 91.96 s |
| Route generation/typecheck | Source-matched isolated copy passed; exit 0 |
| Changed-file lint | Zero errors, one existing RecoveryModal effect warning; exit 0 |
| Isolated production build | Passing unchanged retry, exit 0; existing security reminder retained |
| Production Chrome | All 17 recording/recovery scenarios passed, including unreadableChunkDoesNotBlockStart; exit 0 |
| Real local Storage/RLS | Eleven contract cases passed, including the requested successful title/source link and authenticated readback |

All 750 tracked frontend files other than environment templates matched the isolated
copy. The earlier focused run passed 52 suites/694 tests before the final wrapped
account-error regression; the final full suite includes that regression. The
original 16-case run used the older Codex harness and omitted PR 2's final
unreadable-row addition; that omission is corrected by this 17-case run.
Terminal whitespace is retained. Following holistic review, home directory
prefixes in this stage's two lint logs were replaced with `<HOME>` and their
recorded hashes refreshed. Diagnostics, source and exit statuses are unchanged.

See [recheck verification](recording-reliability-pr3-stage1/recheck-1/verification.json)
for final-source exits, counts and hashes. The source-matched isolated build uses
dummy settings. The real-client loopback server is a protocol stand-in, not
Supabase or hosted S3; actual local Storage/RLS evidence is separately labelled.
Old artifacts below remain the original `dd6a42b` record and are not restamped.

Local services were started from their stopped state without resets, migrations
or app configuration changes. Disposable identities were verified absent after
checks, and services stopped again with volumes retained. No WebKit/WKWebView or
shared-note script was run. Hosted S3/Location behavior remains unverified; the
future hosted interrupted >6 MiB upload must include its returned Location host.
Existing Next security reminders and Jest listener/delayed-exit warnings remain
separate from these fixes. No dependency upgrade or final feature changelog.

Claude's short recheck is complete and approved. The approval above originally
required Hamza's next instruction. He subsequently authorized stage 2; A and B
were implemented first in `633ec59`. Stage 2 remains a separate review boundary;
this stage 1 evidence is retained at its original source and provenance.

## Original stage 1 implementation record

### Original source and implementation

Original application source: `dd6a42b` (full SHA in verification artifacts).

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

## Original verification at dd6a42b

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
from successful build completion. Logs retain original diagnostic content, except the home-prefix lint-log
redaction recorded above; hashes now describe redacted bytes, including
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

## Original review boundary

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

## Evidence clarification after PR #165 review

Historical browser artifacts remain at their recorded sources. The stage 1
`sameUrl: !!url` field proves URL retention, rather than an observed comparison
of the next HEAD URL. Historical file scenarios' `nativeUnloadProtected`,
`headCompletionInfoChecked` and `priorRowCleanup` booleans were broader than
their assertions: they did not independently assert each active-phase unload
guard, observe info after a completed HEAD, or prove deletion of the exact
replaced row. Those specific browser claims are qualified here, without changing
old results or hashes. Unit/TCP/local Storage checks remain separate evidence.
The new canonical harness in the [PR review report](recording-reliability-pr3-coderabbit.md)
uses monotonic IDs, exact target/offset and event-order assertions, and is rerun
at the current application source. Do not execute archived scripts to infer
stronger historical evidence.
