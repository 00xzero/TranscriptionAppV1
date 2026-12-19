# Recording reliability PR 3 — detailed implementation plan

**Status:** Claude's recheck approved the plan with the Cancel/Discard correction
and warning-retention clarification below, now incorporated. Hamza has accepted
all five product decisions, including no offline timer. No further full plan
review is needed.
Hamza subsequently authorized stage 1, beginning with real local Storage checks.
Stage 1 review corrections are implemented on `codex/recording-reliability-pr3`
and Claude approved recheck `4664812..63618d4` at documentation tip `f6a6377`.
Hamza subsequently authorized stage 2. Both leftovers were fixed first in
`633ec59`; offline/file controls are in `2ba29ea`, and prompt read cancellation
is in `f84207a`. Claude accepted the design/A/B and requested six corrections,
implemented in `5a01bca`. Stage 2 is now approved per Claude's holistic review
of `d82a936..6abdf40`; its two small follow-ups are in `5800b67`. See the
[holistic follow-up report](recording-reliability-pr3-holistic.md). See the [stage 1 approval](recording-reliability-pr3-stage1.md) and
[stage 2 report](recording-reliability-pr3-stage2.md). PR #165 is now open against
the integration branch. Its CodeRabbit follow-up is recorded in the
[PR review report](recording-reliability-pr3-coderabbit.md); final corrections are
verified and pushed without force; the ten review replies and summary are posted.
Two implementation-review stages, one PR.

## Source and delivery boundaries

Reviewed shared checkout: `codex/recording-reliability-and-simplification` at
`d82a9365743aab602366a5a552d55b99b77a6924`, one commit ahead of origin. Preserve
that local plan-status commit. The reviewed plan was subsequently committed at
`c6c1873` before stage 1 implementation. PR #164 merged at
`b5afe5d8693f203d9e2e1335578dc44c45abc0e0`, source tip `ba45de7`, final application
changes `a00e4a5`. No application changes, branches, commits, pushes, service
mutations or paid reviews were performed for this planning work.

After authorization, create `codex/recording-reliability-pr3` from the latest
integration tip, targeting `codex/recording-reliability-and-simplification`, not
`main`. Keep the scope proportionate to one PR. Stage 1 review precedes stage 2;
follow Hamza's instructions at that review boundary. No implementation is
implicitly authorized by the review supplied with this document.

The [delivery plan](../recording-reliability-and-simplification-plan.md) and this
reviewed detail govern PR 3. Supporting reports:

- [Baseline](recording-reliability-baseline.md).
- [PR 163 Safari follow-up](pr163-safari-follow-up.md).
- [PR 2 stage 1](recording-reliability-pr2-stage1.md).
- [PR 2 stage 2](recording-reliability-pr2-stage2.md).
- [PR 2 cached-page follow-up](recording-reliability-pr2-bfcache.md).
- [PR 2 CodeRabbit follow-up](recording-reliability-pr2-coderabbit.md), latest
  verification limits and cancellation-history correction.

## Current owners and verified gaps

- `frontend/lib/capture/storageTransfer.ts`: one TUS client per invocation,
  bounded chunk retries, progress clamping and original-account token refresh;
  no explicit caller-owned resume handle or disabled fingerprint persistence.
- `frontend/lib/capture/upload.ts::runCaptureUpload`: transfer failure can roll
  back a fresh canonical transcript/path. Optional intents leave parallel
  no-intent rollback/cancel branches. Existing intent-keyed link/start ambiguity
  protections must survive consolidation.
- `frontend/lib/capture/useCapture.ts`: selected files have no logical intent,
  synchronous single-flight guard, cancellation controller or unload protection.
- `frontend/components/CaptureModal/{useCaptureForm,CaptureModal,CaptureFooter}.tsx`
  (the form hook is `.ts`): selected File lives with the form; close resets it;
  Cancel and dismissal are disabled throughout active work.
- `frontend/lib/recording/sessionUpload.ts`: live finalized File is retained and
  verified; backup reconstruction changes File identity. `runRecordingSubmission`
  routes live and recovered submissions through the shared capture pipeline.
- `frontend/lib/recording/sessionRecovery.ts::saveRecovered`: reads the row and
  builds a new File on every attempt. `readRecoveredFile` uses the shared reader.
- `frontend/lib/recording/recordingFile.ts::readPersistedRecordingFile`: exact
  two-pass key/count, init/contiguity, Blob-value, byte-floor and wrapped-file
  checks. Reads lack signals, so current Cancel waits for outstanding reads.
