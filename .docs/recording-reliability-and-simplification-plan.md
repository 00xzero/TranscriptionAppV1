# Recording reliability and simplification

**Status** — All three delivery PRs are merged into
`codex/recording-reliability-and-simplification`: #163 at `41a281e`,
#164 at `b5afe5d`, and #165 at `7746840`. The
baseline and implementation
reports retain their original verification sources and limits. PR 3's final
application source is `d1bfc0b`, with publication recorded at `2b69735`.
See the final PR 3 report.
Final integration checks and focused documentation are recorded in the
final integration report,
with one feature entry in `CHANGELOG.md`. This integration follow-up changes no
application code. Claude's final review found no application blockers; its
documentation corrections are applied. the maintainer authorized draft publication;
merging to `main` still awaits his explicit instruction.

## Delivery

Use the editor feature's delivery model. The integration branch
`codex/recording-reliability-and-simplification` starts from `main` at
`5a02579`. Its baseline commit records this plan, the review decisions and
the checks on unchanged application code. Each delivery branch starts at the latest integration tip
after its predecessor merges and opens against the integration branch. Use
separate commits within a PR where that makes risk and verification easier to
review.

| PR | Head | Scope |
| --- | --- | --- |
| 1 | `codex/recording-reliability-pr1` | Duration guard, safe recovery and one recording submission flow |
| 2 | `codex/recording-reliability-pr2` | Local durability and long-session behavior |
| 3 | `codex/recording-reliability-pr3` | Resumable transfer and file-upload lifecycle |
| Integration | `codex/recording-reliability-and-simplification` | Final verification and one feature changelog entry before merging to `main` |

### Baseline and shared rules

- Reviewed source at `5a02579`. The original existing-object Retry bug is fixed
  by `f65dfb5`. The baseline records the 55 focused tests, full checks and
  production-browser smoke with synthetic services. Keep mock, real-browser
  local and hosted results distinct.
- Record local browser behavior for stop, live retry, reload recovery, saved
  media with failed or ambiguous start, file upload and account switch. Capture
  current render counts and a short production-build memory and byte-rate
  sample. Use disposable accounts, a throwaway project and synthetic media.
  Fault-inject transfers and writes at controlled boundaries. Clean up only
  fixtures created for verification. Keep provider calls mocked for transfer
  fault tests.
- Keep the original internal account UUID on each attempt. Preserve
  account-bound API requests, per-request Storage tokens, RLS, intent-keyed
  create/start, source-link reconciliation and existing project-deletion guards.
  Recordings may roam in-app. Keep the sign-out and unload protections.
- Keep a distinction between audio still local, media durably linked with
  transcription needing attention, and a start whose result is unknown.
  Finish a local recording after confirmed media handoff or explicit discard.
  Never interpret a timeout alone as permission to delete linked media or
  create another job. Keep the current successful-create project fallback and
  surface its warning. An existing transcript keeps its existing options and
  project assignment on retry.
- For each PR, run changed-file lint, typecheck, targeted tests and the browser
  checks specified below. At integration run full Jest, lint, typecheck and
  production build. Attach UI captures and the before/after evidence with
  coverage limits. Hosted checks use a separately authorized test environment.

## PR 1 — Duration guard, safe recovery and one recording submission flow

**Delivery.** PR #163 merged into integration at `41a281e`. The final
implementation commit is `0885c5c`. See the
Safari follow-up for final fixes and
verification limits. The steps below retain the agreed PR 1 scope.

1. **First implementation commit — warn and stop at the selected engine's
   duration limit.** Use `ENGINE_CAPABILITIES` in
   `frontend/core/transcription/engines/capabilities.ts` and resolve the
   options selected in `CaptureModal.tsx` at `attachAndStart` in
   `frontend/lib/recording/sessionActions.ts`. Use the existing
   `getElapsedActiveMs` and tick observer, with checks on chunk delivery and
   resume so a delayed timer cannot be the sole trigger. Use a warning and
   stop threshold with headroom for final chunks. Show the stop reason on
   `app/(app)/recording/new/page.tsx`, reusing the existing budget/status UI.
   Route both limits through single-flight `stopAndFinalize`; keep the byte
   limit and the server's measured duration check authoritative. Agree the
   warning and stop interaction before coding this commit. Validate
   pause/resume, delayed ticks and actual recorded duration with a shortened
   test budget. Active time is a browser estimate, particularly after
   suspension, and the guard applies to new live recordings.
2. **Add export and confirmed discard.** Use `getFinalizedRecordingFile` in
   `sessionUpload.ts` for the retryable error screen and a shared file builder
   with `saveRecovered` in `sessionRecovery.ts` for
   `components/RecordingSession/RecoveryModal.tsx`. Reuse
   `DiscardRecordingDialog`. Export is local-only, user-initiated and retains
   the app's copy. On account change, hide the recovery dialog and invalidate
   pending actions. `RecordingSessionContext.tsx` must check the account-change
   state as well as the UUID. Gate probe, save, discard and export at action
   boundaries. Recheck after awaits before a new user action, download,
   chaining or navigation. Stop new work on the frozen page and let in-flight
   work settle under its original owner. If the media link was confirmed,
   finish local cleanup for that same claimed row, or persist the cleanup-only
   marker if deletion must be retried. A known link is sufficient even when
   the start outcome is unknown. If the link is unconfirmed, retain the row
   and audio for the original account's next sign-in. Release only that
   claim after settlement. A discard transaction committed before the
   switch stands. Keep `AccountChangedScreen.tsx`'s memory-only export scoped
   to the stopped page.
3. **Share recording submission and split save from cleanup.** In
   `sessionUpload.ts` and `sessionRecovery.ts`, share single-flight
   execution, progress and outcomes for live stop, live retry and recovery.
   Use `sessionCore.ts` and `sessionTransitions.ts` to keep live queue teardown
   and recovered-row cleanup distinct. Keep the recovered row and claim while
   it uploads or retries. Store a cleanup-only outcome after confirmed media
   handoff and before deleting the local copy. On the next load, the
   original account's recovery probe quietly retries deletion under the
   claim. A marked row stays out of the recovery dialog even if deletion
   fails again. Keep the marker for a later sweep and continue to other
   recoverable rows. Cleanup retry never calls capture upload. If neither
   marker nor deletion can be persisted, retrying the same intent can
   reconcile the original start. Remove the automatic fresh-key fallback
   from `dispatchStart` in `frontend/lib/capture/upload.ts` for all capture
   submissions carrying an upload intent, including file uploads once
   PR 3 assigns them one. Report saved media needing attention and leave a
   new job to the explicit library **Transcribe** action. Keep normal
   replay of the original key for an ambiguous start.
