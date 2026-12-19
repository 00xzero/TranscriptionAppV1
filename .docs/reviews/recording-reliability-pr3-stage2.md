# Recording reliability PR 3 — stage 2 review

**Status:** stage 2 implementation and validation are complete after Hamza's
explicit authorization. Awaiting review; implementation stops at this boundary.
No push, PR, paid review, dependency upgrade or feature changelog entry.

Branch: `codex/recording-reliability-pr3`, targeting
`codex/recording-reliability-and-simplification`, not `main`. Stage 1 remains
[approved at its recorded source](recording-reliability-pr3-stage1.md). The
[approved plan](recording-reliability-pr3-plan.md) governs this stage. The local
integration status commit `d82a936` is preserved in the branch ancestry.

## Source and review range

Final application source: `f84207a9ebfa96a63f9a65b744a1847fc3fc59ad`.
Review application changes with `git diff a004535..f84207a` (or use `f6a6377` as
the earlier stage 1 documentation boundary; `a004535` only records approval).

| Ordered commit | Change |
| --- | --- |
| `633ec59` | A/B first, separately: confirmed-gone canonical sweep on Retry; restored recovery title relative to create |
| `2ba29ea` | Offline retention without a timer or auto-resume; file controls, unload warning, callback ownership and late-create abandonment |
| `f84207a` | Immediate caller cancellation for preparation reads and backup waiting; preserve shared connections, writes, deletion and claims |

No application changes followed this source during final validation. All **754
tracked frontend files**, excluding environment templates, matched the disposable
production copy byte for byte. The [source proof](recording-reliability-pr3-stage2/source-proof.json)
contains their SHA-256 values. Dummy isolated configuration is not source or
hosted-service evidence.

## Review leftovers A and B

- **A:** `capture/upload.ts` shares `sweepGoneCanonical` between pre-transfer
  known-ID absence and post-link confirmed absence. It calls the existing delete
  route with the original canonical ID/account, then clears canonical state and
  stops with the existing removed-transcript message. Failed sweep adds cleanup
  uncertainty. A failed absence read retains all state; no create occurs in that
  attempt. Tests reproduce row deleted during transfer → accepted bytes → link
  PGRST116 → failed absence read → Retry confirms absence, with successful and
  failed sweep. File intent recreation remains a subsequent explicit action.
- **B:** `sessionRecovery.saveRecovered` also considers title changed when it
  differs from this submission's create title. An edited X → failed Save →
  original O now links O. An untouched original title still preserves an external
  rename. Canonical title comparison continues to omit redundant title writes.
  Real session plus capture-pipeline tests cover both cases.

The first commit passed three targeted suites/168 tests, direct TypeScript and
changed-file lint before later stage 2 implementation. The final suite includes
those regressions again.

## Delivered behavior and ownership

| Trigger | Result |
| --- | --- |
| Offline before a request | Friendly offline failure; no request dispatched |
| Offline during create, canonical read or TUS | Active attempt settles; source, intent, canonical state and valid TUS URL remain for explicit Retry |
| Online event | Retry becomes available; no automatic upload, create, link or start |
| Offline during small single PUT | Existing exception remains: no app timeout or in-flight cancel; retain guarded work until PUT settles, then stop before link if still offline |
| Definite create refusal | Metadata stays editable; ambiguous dispatched create locks it |
| Active preparation/create/TUS | Only phase-enabled Cancel upload stops the file submission; X/Escape/outside cannot dismiss |
| Single PUT/link/start | Cancel disabled, with phase explanation; saved outcomes retain existing reconciliation/deadline rules |
| Failed file submission | Escape/outside blocked; X, Cancel, removal or replacement explicitly abandon; unload warning persists until success or abandonment |
| File Cancel then same File resubmission | Old submission ends immediately; editable controls, fresh intent/destination, independent of old background cleanup |
| Late create response after explicit file Cancel | A newly confirmed page-owned unlinked row is cleaned once under its original owner; linked/uncertain rows remain protected |
| Account stop | Invalidate file callbacks/handles, suppress late preferences/close/warnings/navigation; no rebinding to another account |
| Cancel live/recovered preparation | Caller settles without waiting for native read/onabort; audio, persisted intent and claim remain for Retry |
| Next Save before old read settles | A new action may start; old completion/rejection cannot cache a File, upload or clear the new controller/claim |

`connection.ts` owns each request's offline listener, transport abort and existing
request deadline. It has no offline polling/timer or reconnect continuation.
`storageTransfer.ts` uses `abort(false)` on offline, preserving its memory handle;
retry origin/offset guards, disabled fingerprint persistence, accepted-progress
budget, one fresh restart, completion-info verification and token ownership remain.
Single PUT's exception and TUS/create/link/start deadline policy are unchanged.

`useCapture.ts` owns synchronous single-flight and per-attempt/submission guards.
`useCaptureForm`, `CaptureModal` and `CaptureFooter` expose the controls and lock
fields once a transcript may exist. Removal/replacement starts a new logical
file submission, including invalid replacement. Native unload protection covers
active and retained Retry state. The live recording Retry page now follows online
status; recovered Save already had online-event gating. Neither resumes itself.

`readCancellation.ts`, `recordingFile.ts`, `sessionUpload.ts`, `sessionRecovery.ts`
and persistence read methods pass optional signals through row, chunk and both
key reads. Adapter cancellation aborts only its own readonly transaction, best
effort, and settles the caller without awaiting `onabort`. Waiting for the shared
connection is cancelable without resetting/closing it or causing a reconnect
retry. Late results are observed and ignored. Backup queue waiting is cancelable
while writes continue; its existing bounded backup deadline is retained.