- `frontend/lib/recording/persistence/indexedDb.ts::transaction`: awaits work and
  transaction settlement; best-effort abort alone cannot promise prompt caller
  settlement. Preserve connection retry and cached-page transaction tracking.
- `frontend/core/transcripts/create.ts::createTranscript`: account/intent dedup
  returns the existing row without applying an edited recovery title. Unlinked
  path is derived from the request filename, which must remain frozen.
- The database protects a linked source key against replacement/clearing.
  Transfer policy must also prevent bytes being sent to an already-linked row.

Installed-client inspection confirms automatic resume HEAD can fall back to a
new POST if an endpoint is available; a complete HEAD calls success without an
object-info check. Its browser HTTP stack has no `ontimeout` handler.

Claude reports reproducing final PATCH 500 followed by complete HEAD: @tus/server
can finish chunk storage before `onUploadFinish` commits the object row. Therefore
HEAD offset == length does not prove durable object availability. Claude also
reports local Storage v1.80.2 does not authorize HEAD and uses a file backend
without hosted-style expiry/partial-chunk behavior. These are reviewer evidence,
not newly executed checks here; stamp versions/backend during stage 1 validation.

## Reuse first

| Existing owner | Extension |
| --- | --- |
| `transferToStorage`, installed TUS client | Scoped memory handle, controlled fallback, completion verification and inactivity watchdog |
| `runCaptureUpload`, account-bound Supabase client | Required intent, canonical row read, same-page abandonment classification |
| `createTranscript`, `dispatchStart` | Existing dedup while ID unknown and original start key |
| `useCapture`, form and footer | One file submission, Retry, unload and explicit abandonment controls |
| Live runtime and recovery claim | Retained exact prepared File/context and generation guards |
| Shared recording reader and persistence adapter | Prompt caller cancellation with best-effort readonly transaction abort |
| Existing delete route and handoff cleanup | Background same-page abandonment and preserved confirmed-save cleanup |

Keep state with existing owners. No global registry, persisted file upload
schema, alternate pipeline, server canonical-disappearance extension or optional
Storage constants split.

## Stage 1 — local contract checks, canonical identity, resume and timeouts

### 0. Verify the real local Storage contract first

After implementation authorization, inspect current stack/configuration before
changing or starting anything. Do not reset databases/volumes or redirect the
running app. Use disposable accounts/project/media, block provider dispatch and
clean up only fixtures created for verification. Record actual versions/backend.
Chrome is the default browser for these checks.

Required contract checks:

- Interrupt a >6 MiB upload after accepted chunks; observe HEAD and PATCH offsets
  and verify final object bytes/size using real Storage.
- Drop PATCH/final responses and test automatic and explicit Retry. Reproduce or
  fault-inject final PATCH failure plus complete HEAD while object info is missing.
  Verify zero link/start/local cleanup until object availability is established.
- Exercise object-info exact-size verification, bounded visibility recheck,
  missing-object restart and info authorization/network failure retention.
- Disable HEAD-to-create fallback and inject HEAD 403/404/410/500. Only 404/410
  may trigger the wrapper's fresh transfer. Test authorization refusal on PATCH;
  local v1.80.2 HEAD behavior cannot establish that authorization boundary.
- Local file backend has no natural expiry and differs from hosted S3 partial
  chunks. Use injected 404/410, label them as injected rather than real expiry.
- Test own-row unlinked-object replacement, linked-row byte refusal, supported
  partial termination/failure, cancellation races and account token refresh.
- Project deletion during transfer/link and original/foreign-owner access under
  actual local policies. No real transcription provider dispatch.

Mocks do not establish real Storage offsets, object commits or policies. Local
checks do not establish hosted behavior. Include an interrupted >6 MiB hosted
upload in a later separately authorized real-world pass; it is not silently
claimed by the local test.

### 1. `fix(capture): preserve canonical submissions and page-owned abandonment`

Files: `frontend/lib/capture/{upload,useCapture}.ts`,
`frontend/components/CaptureModal/useCaptureForm.ts`; existing create/delete
contracts and tests only as needed.

Introduce a small submission context: original account UUID, required
`uploadIntentId`, exact prepared File, frozen filename/content type, submitted
metadata, creation warning (including `project_missing`), known canonical ID/path,
transfer state, generation and sticky
`linkingBegan`. Keep title handling for recovery as specified below.