4. **Require the saved upload intent for recovery submission.** Before
   `saveRecovered` calls `runCaptureUpload`, require a valid persisted
   `uploadIntentId` and reuse it for filename, create and start. An otherwise
   recoverable row with a missing or invalid intent is export-only, with
   explicit discard still available. Normal captures have persisted the
   intent since `4cbd0bc` and the normal retention window is seven days.
   Avoid a backfill and the timestamp filename fallback. Cover null IDs
   accepted by today's schema and carry this rule into PR 2's compatibility
   reader.
5. **Show progress and handle cancel.** Pass progress and the existing upload
   signal from the shared submission path to `RecoveryModal.tsx` and
   `useBeforeUnloadGuard`. Allow cancel before linking, preserving audio
   and returning to a retryable state. Once link begins, disable cancel and
   let reconciliation finish. Small single-PUT uploads cannot be interrupted
   in flight. Gate cancellation accordingly and keep the unload guard until
   settlement. Recovered uploads must not publish themselves as live
   microphone owners.

| Reuse | Extension |
| --- | --- |
| `ENGINE_CAPABILITIES`, active elapsed time, size budget and finalize path | Duration warning and stop alongside bytes |
| `DiscardRecordingDialog`, `getFinalizedRecordingFile`, `AccountChangedScreen` download behavior | Shared confirmation and local export with bounded URL lifetime |
| `runCaptureUpload`, `submitFinalizedRecording`, `saveRecovered`, `useBeforeUnloadGuard` | Common progress/outcomes and account-bound actions |
| Existing intent field, queue teardown, recovery claim and chaining | Require persisted intent and quietly retry marked cleanup under the claim |

**Acceptance.** Cover both duration and byte limits, pause/resume, delayed
ticks and final chunks. Export and retry after failed link, offline and failed
export. With Web Locks, two tabs cannot submit one orphan concurrently. Cover
export-only recovery for missing intent, cancel before link, lost link or
start response, a prior job that errors after save, cleanup failure with
repeated clicks and reload, deleted/deleting project, and account change
before or during save, discard or export. Verify the original account sees
unconfirmed audio on next sign-in, while a confirmed save is cleaned up or
marked for quiet cleanup. Keep the existing Retry regression. Verify one
canonical transcript and no new job from cleanup retry or capture replay of
an errored start. For a recovered save, show the same outcome-specific notice
as live capture for both `saved_needs_retry` and `saved_status_unknown`,
including on other app routes and when recovery chains to the next recording.
Verify the degraded lock fallback separately.

## PR 2 — Local durability and long-session behavior

**Status.** Both stages are implemented and reviewed. Stage 1 was approved at
`1960aa6`, stage 2 at `b36028d`, and the test-only follow-up at `1b88b38` received
holistic approval except for one WebKit back/forward-cache fix before the PR.
That fix is implemented in `ee009c1` and approved at `9318346`; see the
cache follow-up report, alongside
the stage 1 and
stage 2 records. No further plan
review is needed for the final test-only follow-up and documentation. the maintainer
authorized the completed merge into integration. Real iPhone verification is
no longer a merge requirement for PR 2 or PR 3. iPhone support is deferred to separate dedicated work and has
not been verified.

PR #164 merged into integration at `b5afe5d`, from source tip `ba45de7`.
The CodeRabbit follow-up implements
two approved adapter fixes in `a00e4a5`: unreadable chunk scans retain audio and
settle recovery/Start, and deletion readiness removes the init chunk even when
malformed keys sort first. See the follow-up report.
The requested checks passed and are recorded there. Claude's quick check and
the maintainer's merge authorization are complete.

Reviewed against integration commit
`41a281e2cdaa8e2b6952d22285451dd849b0ea15`, including PR #163 (final implementation
commit `0885c5c`). Implementation uses `codex/recording-reliability-pr2`, targeting
`codex/recording-reliability-and-simplification`. Delivery retains the two
sequential implementation-review stages on this branch:
recovery/expiry/discard/reconnect first, then teardown/mute/mic meter. Open one
PR only after both stages are complete and reviewed holistically, as the maintainer
requested. PR 3 starts from integration after PR 2 merges.

### PR 1 baseline and safeguards

Preserve duration/byte guards, downloads, outcome-specific notices, account and
cancellation boundaries, original upload intents, claims, matching presence
cleanup, cleanup-only markers, and final-chunk draining. Stop calls `stop()`
alone; do not restore a separate pre-stop `requestData()`. the maintainer reported his
Safari check with Claude passed; this is prior evidence, not PR 2 verification.

The PR 163 follow-up supersedes the old
transactional-deletion assumption. Writes enqueue the parent first. At PR 1's
merge, the adapter deleted at most 20 ascending chunks per transaction and
removed the parent last. Accepted deletion continues beyond a caller's three-second wait;
in-page pending deletions are shared and skipped by probes. A later failure
retains the parent and a missing prefix. An interrupted delete itself cannot
leave remaining chunks without a parent. The separate degraded-lock late-writer
race remains a reason to reconsider chunk-only GC if reproduced; that scan stays
deferred. PR 2 changes foreground waiting to a first-commit boundary and plans
smaller batches, as specified below.

The follow-up measured WebKit deletion at 9.14 s for 3,600 chunks and 37.52 s for
7,200 chunks. Claude additionally reported:

- A five-hour recovery fixture took 19.6 s in WebKit versus about one second in
  Chrome with the Blob-value scans; three waiting recordings took 55 ms with
  keys plus saved bytes and the two-pass probe.
- At 18,000 chunks the first delete batch committed in about 0.6 s.
- With batches of 20, a new recording's backup fell eight seconds behind after a
  minute; batches of five kept up at similar deletion speed.
- Reopening mid-delete delayed the next dialog by 4.2 s, including the existing
  three-second cleanup wait. Live discard of 7,200 chunks blocked Start for
  about 37 s.