Account invalidation cancels preparation under its original action/claim. This
does not introduce cancellation of a link/start or confirmed-save settlement.
Recordings still retain their canonical row/ID/intent/audio/claim on Cancel;
Discard remains separate. Integrity validation, retained prepared Files,
cleanup-only markers, first-commit readiness, parent-last deletion in five-chunk
batches, accepted deletion past the caller deadline and persisted-page-only
transaction abort remain intact.

## Validation

| Check at final source | Result |
| --- | --- |
| Full Jest, actual checkout | 237 suites / 3,332 tests / seven snapshots; exit 0, 101.11 s |
| Route generation and typecheck, source-matched copy | Exit 0 |
| Full lint | Zero errors, 60 existing warnings; exit 0 |
| Scoped lint including changed tests/UI | Zero errors, five existing effect warnings; exit 0 |
| Production build, isolated copy | First attempt advisory stop, exit 1; unchanged retry passed, exit 0 |
| Controls/transport/modal focused run | Eight suites / 193 tests; exit 0 |
| Read/session/reconciliation focused run | Three suites / 179 tests; exit 0 |
| Combined production Chrome | All 23 scenarios passed (17 recording/recovery, six file); exit 0 |

The full suite includes the real installed TUS client over loopback TCP (progress
replenishment after five/eight separated failures and bounded no-progress retry),
plus existing stage 1 resume/origin/completion/timeout regressions. New adapter
tests hold a native read and its abort event indefinitely, cancel a shared open
wait, and verify unrelated reads still use the same connection. Session tests
cover stalled backup/row/first-key/chunk/second-key reads, immediate Retry/Save,
late rejection, account invalidation and claim retention. UI/hook tests cover
single-flight, metadata lock/refusal, cancellation, unload retention, dismissal
and stale success side effects.

The build still reports the pre-existing Next.js security advisory; no dependency
was changed. Full Jest retains its existing listener and delayed-exit warnings.
The final Chrome run also logs one late fixture-response timeout after all
scenarios passed and browser shutdown began; its exit status is 0. This is a
disposable interception callback, not a pending application submission.
Raw logs preserve their original bytes, including terminal whitespace. See
[verification and artifact hashes](recording-reliability-pr3-stage2/verification.json).

## Browser evidence and limits

Headless **Chrome 159.0.8154.108**, optimized production Next.js 16.4.4, Node
24.12.0. The browser uses actual MediaRecorder/IndexedDB, real installed TUS/XHR,
real DOM interactions and Chrome offline events. Auth, transcript APIs, database,
Storage and start outcomes are disposable stand-ins. No provider runs, hosted
policy claim or real Storage/S3 claim follows from these browser results.

The final combined harness retains all 17 recording/recovery scenarios, including
`unreadableChunkDoesNotBlockStart`, and adds file scenarios for definite refusal,
Escape/outside/X, editable versus canonical-locked fields, replacement cleanup,
single PUT/link/start cancellation gates, native unload retention, offline TUS
HEAD/info Retry without another create/POST, immediate same-File resubmission
while old deletion is pending, and an active file account switch. A delayed
recovered read remains unreleased until after Cancel has settled and the next
Save has begun. Unit tests additionally cover missing native abort notification;
the browser hold delays transaction completion after the real database transaction
has finished, so it does not claim to reproduce an engine-level native lock.

Fixture development attempts are retained: `browser-1` passed 17 recording cases
and one file case, then its title selector accidentally read the library search
field; `browser-2` failed script syntax before launching; `browser-3` passed all
17 recording cases and three file cases, then the app correctly refused a TUS
Location with `localhost` instead of configured `127.0.0.1`. The corrected
file-only run passed all five then-existing file cases. These were fixture fixes;
application source and production build stayed unchanged. The final combined
23-scenario result passed and is the review evidence, rather than those partial
attempts. The final [harness](recording-reliability-pr3-stage2/browser-final.mjs),
[results](recording-reliability-pr3-stage2/browser-final-results.json) and raw log
are retained.

Screenshots from this source:

- [Offline file retained, Retry disabled](recording-reliability-pr3-stage2/file-offline-retained.png).
- [Definite refusal leaves title editable](recording-reliability-pr3-stage2/file-create-refused-editable.png).
- Recording-chain/resume/autostop captures also remain in the evidence folder;
  their inherited `pr2-stage1` filenames do not identify their current source.

**Real local Storage:** stage 1's eleven cases, including title/source linking
under actual RLS/grants, remain evidence at their own source. They were not rerun
in stage 2. This stage did not start or reset Supabase, mutate its data/volumes,
or change secrets. The local file backend has no hosted expiry contract; injected
404/410 and loopback protocol tests do not prove hosted S3 behavior.

**Still separate:** a separately authorized hosted interrupted upload larger than
6 MiB, recording the actual Location hostname; real Safari/iPhone verification
and dedicated iPhone support; cross-reload TUS resume; chunk-only scans;
server abandoned-upload cleanup/rate limiting; duration-refusal library download;
dependency advisories. No WebKit/WKWebView, visible or headless, or shared
Claude-note script was run. Real iPhone is not a PR 3 merge gate.

Stage 2 review, then holistic review of this one PR, are still required. Add the
feature changelog once at final integration. Further implementation or publication
waits for Hamza's next instruction.