Make `CaptureUploadOptions.uploadIntentId` required in `runCaptureUpload` and
remove no-intent branches (including conditional cancel-gate, overwrite,
rollback and account-outcome paths). Update both callers and all test callsites.
All capture starts use `start:<intent>`; never mint a new job key for a prior
failed/ambiguous start.

Canonical retry rules:

- Unknown ID, including lost create response: replay create with the original
  intent and immutable filename.
- Known ID: read that row by ID with the original-account client and skip create.
  Preserve canonical options/project. Read error is retryable and retains state.
- Row absent: stop this attempt, explain the disappearance and clear canonical
  ID/path/resume state. A selected file receives a new intent; a recording keeps
  its persisted intent/audio and may create again on the next explicit Retry.
  Do not recreate within the same attempt. No server extension or migration.
- Preserve initial-create project fallback to Unfiled and its warning. A deleting
  project still refuses writes; retry does not move an existing transcript.
  Store `project_missing` in the submission context (or derive it from the
  account-bound row read): known-ID Retry skips create, so a successful Retry
  must still deliver the warning through the existing outcome/notice path.
- Just before transfer, read this submission's own row and require
  `source_object_key === null`. Never send bytes to a linked row. Expected linked
  media skips transfer and reconciles start; a different linked source is a
  conflict, not permission to overwrite/start another recording.
- Upsert is permitted only at this submission's own canonical unlinked path.
  Rebuilding a recording under the same intent may replace its own unlinked
  object, but cannot reuse an old File's resume URL.

Separate recording Cancel from destructive abandonment:

- **Recording Cancel, live or recovered:** abort the attempt, best-effort bounded
  termination, clear the resume URL, and retain the canonical row, known ID,
  persisted intent, audio and claim. Never call the delete route. Immediate Retry
  reads the same row by ID when known. If ID is unknown, replay create under the
  same persisted intent; no background canonical delete may race that replay.
- **Recording Discard:** abort and best-effort bounded termination, then delete
  the page-owned canonical row in the background only if linking never began.
  This remote cleanup must not block discard or a new recording. Preserve the
  existing local first-commit/claim cleanup semantics separately.
- **File Cancel, failed-dialog X, remove or replace:** end the old submission at
  once, invalidate its callbacks/handle and make fields editable. Abort, wait a
  bounded interval for supported termination in the background, then invoke the
  delete route only for its page-owned row whose linking never began. Every next
  submit gets a new intent, even for the exact same File, so it cannot dedupe to
  the row whose deletion is pending.

Use the existing three-second cleanup budget for bounded termination; this is
not a foreground delay for file editing/resubmission or recording Discard/new
recording. Background work captures its original submission/account/ID/path and
cannot mutate or delete a newer submission. Record termination/delete failure
without claiming cleanup completed. Abort and cleanup stay bound to the original
account, never the newly signed-in account.

A page-local file intent proves ownership across its same-page dedup retries;
`deduped: true` alone does not prohibit deleting that submission's own row. Rows
left by reload, recovered dedup rows without same-page provenance, unknown IDs
and any uncertain/started link stay. Retryable failure alone is not abandonment.
`linkingBegan` stays true across attempts; a later read showing null does not
prove an earlier link cannot still commit. Account change is invalidation, not
permission for new destructive work. Do not use a newly signed-in token to clean
up an old account's submission.

Recovery title amendment: if a recovered Save reuses an unlinked row and edited
title differs, include title in the source-link update. Apply this after reload
as well as same-page retry; a retained/dedup row must not swallow the visible
RecoveryModal title. Do not change canonical options/project, rewrite already
linked media/title through this flow, or make a separate title write before link.

### 2. `feat(capture): resume exact files and verify HEAD completion`

File: `frontend/lib/capture/storageTransfer.ts`, with small adjacent types only
if necessary. Bind memory-only resume URL to original account, resolved endpoint,
bucket, exact canonical path, content type/overwrite policy and exact File object.
Disable `storeFingerprintForResuming`; no browser-storage discovery or reload
resume. Identical filename/size/mtime does not establish File identity.

Set `upload.options.endpoint = null` in `onUploadUrlAvailable` so automatic
retries cannot fall back to creation. Explicit resume uses `uploadUrl` and no
endpoint. Preserve HTTP status for classification. Only surfaced 404/410 permit
fresh URL creation after canonical reconciliation; 403/500, malformed offsets and
other conflicts do not. Never retry `AccountChangedError`.