- A chunk arrived after a mute event in WebKit, so chunk delivery cannot clear
  a mute warning.

These additional measurements are reviewer-reported, not independently verified
here. Reproduce them before/after implementation. Chunk-count fixtures represent
stream size and chunk count, not hours of sustained live microphone capture.

### Reuse first

| Existing owner | Extension |
| --- | --- |
| `PersistedSessionSchema`, `resolveTranscriptionOptions` | Tolerant read fields with explicit compatibility status; preserve historical defaults |
| `validateChunkStream`, `meetsRecoveryFloor`, `assessTruncation` | Mandatory init/contiguity and actual-byte action checks, independent of options/codec recognition |
| `IndexedDBSessionPersistence`, adapter fakes | Keep Blob values; keys/saved-size probe and first-commit/background deletion contract |
| `SessionWriteQueue`, terminal cleanup, session locks | Drain old writes before deletion; release ownership after irreversible prefix removal, not full deletion |
| `isDeleting`, `cleanupDeadline`, `confirmedHandoff` | Coalesce pending cleanup, preserve markers, and distinguish first commit from completion |
| `saveRecovered`, `readRecoveredFile`, recording submission | Export-only compatibility gates and actual stream validation; preserve existing canonical retry |
| Recorder callbacks and capture-health banner/provider | Mute warnings independent of chunk flow and visible across routes |
| `useSyncExternalStore`, `useMicTest` | Selective recording subscriptions and meter-leaf level updates |
| `sessionRuntime`, transition effects | Mechanical reset consolidation with explicit ownership lifetimes |

### Stage 1 — Recovery, expiry, discard and reconnect

1. **`fix(recording): separate audio recovery from saved options`**

   Scope: `persistence/types.ts`, schema-based adapter reads in `indexedDb.ts`
   and adapter fakes as needed, exports in `persistence/index.ts`,
   `probeRecoverableSessions` in `recovery.ts`, `RecoverableInfo` in
   `sessionTypes.ts`, hydration/action gates and `readRecoveredFile` in
   `sessionRecovery.ts`, and `RecoveryModal.tsx`.

   Prefer tolerant fields in the existing read schema, following `uploadIntentId`,
   rather than new raw-reader methods or a parallel adapter API. Represent invalid
   options, unknown codec/owner/age, and unrecognised cleanup-marker presence
   explicitly so parsing does not hide otherwise readable audio or erase a safety
   boundary. Keep new-write metadata valid through write types/validation. Invalid
   options must not become uploadable defaults during hydration. Update obsolete
   comments claiming owner/intent fields are still reserved/null.

   | Saved condition | Decision |
   | --- | --- |
   | Options absent in a supported historical format | Existing historical defaults |
   | Engine absent in supported legacy options | Existing Deepgram legacy default |
   | Options present but invalid/obsolete | Download/discard only; no replacement form, lookup or persisted choice |
   | Missing/invalid original intent | Download/discard only; never generate/backfill an intent |
   | Unknown codec or insufficient codec metadata | Download/discard only after stream validation |
   | Known codec, valid options/intent | Existing save/retry and canonical reconciliation |
   | Recognized cleanup-only marker | Quiet cleanup only; never upload |
   | Unrecognised cleanup marker | Block upload; do not drop the marker and treat the row as an ordinary recording; expiry still applies |
   | Unknown owner | No recovery visibility; seven-day expiry still applies with valid age and safe identity |
   | Unknown age/read failure | Retain; no destructive age inference |

   Unknown-codec export preserves original bytes with a neutral filename such as
   `recording.bin`, neutral MIME type and an explanation that the format is
   unknown. Do not infer WebM or delete based on current recorder support.

   Save and Download must read ordered keys and Blob values coherently, validate
   seq zero, contiguity, Blob values, actual total bytes and recovery floor before
   building a File, then recheck the original-account/action boundary. Do not
   renumber chunks. A missing start must block Save as well as Download, even
   after the dialog was opened or when saved bytes/options look valid. A failed
   read retains audio; a known partial delete is eligible only for cleanup.
   No separate body decoding pass is needed to sum Blob sizes. Preserve existing
   intent-keyed canonical retries, fixed transcript options/project and notices;
   add no canonical lookup or replacement-options API/UI.

2. **`fix(recording): expire incompatible and ownerless sessions safely`**

   Scope: tolerant read metadata, `sweepExpiredSessions` in `persistence/gc.ts`,
   invalid-stream cleanup in `recovery.ts`, and `NoWebLocksSessionLock.isHeld`
   in `lock/noWebLocks.ts`.

   Keep seven-day expiry for all identifiable rows with a valid creation age,
   including unknown/null owners, known foreign owners and malformed options.
   Unknown owner does not grant recovery access. Unknown/invalid/future age or
   failed reads leave the row alone. Require trustworthy storage identity.

   Check liveness, acquire a per-session claim, reread and match identity,
   creation time and available ownership metadata, then recheck expiry and
   pending deletion before accepting cleanup. An owner becoming known or changing
   during the decision requires reevaluation, not deletion using stale metadata.
   Reuse tolerant liveness fields without making options validity a prerequisite.
   Failed/ambiguous liveness remains conservative; no-Web-Locks protection is
   explicitly best effort across tabs.

   Preserve cleanup markers, ascending prefix deletion and parent-last ordering.
   Options/codec incompatibility alone never authorizes invalid-stream deletion.
   Integrate the first-commit waiting contract in commit 4. No chunk-only scan.

3. **`perf(recording): replace recovery Blob scans with keys and saved bytes`**

   Scope: `inspectAudio`/`probeRecoverableSessions` in `recovery.ts`, tolerant
   size metadata, adapter key readers/validation and recovery regression tests.

   Keep the existing two-pass probe and exact **1 of N** presentation. Inspect
   candidates to establish the count, then reacquire/reread/recheck the selected
   row under its claim. Do not replace this with lazy probing, a potential-count
   message or cached pre-claim authority. Retain multi-orphan ordering/chaining,
   original-owner filtering, presence/truncation checks and pending-delete skips.

   Both inspections always check numeric nonnegative integer keys, seq zero and
   contiguity. A missing prefix means partly deleted regardless of saved size,
   codec or options. Replace normal `chunkStats` passes with existing
   `bytesSoFar` when finite, valid and at least the recovery floor. Use it only
   as an approximate display/eligibility hint. If missing, invalid or below the
   minimum, calculate actual bytes with `chunkStats` before deciding eligibility;
   a lagging counter must not delete good audio. Do not add another persisted
   byte field. Read failures retain the row.

   Save/Download's actual-byte validation from commit 1 remains mandatory.
   Preserve the claimed recheck even though it repeats the cheap key read.
   Separate full inspection from cleanup waiting; commit 4 makes quiet cleanup
   continue at first committed progress or the existing three-second cap,
   whichever comes first.