HEAD chooses the accepted offset, not displayed progress. Validate offset/length
against the prepared File. Keep six-MiB chunks, existing threshold, bounded retry
delays and original-account token refresh for every supported request.

**Completion from HEAD is provisional**, for automatic retries and user Retry.
Before full progress, transfer resolution or source linking, use the
account-bound `storage.from(MEDIA_BUCKET).info(path)` and require exact File size.
Use a short bounded recheck (proposed three-second total budget, initial check
plus delays of 250/500/1000 ms, all requests bounded by the remaining budget).
Track completion origin through supported response hooks; any path that cannot
prove a final successful PATCH must pass this HEAD-completion gate.

- Exact-size object present: transfer can succeed.
- Definite missing object after bounded recheck: invalidate URL and start a fresh
  transfer to the same own-row unlinked path, within a bounded restart budget
  (at most one such automatic restart per attempt). Keep local audio throughout.
- Info refusal/read failure or size mismatch: no link/start/confirmed handoff;
  retain source and show retryable error or conflict. Do not infer absence from
  an authorization error.

Complete HEAD alone must never yield `saved_needs_retry` and local deletion for
an object that was never committed. Preserve tests proving the gap explicitly.

Invalidate handles on success, expiry, explicit cancellation, discard, account
change, source replacement or disposal. Settle old writes before another transfer
may use the destination. Progress is bounded and below completion until Storage
acceptance, including the HEAD object-info gate; high-water UI is not an offset.

### 3. `fix(recording): retain exact prepared files across retry`

Files: `sessionUpload.ts`, `sessionRecovery.ts`, `recordingFile.ts`,
`sessionTypes.ts`, `sessionRuntime.ts` under `frontend/lib/recording/`.

Keep live context beside finalized recording and recovered context under its
claim. Cache the exact validated recovered File across same-page retries.
Recheck account, row/intent/marker/compatibility and structural integrity without
replacing the cached File solely for retry. Preserve two-pass/exact-count and
actual-byte validation. Recheck wrapped-file completeness before use.

Reconstruction invalidates old resume identity and may freshly upload the new
File only to its own unlinked row. Clear retained state on claim replacement,
resolution, discard or account change. Recovered upload never becomes a live
microphone owner. Preserve PR 1/2 handoff, cleanup, presence and ownership rules.
Read-cancellation implementation belongs to stage 2.

### 4. `fix(capture): bound stalled requests without classifying timeout as cancel`

Files: `storageTransfer.ts`, `upload.ts` and submission phase/result helpers.

Do not set `xhr.timeout`: installed TUS client has no `ontimeout` handler and
would leave the request unsettled. Add an application-owned watchdog:

- TUS: 120 seconds without raw upload progress or a response triggers
  `abort(false)` and explicit watchdog settlement, then HEAD/resume within the
  bounded retry budget. Count this as a retry; do not start an endless new budget.
  Track raw progress rather than only the display high-water so resent bytes
  still count as activity. HEAD completion still requires object-info validation.
- Create/link/start: 60-second deadlines, with timeout classified separately
  from user Cancel even when a transport is aborted internally. Preserve
  dispatch-known versus undispatched start state.
- Create timeout: ID remains unknown if no response; same-intent replay on Retry.
  Link timeout: sticky link ambiguity, reconcile, retain potentially linked media.
  Start timeout after dispatch: `saved_status_unknown`, never a new start key.
- Small single PUT: no app timeout and no in-flight cancel; guard remains until
  it settles. State this limitation in UI and verification.

Each deadline owns its timer/controller. Clean up on settlement, cancellation,
account invalidation and disposal. The caller's cancellation signal must not be
marked aborted merely because a deadline expired; existing AbortError handling
must not turn timeout into abandonment/deletion.

**Stage 1 review:** real local Storage results, commits 1–4 and their targeted
regressions. Include completion-gap retention, automatic HEAD behavior, canonical
disappearance, recovery title and timeout outcome evidence. Review before stage 2.

## Stage 2 — offline, file controls and prompt read cancellation

### First separate commit — resolve the two stage 1 recheck leftovers

**Implemented first in `633ec59`, after Hamza authorized stage 2.** Claude
assigned these two reproduced cases to the first stage 2 commit, before offline,
file controls or read cancellation. They remain together in that separate commit.