4. **`fix(recording): finish discard in the background after its first commit`**

   Scope: deletion contract in `persistence/types.ts`,
   `IndexedDBSessionPersistence.deleteSession`/`deleteInBatches`, in-memory/no-op
   adapters and fakes, `SessionWriteQueue.closeAndDelete`/delete failure handling,
   `sessionRuntime` teardown, `sessionCore` terminal cleanup/ownership release/
   `waitForTerminalCleanup`, recording-start gating in `sessionActions.ts`,
   `discardRecovered`/chaining in `sessionRecovery.ts`,
   `RecoveryModal.handleDiscard`, live discard dialog/page wiring,
   `DiscardRecordingDialog.tsx`, GC/recovery cleanup and confirmed-handoff callers.

   Keep raw Blob storage. Introduce explicit coalesced readiness and completion
   signals for a deletion: foreground readiness means the first destructive
   chunk batch has **committed**, not that its requests were issued/succeeded.
   Completion means all chunks and the parent are deleted. For an already-empty
   stream, complete the safe empty-row cleanup instead of waiting for nonexistent
   prefix removal. Handle both promises' failures without unhandled rejections.
   Preserve full-completion semantics for callers that need them; do not silently
   redefine `whenSettled` as first-batch readiness.

   Reduce `DELETE_BATCH_SIZE` from 20 to approximately five (initial candidate:
   five), commit ascending keys and delete the parent last. Measure Chrome and
   WebKit throughput and interleaving with a new recording's writes. Do not trade
   durable-prefix removal or ordering for apparent UI speed.

   Explicit recovery discard shows **Discarding…** and disables repeated
   actions until the first destructive batch commits. Then close the dialog,
   clear matching presence, release the recovered claim and chain/continue while
   deletion finishes. Do not release this still-intact, explicitly discarded
   recording on a timer before the first commit: another tab could offer it.

   If the first recovery-discard batch fails, keep the dialog open with the
   existing confirmation error and another try. Preserve rejection propagation
   through `RecoveryModal.handleDiscard`: `ConfirmDialog.handleConfirm` already
   catches it, displays the error and keeps the dialog open. Do not add a
   swallowing catch that would turn failure into a successful dialog close.
   Add a regression test for this propagation and retry behavior.

   Live discard stays instant and synchronous for callers: stop the microphone,
   move to `discarded` and leave the page immediately, as today. Do not add a
   live **Discarding…** state, Retry flow or retained-memory requirement. Preserve
   synchronous dialog-free callers, including below-floor discards and
   CaptureModal. Only the session claim and global owner lock wait for the first
   commit; Start waits through the existing bounded gate. A gate timeout must not
   itself release an intact recording's locks or let Start bypass them. The old
   deletion's full completion must not block Start after first-commit readiness.
   Stop accepting late chunks and drain already accepted old writes before
   deleting; the old queue must not resurrect chunks after readiness.

   If the first live-discard batch fails, release the claim and owner lock and
   let the intact persisted row surface through the recovery dialog. This is
   failure recovery, not successful discard readiness. Do not turn live discard
   into an asynchronous error/Retry UI or retain its memory/File for this path.
   Clear only matching presence and keep release/probe work bound to the original
   session/account. Account-change rules still hide the old account's controls
   and preserve its audio if deletion was refused before acceptance.

   If a later batch fails, release background bookkeeping and leave the parent
   plus missing-prefix remainder for a later probe. Never reopen a valid Save
   path for this suffix. In-page pending rows remain skipped while deletion runs;
   after reload/another tab, missing-prefix validation provides the durable safety
   boundary. Recheck it on Save/Download, including an already-open dialog in the
   degraded-lock case: Save must be blocked once the prefix is gone. Background
   completion must not reset a new session, clear its presence or release its
   locks.

   Quiet cleanup retains `LOCAL_CLEANUP_TIMEOUT_MS` (three seconds): confirmed
   handoff after Save, recovery-probe cleanup and expiry continue at the first
   committed batch or after three seconds, whichever comes first. Release their
   claims at that boundary and continue with other candidates/app work. The cap
   preserves PR 1's protection against stalled storage. Releasing these claims
   at the cap is safe because the rows are cleanup-only, invalid or expired;
   the no-timer-release rule applies only to explicit discard of still-intact
   recordings. A pre-progress failure leaves the quiet-cleanup row for retry
   and lets other candidates proceed. Do not require a three-second wait when
   a first commit has already made progress.

   Keep accepted deletion running after the cap, account change or caller
   cancellation; guards may refuse before acceptance and the cap may prevent
   new work that has not been accepted. Preserve confirmed-handoff markers until
   parent removal. First-commit prefix removal is the durable early-release
   boundary for successful explicit discard across reloads/tabs; quiet cleanup's
   eligibility/marker checks justify its separate bounded-wait behavior.

5. **`fix(recording): reopen closed IndexedDB connections before downgrade`**

   Scope: `IndexedDBSessionPersistence.openDb` and safe operation wrappers,
   first-commit deletion integration, queue/durability tests.

   Invalidate closed connections; close/invalidate on versionchange. Guard cache
   changes by connection/open generation; close late successful opens from a
   failed/blocked attempt. Cover blocked upgrades and incompatible versions
   without deleting/recreating the database or unnecessarily bumping its version.

   Reopen and retry the same safe operation once for a connection-lifecycle
   failure, after its transaction has a definite outcome. Determine caller
   cancellation from **signal.aborted**, not the error name `AbortError`:
   connection/transaction failures may also use that name. Do not blanket-exclude
   AbortError from connection recovery. Check the actual lifecycle/error context;
   quota, permission, incompatible version and malformed data are not transient
   connection errors. Preserve identical chunk keys, metadata merge semantics,
   FIFO, parent-first writes and committed delete progress; no overlapping retry
   or resurrection of terminal rows.

   Once deletion is accepted, its detached background work must not be canceled
   by the original caller signal, including during reopen/retry. After retry
   exhaustion preserve sticky downgrade, one best-effort marker and retained audio
   references. They are not independent of browser storage-process loss; verify
   byte completeness before use. Read failures remain nondestructive.