1. **A: known-ID absence must sweep before clearing.** In `capture/upload.ts`,
   factor the post-link gone-row sweep/clear behavior into a shared helper and
   invoke it when the known-ID pre-transfer read confirms absence too. Bind the
   sweep to the original account and canonical ID/path. A failed read still
   retains everything; confirmed absence permits cleanup despite linkingBegan.
   Preserve the removed-transcript message, sweep-failure notice and explicit
   next-Retry recreation rules. Do not create another row in the same attempt.
   Test the exact sequence: row deleted during transfer → bytes accepted → link
   PGRST116 → absence read fails → Retry confirms absence → original folder sweep
   and canonical clear. Repeat with sweep failure and verify original ownership.
2. **B: restoring original title remains an edit relative to create.** Across
   recovered Save and link preparation, treat the submitted title as edited when
   the dialog says it changed **or** when it differs from this submission's
   create title (`submission.metadata.title`, when present). Continue omitting
   title when it matches the canonical row. Test create with edited X → failed
   Save → restore original O → Retry links O. Also test an untouched original
   title preserving an external canonical rename; do not turn every Save into a
   title write or change canonical options/project.

Run the targeted capture/recovery/session regressions and typecheck/lint for this
commit, then continue only within the authorized stage 2 scope. Include A/B
results in the stage 2 review report. Those checks passed before the later
stage 2 application changes; the final full suite includes them again.

### 5. `feat(capture): retain offline submissions for explicit retry`

Files: `storageTransfer.ts`, `upload.ts`, `useCapture.ts`, recording phase/messages.

Drop the 30-second offline timer. Offline stops automatic network continuation,
settles the active attempt into retained offline/retry state, and keeps source,
canonical context and valid handle. The online event enables explicit Retry;
never auto-resume. Retry while offline explains the condition without requests.
No pending unbounded wait promise or offline polling loop. Bound actual network
requests/retries through stage 1 policy. Clean listeners on abandonment, account
change and disposal; generation-check callbacks.

This deliberately supersedes the parent plan's original offline-wait deadline:
retention persists while the page/submission remains, while active work settles.

### 6. `feat(capture): add phase-aware file controls and abandonment`

Files: `useCapture.ts`, `useCaptureForm.ts`, `CaptureModal.tsx`,
`CaptureFooter.tsx`, `UploadAudioPanel.tsx`, recording upload status components.

Use a synchronous ref/controller single-flight guard and an authoritative phase
ref updated before rendering; Cancel reads that ref. Lock fields once a
transcript may exist (including dispatched create with unknown result). Definite
create refusal leaves fields editable. File title/options/project stay frozen
across ambiguous create and canonical retry; the recovery-title link amendment
is the explicit exception. File cancellation/removal/replacement ends the old
submission immediately; fields become editable and the next submit uses a fresh
intent even for the same File, independently of old background cleanup. Keep
the old cleanup isolated by submission identity and destination.

During active work, only Cancel upload stops the operation; X, Escape and outside
click cannot dismiss it. Cancel is enabled for preparation/create/TUS, disabled
for single PUT/link/start/confirmed-save settlement. After failure, Escape and
outside click do nothing; X deliberately abandons, triggering stage 1 policy.
File removal/replacement also abandons. Explain noncancelable phases.

Explicit abandonment of a file's already-dispatched create detaches UI immediately
but lets that request settle under its existing 60-second deadline, so a late
page-owned unlinked row can be cleaned up. Recording Cancel, offline and normal
account-change/unmount still abort their create transport. Set createMayExist
only on actual dispatch, preserving earlier ambiguity across preflight failure.
Offline abandonment cleanup is one attempt; it is not retried on reconnect and
can leave an empty transcript. This limit remains outside this PR's fixes.

Keep unload protection while active or retained Retry/offline state exists, until
success or deliberate abandonment. Preserve existing app navigation/sign-out
protections. On account change invalidate callbacks/handles, cancel allowed work
and suppress late preferences, dialog close, notices and navigation. Do not bind
already-dispatched old-owner work to the new account.

### 7. `fix(recording): settle canceled preparation reads immediately`

Files: `sessionUpload.ts`, `sessionRecovery.ts`, `recordingFile.ts`, persistence
`types.ts`/`indexedDb.ts`, runtime/controller ownership and adapter fakes.

Pass optional read signals through `getSession`, both key reads and `readChunks`.
Race the action-facing read/connection wait with the signal and settle that caller
immediately on cancellation. `tx.abort()` is best effort; **do not await onabort**
to release caller busy state because the browser may stall that event too.