**Stage 1 review gate.** Review commits 1–5 and their tests/browser evidence
before proceeding to teardown/mute/meter work. Resolve substantive findings in
this same PR and record dispositions. This is a review checkpoint, not another
PR/branch and not implementation authorization from plan approval.

### Authorized follow-ups before stage 2

After stage 1 approval at `ada3df3`, the maintainer authorized two separate fixes for
pre-existing WebKit storage-process failures. They do not authorize stage 2:

- Preserve the received byte count independently of Blob/File handles. Check
  Stop's built file and recheck Retry/Download, including stale stopped-account
  download controls. If short or unreadable, settle writes with a bounded wait
  and reuse recovery's stream/value/byte checks to rebuild from the original
  account/session backup, requiring the exact expected total. Never submit a
  shortened suffix or delete a good backup after failed verification. Keep the
  row and a retryable error when neither copy can be verified. Frozen-account
  exports remain memory-only and cannot start backup reads or upload work.
- Add `UnknownError` to the existing single safe-operation reconnect retry,
  preserving caller-cancel, quota and incompatible-version boundaries. Use other
  error names for permanent-failure fixtures; measure timed write loss in an
  isolated native WebKit store and retain rate limits/coverage caveats.

Implemented in `0599609` and `b55e7ef`, with cancelable preparation corrected
in `58141db`. See the updated stage 1 implementation and verification report
for native fault results, final-source Chrome regressions and remaining
full-app WebKit verification. iPhone support and verification are deferred to
separate dedicated work, outside PR 2 and PR 3 merge requirements.
the maintainer approved stage 1 at `1960aa6` and
then authorized stage 2. Its implementation and evidence are in the
stage 2 report. Claude approved
the app code at `b36028d`; test-only review follow-up is `3039b58`, with report
corrections and mutation evidence linked there. The final cache fix is approved;
the maintainer has authorized opening the PR after the final test/docs follow-up and checks.

### Stage 2 — Teardown, mute and mic meter

Implemented after the maintainer's authorization: the partial-recovery message fix is
`d380ee6`, steps 6–8 are `5d75438`, `0e1fd95` and `fd7ead8`, and verification
corrections are `3b53bd5` (SSR), `952342f` (single graph per acquisition) and
`5e17162` (late acquisition after meter unmount).
See the stage 2 implementation and verification report.
the maintainer has authorized the PR after final checks. PR 3 implementation remains
separately authorized work after PR 2 merges into integration.

6. **`refactor(recording): consolidate live runtime teardown`**

   Scope: `sessionTypes.ts`, `sessionRuntime.ts`, start rollback in
   `sessionActions.ts` and transition effects in `sessionCore.ts`.

   Establish equivalence for failed start, interruption, discard first-commit
   failure/readiness/background completion, confirmed handoff, retryable upload
   failure and frozen account. Then group live-only fields/share mechanical reset
   helpers. Keep owner identity, live/recovery claims, upload cancellation and
   finalized media lifetimes explicit. Do not undo stage 1's early release or let
   old completion mutate a new recording. A reset must not delete interrupted
   audio or release a busy recovery action. Preserve HMR/test seams; no broader
   state-machine rewrite or dev-import isolation work by default.

   Retain all received chunk references until finalization and the finalized File
   afterward, plus an independent expected byte total. These browser-managed Blob
   handles can lose their backing data despite remaining reachable in JavaScript.
   Stop, Retry and Download must check completeness and try a validated device
   backup when needed; if neither is complete, retain saved data and show an error.
   A persisted-prefix/memory-tail replacement remains unauthorized: either backing
   store can become unreadable, and a JS reference is not an independent RAM copy.

7. **`fix(recording): warn across routes during sustained microphone mute`**

   Scope: track listeners in `recorderController.ts`, callbacks/`recordChunk`/
   `checkCaptureHealth` in `sessionActions.ts`, runtime/snapshot warning causes,
   transition clearing, existing recording health UI and
   `RecordingSessionContext.tsx` for visibility outside `/recording/new`.

   The sustained-live-mute warning is agreed; it is no longer conditional on
   another product decision. Keep brief-interruption debounce; replace mute's
   salvage/auto-submit callback with warning/unmute signals. Guard late callbacks
   by controller/session. Chunks, including nonempty chunks after mute, must not
   clear it. Unmute clears the mute cause without hiding an independent stale
   capture warning; pause/resume does not falsely imply unmute. Surface a clear
   warning outside the recording route too, using existing app-level notice UI
   without duplicate notices on each chunk/tick; keep recovery/end-state handling
   consistent and verify across navigation.

   Track end, inactive recorder and recorder error retain salvage/empty-floor
   rules. Stop, bytes and duration retain single-flight finalization/final drain.
   Dispose clears listeners/timers. Preserve the watchdog's targeted flush; do
   not restore a pre-stop flush. Verify controlled interruptions and distinguish
   native browser evidence from dispatched synthetic events. Real iPhone
   interruption/resumption is deferred to separate dedicated iPhone work.

8. **`perf(recording): isolate microphone levels and recording subscriptions`**

   Scope: `useMicTest.ts`, a meter leaf/hook,
   `CaptureModal/RecordAudioPanel.tsx`, `CaptureModal/CaptureModal.tsx` and
   `RecordingSessionContext.tsx`; other consumers only with profiling evidence.

   Keep acquisition, device choice, Safari prewarm and stream transfer in the
   existing lifecycle. Publish analyser levels in the meter leaf. Disconnect/close
   its graph on stop/transfer/replacement/unmount without stopping transferred
   tracks. Preserve accessibility and device/error feedback.

   Subscribe `useRecordingState` to primitive state and Capture Modal to stable
   active/recoverable selections instead of the full snapshot. Narrow measured
   provider selections without freshly allocated snapshots. Preserve elapsed-time
   subscriptions, SSR, owner-loss probes, account effects and duration/outcome/mute
   notices. No pill-clock restructuring unless profiling justifies it.

   Compare the same speech WAV, Chrome settings and production commit window
   before/after using the baseline procedure.
   The prior steady-tone 17-render sample is smoke evidence. Level changes should
   commit the meter leaf, not the whole modal solely for levels; ticks/chunks must
   not commit a closed modal solely through a broad subscription. Existing timer
   and pill remain accurate.

9. **`docs(recording): record PR2 verification and review dispositions`**

   Record both stages' results, screenshots, before/after measurements, limits
   and substantive review dispositions. Correct obsolete schema/deletion wording.
   Keep the single feature changelog entry for final integration. Drop the Opus
   experiment; no bitrate change is planned. Dev-import isolation and pill-clock
   work are outside the default scope unless profiling establishes a need.

### Production baselines and acceptance

Use isolated production builds, disposable profiles/fixtures and the same inputs
before/after. Record commit, engine version, hardware, chunk sizes/construction,
cold/warm conditions and repeated samples. Keep reported reviewer measurements
separate from newly observed results.

| Measurement | Required comparison |
| --- | --- |
| Recovery | Short, 3,600, 7,200 and approximately 18,000 chunks in WebKit and Chrome; single and three waiting recordings; retain exact count and claimed recheck |
| Probe phases | Listing, both key passes, any fallback Blob cursor, hydration and later File construction; zero `chunkStats` on the normal saved-size path |
| Delete concurrency | Batch 20 baseline versus five; first commit, full completion, new recording start latency, durable-write lag/queue backlog over at least one minute; both engines |
| Reload/probe | Reload or second tab mid-delete, first-commit cleanup wait, next dialog latency, missing-prefix exclusion and next-probe retry after later failure |
| Speech meter | Same WAV/flags/three-second production window, modal/meter committed-render counts |
| Subscriptions/memory | Closed modal/provider commits; existing clocks accurate; retained-reference fallback and byte verification, chunk bytes, JS heap and native footprint where measurable, finalization peak |
| Mute | Track muted/readyState, recorder state, chunks after mute, warning/unmute and route changes; real iPhone interruption deferred |

Require materially improved WebKit recovery without normal Blob scans, preserved
exact-count/revalidation semantics, and new-recording backup keeping up during
background deletion. Report first-commit latency separately from full deletion;
about 0.6 s is reviewer evidence to reproduce, not a timer or promised threshold.
A new recording must not wait the old deletion's full 37 s. Keep fallback-scan
cost visible and do not infer native Blob memory from JS heap.

| Area | Targeted regression coverage |
| --- | --- |
| Compatibility | `recovery`, `recoveryModal`, `persistence/indexedDb`: legacy defaults, invalid options export-only, unknown/null codec, bad intent, tolerant owner/age, unrecognised marker blocks upload |
| Expiry/ownership | `persistence/gc`, `sessionLock`, `recovery`: seven-day boundary, ownerless/foreign rows, unknown/future age retained, changed reread, held/failed claims, tolerant liveness |
| Probe/action integrity | Two-pass keys/exact count, missing init/gap/bad keys/Blob values, stale size above/below/missing/invalid, read failure retention, Save/Download after partial deletion, multiple-orphan chaining |
| Background discard | Recovery confirmation waits for first commit; first-batch rejection reaches ConfirmDialog, error stays open and retry works; live discard/callers remain instant and synchronous with no pending/Retry UI; locks wait for first commit, Start uses bounded gate without premature release; first live-batch failure releases locks and surfaces intact recovery; quiet Save/probe/expiry cleanup uses first commit or `LOCAL_CLEANUP_TIMEOUT_MS`, whichever comes first; later failure, parent last, coalescing, late writes, pending skips, account guards, missing-prefix Save/Download blocked |
| Connections/queue | Close/versionchange, stale events, blocked/late open, version mismatch, one retry, AbortError with signal not aborted versus caller cancellation, quota, single downgrade, accepted deletion detached from caller cancellation |
| Runtime | All teardown paths; instant live stop/discard/navigation and synchronous below-floor/CaptureModal callers, no live retained-memory/Retry requirement; first-commit versus full completion tracked separately; live first-batch failure releases ownership and retains persisted recovery; quiet-cleanup three-second cap preserves stalled-storage protection; old callbacks/completion cannot mutate new session; recording/upload references and expected byte count retained, with completeness checks before use |
| Mute/finalization | Brief/sustained/repeated mute, chunks after mute, unmute, pause/resume, navigation and outside-route warning, ended/inactive/error, Stop/limit races/final tail |
| UI | Meter cleanup/transfer/prewarm, selector render boundaries, SSR, preserved notices and accurate existing clocks |

| Environment | Required real-browser verification and limits |
| --- | --- |
| Production Chrome with backend stubs | Real IndexedDB/Blob/Web Locks/recorders, speech/render comparison, long fixtures, batch-five throughput/write lag, downloads, reconnect and injected upload outcomes |
| Production WebKit with backend stubs | Same long recovery/deletion and concurrent backup checks; first commit versus completion, reload mid-delete, prefix exclusion, next dialog, available WebM/MP4 and Stop's final tail |
| Two actual tabs | Another tab during discard before/after first commit, recovery ownership, missing-prefix Save protection, account change before acceptance/during background cleanup, degraded fallback separately |
| Real iPhone (deferred; not a PR 2 or PR 3 merge gate) | Separate dedicated iPhone support work will cover new recording during deletion, discard/reload recovery, microphone interruption/resumption and background return; no iPhone verification is claimed here |
| Separately authorized hosted environment | Existing owner/foreign-owner policies, Storage and intent behavior where affected; local stubs do not establish hosted RLS or provider correctness |

Synthetic mute events/fake IndexedDB prove application policy, not native
interruption behavior or timing. Chunk-count fixtures do not prove hours of live
capture. Keep providers mocked for fault injection. Preserve truncation detection,
matching presence, cleanup-only markers, intent-keyed canonical retry and account
boundaries. Hosted checks remain explicitly outside local-stub verification.
iPhone coverage is deferred to separate dedicated work, not a PR 2 or PR 3 merge
gate; desktop WebKit and stubs must not be described as iPhone verification.