Do not reset/close the shared connection or affect unrelated transactions. Ignore
and safely observe late read results/rejections; no late File caching, upload,
download or navigation. Suppress reconnect retries for canceled reads. The next
Save can start without waiting for the canceled read; native database scheduling
can still delay new work and must not be misrepresented as guaranteed recovery.
Keep per-action generation/controller/claim checks so the old action's eventual
finally cannot clear the new action's busy flag or release its claim.

Apply to live preparation and `saveRecovered`, including cancelable bounded
backup-queue waiting. Pending writes continue. Canceled recovered Save retains
its claim for Retry; account-change handling releases only the original action's
claim. Shared-reader Download callers retain account/stale-action guards without
adding export controls implicitly.

Never extend this cancellation to accepted deletion. Keep five-chunk normal
batches, init removal before readiness even with malformed earlier keys,
parent-last deletion, first-commit versus completion, quiet-cleanup caps, retained
malformed Blob values and cached-page abort only on `pagehide.persisted === true`.

**Stage 2 review:** offline, controls and stalled-read tests/browser results plus
stage 1 regressions. Then holistic review of one PR.

### 8. `docs(recording): record PR3 validation and review dispositions`

Record source commits, actual exit codes, backend/browser versions, local versus
injected versus hosted evidence, screenshots and coverage limits. Address both
review stages and substantive Codex/Claude findings. Feature changelog once at
final integration, not per internal commit. At that same integration step, update
root `CLAUDE.md`'s upload and recording sections to match the final behavior.
Do not push or open the PR until Hamza explicitly authorizes it.

## State and outcome contract

| State/event | Behavior |
| --- | --- |
| Definite create refusal | Error, editable form, no canonical row assumed |
| Create dispatched/unknown | Locked source/settings, same intent, cancel allowed |
| Preparing/TUS | Cancel available; recording audio retained |
| Single PUT | No app timeout or in-flight cancel; wait guarded until settlement |
| Offline | Active attempt settles, retained context, online enables explicit Retry |
| Retry with known ID/read error | Read by ID only; retain context, no create |
| Known ID absent | Sweep the confirmed-gone canonical folder under its original account, clear state and stop; cleanup uncertainty is reported; only the next explicit Retry may create |
| HEAD complete, object not confirmed | No link/start/full progress/local cleanup |
| HEAD object confirmed at exact size | Transfer may complete and proceed to link |
| Missing URL 404/410 | Fresh transfer under bounded policy to own unlinked path |
| Row already linked | No bytes sent; reconcile expected source or report conflict |
| Link/start/confirmed-save cleanup | Cancel disabled; timeout reconciles or reports saved state |
| Start refused after known save | `saved_needs_retry`; explicit library Transcribe next |
| Start dispatched/response lost | `saved_status_unknown`; no fresh job key |
| Recording Cancel, live or recovered | Abort, bounded best-effort termination, clear URL; keep row, known ID, intent, audio and claim; Retry reads by ID |
| Recording Discard before any link | Background delete of page-owned row; remote cleanup does not block discard/new recording |
| File Cancel/X/remove/replace | End old submission immediately, editable fields; bounded termination then eligible row delete in background; next submit has new intent even for same File |
| Abandonment after link began/unknown ownership | Preserve row/media; no destructive cleanup |
| Successful known-ID Retry after project fallback | Deliver retained/derived `project_missing` warning without replaying create |
| Reload | No file/TUS resume; existing recording recovery with original intent |

## Safety invariants

- One active transfer per submission; canceled reads are detached action work,
  never permission for concurrent transfers to that destination. File abandonment
  permits a new submission with a new intent/destination while old cleanup is
  pending; old callbacks and cleanup cannot affect it.
- Original internal account UUID and per-request tokens throughout. Never retry
  AccountChangedError or perform old-owner work with the new owner's token.
- Stable intent/File/path/canonical row except explicit abandonment or confirmed
  disappearance rules. Same-intent replay only while ID is unknown.
- Own-row unlinked-path upsert only; never bytes to a linked row. Rebuilt Files
  invalidate resume URLs but may replace their own unlinked object.
- HEAD offset is not durable-object proof. Local cleanup requires confirmed
  handoff after applicable object-info verification, not TUS success alone.
- Sticky linkingBegan forbids destructive abandonment cleanup across all attempts.
  A successful by-ID read confirming absence separately permits the original
  folder sweep, including when the earlier post-link absence read failed. Read
  errors never authorize this exception. Same-page file dedup ownership differs
  from unknown/reloaded recovery provenance.