Run changed-file lint, typecheck and targeted suites per logical change. At stage
1 review include recovery/expiry/discard/reconnect tests and browser evidence;
at stage 2 include teardown/mute/meter results plus stage 1 regressions. Before
PR completion run the recording/capture/account regression set; preserve PR 1
checks for duration/bytes, final chunks, downloads, ambiguous link/start, cancel,
claims and notices. Full Jest/lint/typecheck/production build remain required at
final integration. Attach screenshots of changed discard/recovery/mute UI.

### Review disposition and deferred scope

The review decisions above replace the earlier proposal: no lazy probe/message,
no replacement-options lookup/form/persisted choice, no exemption from expiry for
unknown owners, no timer-based successful release of explicitly discarded intact
recordings, and no foreground wait for all delete batches. Quiet cleanup retains
its three-second cap; live discard stays instant. Recovery first-batch failures
propagate to the existing confirmation error UI. Blob storage stays. Mute warning
is agreed. There are no remaining product-choice approval requests from that earlier list; browser measurements,
first-commit failure semantics and both review stages still require verification.
Plan approval does not authorize implementation.

Chunk-only scans, library download after duration refusal, creation rate limiting,
server abandoned-upload cleanup and PR 3 transport resume remain deferred. No
Opus experiment is planned. Dev-import isolation and pill-clock work require
profiling justification before adding scope. Retain audio references, verify their
byte completeness and preserve device backup on failed reconstruction.

## PR 3 — Resumable transfer and file-upload lifecycle

**Status.** PR #165 merged into integration at
`77468407ad9c70d569bbbaf338a97fdfeb103775`, from source tip `2b69735`.
The accepted CodeRabbit fixes and Claude's final corrections are implemented
and verified at application source `d1bfc0b`. All ten inline replies and
one summary were published and verified before merge. The
final report records their
dispositions and evidence. The earlier report's pre-merge boundary is retained
as historical evidence. The approved planning and review history follows.

Stage 1 was implemented on `codex/recording-reliability-pr3`, created from
integration and targeting integration.
Claude approved stage 1 on recheck `4664812..63618d4`, documentation tip `f6a6377`.
the maintainer authorized stage 2, now implemented and approved by Claude in the
holistic review through `6abdf40`. See the
stage 1 approval and
stage 2 report.
The first separate commit, `633ec59`, resolves both leftovers: share the
original-account sweep-then-clear helper when Retry confirms known-ID absence,
and recognize a restored recovered title relative to submission.metadata.title
while preserving untouched external renames. Subsequent commits add offline/file
controls and prompt preparation-read cancellation. Their review, publication
and merge are complete.

Claude reviewed the detailed PR 3 plan
as ready with amendments, then approved its recheck with the recording Cancel
correction and project-warning clarification now incorporated. the maintainer accepted
all five product decisions, including no offline timer; no further full plan
review is needed. These amendments supersede PR 3's earlier offline deadline, cancellation and
canonical retry assumptions. Delivery uses two implementation-review stages in
one PR: real local Storage contract checks first, then canonical submissions,
resume, retained Files and timeouts; stage 2 covers offline state, file controls
and prompt read cancellation, after the separate A/B leftover-fix commit.
Stage 2 is approved. Holistic follow-ups are implemented in `5800b67`; the
holistic report records the quick
check. The subsequent publication and merge completed under the maintainer's instructions.
At final integration, update root `CLAUDE.md`'s upload and recording sections
alongside the single feature changelog entry. That integration documentation
work is deferred until the integration step.

Do not start any WebKit run, including headless Playwright WebKit or a background
WKWebView host, without first asking the maintainer and explaining why. Prefer real Safari
when suitable; never quit it. Do not execute shared Claude-note scripts.

iPhone support and real-device verification are deferred to separate dedicated
work. They are not merge requirements for PR 2 or PR 3, and iPhone is not verified.

Stage 2 implements cancellation during stalled local backup/recovery reads.
The earlier WebKit stalls were real; PR 2's `ee009c1` cached-page fix remains
intact. Caller cancellation now settles without waiting for native onabort,
without resetting the shared connection or changing accepted deletion. Saved
audio, late-upload guards, write settlement and original claims remain protected.

1. In `frontend/lib/capture/storageTransfer.ts`, resume TUS from the
   server's accepted offset for the exact same prepared `File` on user Retry.
   Bind the in-memory upload URL to original user, endpoint, bucket, path
   and immutable source. Disable TUS fingerprint persistence. Clear the
   handle on success, expiry, explicit cancel, discard, account change or
   source replacement. Keep the prepared recovered `File` through a
   same-page transfer retry so it matches the handle. Reload uses existing
   recording recovery and a fresh transfer if media is still unlinked. An
   expired or missing URL (404/410 only) permits a fresh transfer after canonical
   reconciliation. Disable automatic HEAD-to-create fallback as soon as a URL is
   available, and resume without an endpoint. Do not retry AccountChangedError.
   A complete HEAD is not proof the Storage object committed: verify object
   info and exact size with a short bounded recheck before linking or reporting
   completion, on automatic and explicit Retry alike. Definite missing object
   permits bounded fresh transfer to the same own-row unlinked path; retain local
   audio. Info read errors/mismatches never authorize link or local cleanup.
2. Handle bounded backoff and connection loss in `storageTransfer.ts` and
   `upload.ts`. If the browser reports offline, retain the prepared upload
   in retained offline state without an offline timer or pending unbounded wait.
   On reconnect, enable explicit Retry; never auto-resume. Clean up
   timers/listeners on cancel, disposal and account
   change. A network interruption keeps the canonical transcript and
   resumable transfer. The existing rollback would delete a fresh row and
   change the path on Retry. Explicit cancel terminates the partial upload
   where supported. Use a 120-second TUS inactivity watchdog (raw progress or
   response), abort(false), then HEAD/resume within the retry budget; do not set
   xhr.timeout. Create/link/start use 60-second deadlines distinguished from
   Cancel: link timeout reconciles, dispatched start timeout is status unknown.
   Small single PUT keeps no app timeout or in-flight cancel. Verify interrupted
   PATCH, response loss and own-row unlinked overwrite against local Storage.
   The local file backend does not reproduce hosted S3 expiry/partial chunks:
   inject 404/410, test authorization refusal on PATCH, and retain a later
   separately authorized hosted >6 MiB interruption check.
3. In `useCapture.ts`, `useCaptureForm.ts` and `CaptureModal.tsx`, add
   file-upload unload protection and phase-aware cancel. Retain a stable
   intent for a logical submission across retries and reset it for a new
   selection or a deliberate new submission. Make uploadIntentId required in
   runCaptureUpload and remove no-intent branches. While canonical ID is unknown,
   replay create with the same intent. Once known, Retry reads by ID with the
   account-bound client and skips create. Read error retains state. Creation
   warnings such as project_missing remain in the submission context
   (or are derived from the row read) and reach the user on successful Retry.
   Confirmed absence stops/clears canonical state, with a new file intent or the original
   recording intent available for the next explicit Retry. No server extension.
   Upsert only to this submission's own row/path after reading its source as
   null just before transfer; never send bytes to a linked row. Rebuilt recording
   Files invalidate resume URLs but may replace their own unlinked object.
   An edited recovered title is included in the link update when reusing an
   unlinked row, including after reload; canonical options/project stay intact.
   Recording Cancel (live or recovered) aborts, best-effort bounds termination
   and clears the resume URL, but keeps the canonical row, known ID, persisted
   intent, audio and claim; Retry reads by ID when known. Never delete that row
   on Cancel. Recording Discard can delete the page-owned row in background only
   if linking never began; remote cleanup must not block discard/new recording.
   File Cancel, failed-dialog X and file removal/replacement immediately end the
   old submission and make fields editable. Abort, bound termination waiting and
   then delete its eligible page-owned row in background only before linking.
   The next file submit uses a new intent even for the same File, independently
   of pending old deletion. Old cleanup cannot affect the new submission. Page-local
   file dedup does not remove that ownership; reload/unknown ownership and any
   uncertain link retain the row. Preserve media with a potentially accepted
   start. Lock file fields when a row may exist; definite create refusal remains
   editable. Active work stops only via phase-allowed Cancel upload; failed
   Escape/outside click do nothing, X abandons. Keep unload protection while Retry
   state exists. Share transport without IndexedDB storage for selected files.
4. For pending preparation/recovery reads, including saveRecovered, settle the
   caller immediately on its cancellation signal, best-effort abort that read's
   transaction, ignore late results and do not await a stalled onabort. Do not
   reset the shared connection or block new Save on the old action's settlement.
   Keep generation/claim guards, pending writes, accepted deletion, first-commit
   cleanup, malformed-value retention and persisted-only pagehide abort intact.

| Reuse | Extension |
| --- | --- |
| `transferToStorage`, installed TUS client and account-bound token getter | Scoped resume identity, bounded retry and terminal cancellation |
| `runCaptureUpload`, `createTranscript`, start idempotency | Reconcile outcomes and reuse logical file submission intents |
| `useCapture`, capture form progress, `useBeforeUnloadGuard` | File upload cancellation and refresh warning without changing app navigation |

**Acceptance.** A synthetic large transfer resumes at the server's accepted
offset after interruption. Cancel, concurrent retry, missing/expired URL,
wrong owner, changed source, offline retention/reconnect, API/TUS timeouts and
prompt read cancellation are exercised. Progress stays bounded and only
reports completion after storage acceptance. Verify no duplicate transcript or
active job, no bytes sent to a linked row or another submission's path, and no deletion of linked
media after an ambiguous start. Exercise both small and resumable uploads.
Recording Cancel then immediate Retry must use the same row with no delete
request. File Cancel then immediate resubmit of the same File must use a new
intent while old delete is pending. Verify project_missing still reaches the
user after successful known-ID Retry.

## Follow-ups and final integration

**Status.** Final integrated verification and documentation are recorded in the
final integration report.
Root `CLAUDE.md` upload/recording guidance is updated and the one feature changelog
entry is added. Hosted development TUS interruption >6 MiB and real desktop Safari
have current, separately scoped evidence; these do not establish hosted Safari,
iPhone or multi-hour capture. Historical reports retain their original sources.
Any later WebKit/WKWebView run still requires asking the maintainer first. Prefer real
Safari where suitable and never quit it. Claude's final review is complete and
the maintainer authorized draft publication; no merge to `main` is authorized.

- Track abandoned server upload cleanup and creation rate limiting separately.
  A null media link can belong to an active upload or a committed Storage
  object. Cleanup needs a safe lifetime and race protocol. Enforcement of
  creation limits must account for the authenticated direct insert path.
- Defer a library download action for a duration refusal. The preparation check
  returns before conversion, and the owner's Storage SELECT policy already
  permits a client-side download. The current library still offers no
  download for a rejected recording, and the browser cap cannot cover old
  recovery rows or every suspension case. Export before submitting a
  recovered recording is available in PR 1. If the remaining gap warrants
  a library action, start with the authenticated browser Storage client
  under existing RLS and validate the current linked source and account.
  `handle-media-prepare.ts` currently sends a generic
  `transcription_error`. Add a distinct structured failure reason before
  offering a duration-specific action. The completed-only editor media
  endpoint stays as it is.
- Track non-owner presence clearing if reproduced. Cross-reload TUS resume
  is outside this plan.
- Update stale recording/navigation documentation for shipped behavior.
  Record each PR's verification, any deferred item with its trigger, and
  Codex and Claude's disposition on substantive review findings before the
  final integration PR.

## Review record

Claude approved the revised three-PR plan with no blockers. Both reviewers
agreed to defer a library download and chunk-only cleanup, and to keep the
mute and bitrate checks bounded. The follow-up clarified PR 1's account
change, quiet cleanup, and upload-intent rules, and PR 2's handling of unknown
codecs. PR 1 uses the suggested export-only path for old rows without an
intent. Claude checked the changed lines in PR 1 steps 2–4 and PR 2 step 1
and confirmed approval. The baseline review added explicit recovered-save
notices to PR 1 acceptance and a speech-based mic-meter comparison to PR 2.
All three deliveries have since merged into integration. the maintainer authorized the
final checks, documentation and changelog work in the separate integration chat. See the final report for current evidence and limits.
No merge to `main` is authorized.