- Recording Cancel never deletes a canonical row or clears its known ID, audio or
  claim. Recording Discard alone can schedule eligible remote row deletion;
  that cleanup cannot delay discard or a new recording. File abandonment retires
  the old intent immediately; even the same File must receive a new intent on
  resubmission, preventing deduplication to a row being deleted.
- Preserve original options/project, recovery title amendment, project deletion
  refusal/fallback warning, duration/bytes, final tail, exports and notifications.
  Keep creation warnings in retry context or derive them on row read; skipping
  create on known-ID Retry must not lose `project_missing`.
- Read cancel does not abort writes, accepted deletion or erase saved audio. Old
  completion never clears another action/session/claim.

## Targeted and browser validation

Reuse suites in `frontend/__tests__/capture/{storageTransfer,useCapture}.test.ts`,
`captureModal/`, `recording/{uploadIdempotency,retryAfterAmbiguousLink,session,recoveryModal}.test.*`,
`recording/persistence/`, `createTranscript.test.ts` and
`auth/uploadAccountSwitch.test.tsx`. Existing no-intent/old rollback expectations
must be deliberately replaced; preserve existing account and ambiguity coverage.

Add regressions for:

- Automatic/user HEAD success with missing object after final PATCH failure;
  info exact size, delayed visibility, refusal, mismatch, bounded missing restart,
  zero link/start/local deletion until confirmation.
- HEAD fallback disabled after URL creation and on resumed instances; status
  preservation 403/404/410/500; AccountChangedError never retried. PATCH refusal
  proves the local authorization boundary.
- Accepted offset including lost final response; exact File identity, no persisted
  fingerprints, invalid offsets and source reconstruction.
- Same-tick submit/Retry, canceled transfers/termination, generation guards;
  own-row unlinked overwrite versus zero bytes to linked rows.
- Page-local dedup abandonment, X/remove/replace/discard; reload rows retained;
  sticky link ambiguity across Retry; cleanup failure and original-account guards.
- Recording Cancel followed by immediate Retry, live and recovered: same known
  canonical row/intent/claim, no delete request, and Retry reads by ID.
- File Cancel followed by immediate resubmit of the same File while old delete
  is held pending: fields editable, fresh intent/canonical destination, and old
  completion cannot affect the new submission. Recording Discard's eligible
  remote delete does not block discard/new recording.
- Initial project fallback followed by failed transfer and successful known-ID
  Retry: original warning reaches the user without a second create call.
- Edited recovered title in link write on same-page retry and after reload;
  no changes to canonical options/project or already-linked source.
- Known-ID read error versus absence; no create in same attempt, file new intent,
  recording original intent/audio and explicit next-Retry behavior.
- 120-second TUS watchdog on raw progress/response, bounded retries, complete HEAD
  gate; 60-second create/link/start classification distinct from user Cancel;
  no small-PUT app timeout.
- Offline retention without timer, no auto-resume, online enables Retry and
  unload guard persists; definite create refusal remains editable.
- Read cancel with stalled connection/work/onabort, immediate caller settlement,
  second Save before old settlement and late-finally isolation; writes/deletion
  continue. Retain cache and non-cached pagehide regressions.
- Completeness/backing-loss, exact two-pass byte checks, missing-prefix refusal,
  project and account changes at boundaries, cleanup-only markers and claims.

Run targeted tests, changed-file lint and typecheck per logical commit. Use an
isolated production build and disposable Chrome profiles/fixtures with synthetic
backend/auth responses for file/live/recovered paths, unload, cancel, account
change, two tabs, reload and PR 1/2 regressions. Keep small PUT and TUS checks.
Capture changed Retry/offline/cancel UI and keyboard/dismissal behavior. Full
Jest/lint/typecheck/build remain required at integration.

**Browser permission boundary:** never start any WebKit run, including headless
Playwright WebKit or a background WKWebView host, without first asking Hamza and
explaining the reasons. Prefer real Safari when suitable; never quit it. Do not
execute shared Claude-note scripts. Chrome work may proceed within authorized
implementation scope; missing Safari/WebKit evidence must be reported honestly,
not replaced by unapproved runs or silently claimed coverage.

## Evidence provenance and limits

Latest historical PR 2 evidence at `a00e4a5`: 234 suites/3,240 tests/seven
snapshots; typecheck; lint zero errors/60 existing warnings; isolated successful
build retry; 17 production Chrome scenarios; targeted Chrome/WebKit adapter
checks. Backend/auth responses were simulated. Earlier stage/bfcache evidence
retains its own source and must not be restamped as final-source full-app results.
Genuine WebKit read stalls were reproduced before the cache fix.

Claude's server/HEAD reproduction and local backend/version observations are
reviewer-reported here; no new server or browser runs were performed for these
amendments. Independent client-code inspection supports the HEAD success,
fallback and timeout mechanics. Later validation must record actual provenance.

Local file-backend checks and injected expiry do not establish hosted S3,
provider jobs or physical Safari/iPhone behavior. A later separately authorized
hosted >6 MiB interrupted upload covers the real-world transfer gap. Real iPhone
support/verification and multi-hour native capture remain separate work; iPhone
is not a PR 3 merge gate.

## Review disposition and superseded choices

Claude's original verdict: **ready with amendments**. Codex accepted all 13
findings below; supplied reproduction results remain attributed to Claude.
Claude's subsequent recheck: **approved with one change**, separating recording
Cancel from Discard/file abandonment, plus retaining project warnings on known-ID
Retry. Both corrections are incorporated; no further full plan review is needed.
Hamza has accepted all five product decisions, including no offline timer.

| Finding | Disposition/location |
| --- | --- |
| 1. Complete HEAD is not Storage proof | Stage 1.2 object-info exact-size gate and bounded missing restart |
| 2. Required intent and abandonment | Stage 1.1; required intent, recording Cancel retains row; eligible Discard/file abandonment cleanup only before linking |
| 3. Recovery title swallowed on dedup | Stage 1.1; edited title in unlinked source-link update, including reload |
| 4. Canonical disappearance | Stage 1.1; known-ID account-bound read, clear/stop, explicit next Retry; no server extension |
| 5. Automatic HEAD fallback/auth | Stage 1.2; null endpoint after URL, resume without endpoint, 404/410 only, no account-change retry |
| 6. Overwrite boundary | Stage 1.1/2; own unlinked row only, rebuilt File may replace own unlinked object |
| 7. Timeouts | Stage 1.4; app watchdog/60-second API deadlines, distinct timeout, no PUT timeout |
| 8. Read cancel | Stage 2.7; immediate signal settlement, best-effort abort, late-result isolation, no shared reset |
| 9. Offline | Stage 2.5; no offline timer, explicit Retry on online |
| 10. File UI | Stage 2.6; lock when row may exist, definite refusal editable, active Cancel, failed X abandonment |
| 11. Local backend limits | Stage 1.0 and evidence limits; injected expiry, later hosted interrupted upload |
| 12. WebKit permission | Explicit permission before every WebKit run; prefer Safari, never quit it |
| 13. Delivery | Two review stages/one PR; real local checks first; no optional constants split |
| Recheck 1. Recording Cancel versus Discard/file abandonment | Stage 1.1, controls, state table, invariants and regressions; Cancel keeps recording row/ID/audio/claim, files retire intent immediately |
| Recheck 2. Known-ID project warning | Stage 1.1 context, state table, invariants and regression; retain/derive `project_missing` through successful Retry |

Supersedes original offline deadline/30-second wait, broad metadata freeze before
any possible row, blanket no-delete for deduped rows, waiting on read-abort
settlement, potential canonical server extension and unchanged-conflicting-object
test. The recheck also supersedes treating recording Cancel as destructive
abandonment or waiting for file cleanup before permitting a fresh submission.
The parent plan's PR 3 section is updated to match. Three seconds for bounded
object visibility/termination and its retry cadence are concrete proposed
implementation values; verify their behavior without treating them as service
latency guarantees.

## Excluded scope and next action

Do not redo PR 1/2 fixes. Chunk-only scans, server abandoned-upload GC, rate
limiting, library download after duration refusal, cross-reload resume, dependency
advisories, bitrate work, unrelated navigation changes and dedicated iPhone support
remain separate. Same-page explicit abandonment via the existing delete route is
in scope; it does not introduce a server-wide orphan sweeper.

Stages 1 and 2 are implemented and approved, including the separate A/B commit.
[PR #165](https://github.com/00xzero/TranscriptionAppV1/pull/165) targets the
integration branch. The accepted CodeRabbit runtime fixes and test/doc cleanup
are verified, including Claude's two final corrections in `d1bfc0b`. Hamza has
authorized pushing without force and posting the prepared review replies; both
are complete. No agent thread resolution, new review request or merge. Deferred edge
cases and evidence limits are recorded in the PR review report. At final
integration update root `CLAUDE.md`'s upload/recording sections and add the single
feature changelog entry. Neither integration edit is part of this follow-up.
