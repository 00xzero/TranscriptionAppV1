# Recording reliability PR 2 — stage 1 review

Stage 1 is implemented on `codex/recording-reliability-pr2`, based on a fresh
fetch of integration at `41a281e2cdaa8e2b6952d22285451dd849b0ea15`.
Current application source is `ada9bb5a94d1708796c9b1423801d22267fb5fe5`, including
the follow-up to Claude's review at `21fc65d`. The original implementation was
through `026948e`. No stage 2 work, PR, push, dependency upgrade, migration or
development-service mutation. The approved plan was committed first.
Stop here for the stage 1 implementation review before teardown/mute/meter work.

## Follow-up to Claude's stage 1 review

The blocking reconnect issue is fixed. `putChunk` now opens one readwrite
transaction spanning `sessions` and `chunks`, reads its parent there, and rejects
with a non-retryable error if the row is missing. Reopening an empty database can
no longer silently create parentless chunks while reporting durability. The
write queue downgrades once and stops further persistence; recording remains in
memory. Batch size remains five in both engines, with its interleaving and
ascending-prefix rationale restored in the source comment.

Final-source checks:

- 594 tests across 49 recording/capture/account suites passed; typecheck passed.
- Current review diff ESLint has zero errors/warnings. The cumulative stage 1
  diff retains the previously recorded RecoveryModal effect warning.
- Final isolated production typecheck/build passed. Next stopped once for the
  existing dependency-security recommendation; retrying the same build completed
  with the unchanged reminder. No dependency upgrade or warning suppression was
  added to the source.
- The **complete Chrome production-app regression** and export/discard UI suite
  both passed on `ada9bb5`, replacing the earlier `35d4426` app run. Current raw
  reports stamp that exact source commit; initial reports are preserved as
  `production-regressions-initial.json` and `production-ui-initial.json`.
- Nine deliberate breaks were applied only to an isolated source copy. Each was
  caught by a test: `.completion` instead of `.ready` in recovery, expiry and
  confirmed handoff; removing the second key validation, Blob-value guard or
  actual byte floor; ignoring `exportOnly` with a valid intent; omitting the late
  upgrade abort; and dropping unknown-time liveness protection. The readiness
  tests advance fake time by **zero ms** and assert foreground settlement, so the
  three-second cap cannot hide waiting on full completion. Mutated sources were
  restored in that copy; the working checkout was never mutated for these checks.

Real Chrome/WebKit database-removal checks used an actual synthetic recorder:

| Scenario | Result |
| --- | --- |
| Delete database from another tab, WebKit | One downgrade; no parent/chunks recreated; memory capture continued |
| Delete database from another tab, Chrome | Same |
| Chrome Clear site data (`Storage.clearDataForOrigin`, all storage) | Same |

For all three, `durable=false`, no parentless chunks were stored, and the finalized
File retained the original 24-byte prefix plus subsequent audio. Finalization was
held within the original stopped account boundary, with **zero API/provider
requests**. This directly covers the failure observed in review, beyond a mocked
connection-close test. See `browser-review-database-removal.json`.

The one-minute concurrent-backup sample was rerun with the **two-store** chunk
transaction and 18,000 old chunks (16 KiB each). Each engine recorded 60 samples:

| Engine | First delete commit ms | New recorder start ms | Max metadata staleness ms | Max received/durable byte gap | Full old deletion s |
| --- | ---: | ---: | ---: | ---: | ---: |
| webkit | 313.0 | 16.0 | 1,139 | 25,767 | 291.57 |
| chrome | 3.7 | 1.6 | 1,020 | 0 | 8.62 |

Staleness includes the one-second timeslice and sampling alignment. The sample
showed continued backup progress without an accumulating multi-second lag; it is
not a bound on all recording durations/devices. WebKit's old deletion remained
active after the minute; Chrome's completed during it. Full completion was timed
when it occurred, independently of the observation window. These are module
bundles with real browser APIs, separate from the full Chrome app regression.
See `browser-review-write-lag.json`.

Review item dispositions: item 1 fixed and verified; item 2's missing regressions
added and all nine deliberate breaks detected; item 3's batch-size/order comment
restored, with optional friendly discard-copy changes deferred (error propagation
is unchanged); item 4's final-source Chrome rerun completed and report corrected.
**Full application testing in WebKit and a real iPhone check remain required
before merging PR 2.** Desktop WebKit module checks do not satisfy the full-app
or physical-device requirements. Stage 2 still waits for Hamza's direction.

## Delivered behavior

- Tolerant persistence reads retain invalid options, unknown formats and unknown
  cleanup markers without silently enabling upload. Supported historical defaults
  remain. Invalid options and unknown codecs are download/discard-only; missing
  intent stays export-only. Unknown formats download original bytes as
  `recording.bin`. No canonical lookup, replacement form or new intent was added.
- Identifiable ownerless/foreign/incompatible rows still expire after seven days.
  Unknown/invalid/future ages are retained. GC rereads identity/age/ownership under
  the claim; degraded-lock read failures remain conservatively held.
- The two-pass probe and exact count remain. Both passes check seq zero and
  contiguity; normal saved-size rows avoid Blob-stat cursors. Missing/invalid/
  below-floor counters use actual stats. Save/Download validate actual chunks and
  bytes, including prefix loss after opening the dialog. Save rereads markers and
  option compatibility before submission.
- Blob storage remains. Ascending batches of five remove the parent last.
  Deletion exposes first-commit readiness separately from full completion;
  `deleteSession` and queue settlement retain their full-completion meanings.
- Recovery discard holds the dialog/claim until the first commit; first-batch
  rejection reaches the existing ConfirmDialog error/retry UI. Live discard stays
  synchronous, stops the microphone and clears its live memory immediately; its
  locks wait for readiness, and Start uses the existing bounded gate. A first live
  deletion failure releases ownership and allows intact recovery on the next
  probe/Start. The degraded lock's existing freshness window can defer that probe.
- Quiet confirmed-save/probe/expiry cleanup continues at first commit or
  `LOCAL_CLEANUP_TIMEOUT_MS`, whichever comes first. Accepted deletion outlives
  deadlines/account changes; later failure leaves a nonrecoverable missing prefix
  for cleanup retry. Old completion cannot reset a new session or clear its locks.
- Closed/version-changing IndexedDB connections invalidate safely. Aborted safe
  transactions can reopen/retry once; caller cancellation uses `signal.aborted`.
  Quota and incompatible versions do not receive blind retries or database resets.
  Queue FIFO, original keys, sticky downgrade and complete recording/upload memory
  fallback remain. Browser progress signals use native Promise constructors,
  including when `Promise.withResolvers` is unavailable.

## Checks

Node 24.12.0; Chrome 159.0.8154.108; Playwright WebKit 27.2.

| Check | Result |
| --- | --- |
| Initial focused baseline | 79 tests / five suites passed |
| Final recording/capture/account selection | 594 tests / 49 suites passed |
| `npm run typecheck` | Passed in isolated final source copy, including Next route type generation |
| Changed-file ESLint | Zero errors; one existing `RecoveryModal` set-state-in-effect warning |
| `npm run build` | Final isolated Turbopack production build passed with dummy configuration |
| Production Chrome app regression harness | All scenarios passed on final application source `ada9bb5` |
| Production Chrome export-only/error UI harness | All three scenarios passed |
| Real-browser boundary harness | Chrome and WebKit passed |
| `git diff --check` | Passed |

The Jest selection was:

```sh
npm run test:ci -- --silent __tests__/recording __tests__/capture \
  __tests__/auth/uploadAccountSwitch.test.tsx __tests__/captureModal \
  __tests__/captureModal.ui.test.tsx
```

The selection still emitted listener-limit and delayed-exit warnings seen in the
pre-existing baseline. Build still emitted the existing Next.js dependency
security reminder. No dependency change is part of this stage. Full repository
Jest/lint remain final-integration checks.

The isolated build used an archived source copy with the current changes, copied
installed dependencies and disposable configuration. It did not write `.next`
output into the running application's checkout. The first symlinked-dependency
build hit Turbopack's filesystem boundary; copying dependencies resolved it. Test
harness adjustments for transaction-listener timing and DOM selector return values
were made in the temporary harness, not product code.

## Initial stage 1 recovery and deletion measurements

These initial measurements predate the missing-parent fix. The follow-up above
supersedes the concurrent-backup sample for the two-store write path.

Real IndexedDB/Blob values, transactions and browser APIs in disposable persistent
profiles. Browser module harnesses used production-mode bundled owning code;
these are distinct from the full Next production-app checks below. These are
single comparable samples, not latency guarantees or multi-hour live captures.
Main fixtures use 16 KiB chunks and model chunk counts.

| Engine | Chunks | Baseline recovery ms | After recovery ms | First commit ms | Baseline full delete s | After full delete s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| webkit | 3,600 | 890.0 | 14.0 | 52.0 | 8.89 | 9.11 |
| webkit | 7,200 | 2,804.0 | 19.0 | 112.0 | 37.21 | 38.77 |
| webkit | 18,000 | 15,343.0 | 45.0 | 317.0 | 272.12 | 271.11 |
| chrome | 3,600 | 145.2 | 11.7 | 3.7 | 0.46 | 1.51 |
| chrome | 7,200 | 303.2 | 20.5 | 4.6 | 1.06 | 3.30 |
| chrome | 18,000 | 799.2 | 47.4 | 3.8 | 10.24 | 9.57 |

Both normal probe passes now perform zero `chunkStats` scans versus two in the
baseline. The five-hour-count WebKit fixture reproduced the reported slow path
at 15.34 s in this environment (Claude's earlier 19.6 s remains separate evidence).
Full deletion remains slow in WebKit; foreground release no longer waits for it.

Chrome's smaller fixtures deleted more slowly with five-item batches (1.51 vs
0.46 s and 3.30 vs 1.06 s), while foreground readiness remained under five ms.
The separately timed 18,000-chunk Chrome run completed in 9.57 s versus 10.24 s
baseline. Keep this background-throughput tradeoff visible at review; do not
interpret one set of samples as a universal speedup or introduce browser-specific
batch tuning without evidence.

The initial Chrome 18,000-chunk raw result's `deletionMs` includes the one-minute
observation window. Use `browser-chrome-timed.json`, which timestamps completion
when it occurs, for that table entry. Other long concurrency observations remain
in the original raw result; the timed rerun uses the final source helper.

During a one-minute synthetic real-recorder sample while deleting 18,000 chunks:

- WebKit started the new recorder in 8 ms; old deletion was still running after
  the minute. Maximum sampled persisted metadata staleness was 1,194 ms and the
  maximum received-versus-persisted byte-counter difference was 25,932 bytes.
- Chrome's timed rerun started in 3.9 ms, with maximum sampled staleness 987 ms
  and no sampled byte-counter difference. Old deletion completed during the
  observation window.

Staleness includes the recorder's one-second timeslice and sampling alignment;
it is not a direct transaction-latency measurement. The sample establishes
continued durable progress without the reported accumulating eight-second lag,
not an unbounded durability guarantee. No memory-reduction alternative was added.

The dedicated live-discard fixture used an actual recorder plus 7,200 seeded
chunks. WebKit returned from discard in 1 ms with its synthetic capture track ended,
started the next recorder in 111 ms while deletion continued, and received new
audio; full old deletion took 40.92 s. Chrome returned in 1.3 ms and started in
5.5 ms while deleting, with old deletion completing in 3.00 s. These are owning
module/real-API checks, not simulated transaction promises.

Three waiting recordings of 3,600, 7,200 and 18,000 chunks (2 KiB each) returned
the newest with `remainingCount=2`, no Blob-stat scans, in 57 ms in WebKit and
57.1 ms in Chrome. These separate key-count fixtures confirm exact counting;
the smaller payloads do not establish Blob-body assembly performance.

## Correctness and production app evidence

The final boundary harness passed in both engines with
`Promise.withResolvers` disabled. It used actual Web Locks to exclude a second
tab, released ownership by reload, and recovered from the other tab. It cleaned
an invalid missing-prefix row and an expired ownerless incompatible row, then
verified Save and Download refuse a prefix removed after hydration with zero API
requests. Explicit cached-connection close/reopen, actual transaction abort/retry,
contiguous keys, and versionchange to an incompatible database also passed without
resetting stored data. Unit tests cover blocked/late opens, caller cancellation,
quota, bounded retries and first/later batch failures.

The full production Chrome application ran against synthetic local WorkOS and
Supabase services with intercepted create/start responses. Browser recording,
IndexedDB, Web Locks, navigation, downloads and UI were real. Scenarios passed:

- Live retry retains its object/intent; downloads work; cancel gates remain.
- Two tabs keep separate claims, matching presence and chained outcome notices.
- Preparation/create/TUS cancellation preserves audio and prevents later dispatch.
- Account changes hide old recovery, retain audio and prevent new link/start work.
- Frozen-recorder failure releases its original presence/claim without uploading.
- Stalled queue/marker cleanup keeps the three-second cap; parent-delete stalls
  release foreground work at the already-committed prefix instead.
- Delayed recovery chains preserve prior outcomes and respect account changes.
- Marked/expired cleanup proceeds to the next dialog without waiting three seconds
  when first-commit readiness is available (159–160 ms in this short fixture).
- Stalled start probes remain bounded; off-route outcome notices and automatic
  duration stopping remain intact.

A final production UI run verified neutral unknown-format download with no API
requests, invalid-options download/discard-only UI, and first-batch failure
remaining open with error followed by successful retry. Screenshots:

- [Unknown format](recording-reliability-pr2-stage1/unknown-format.png)
- [Invalid options](recording-reliability-pr2-stage1/invalid-options.png)
- [First-batch failure](recording-reliability-pr2-stage1/discard-error.png)

## Artifacts, reproduction and limits

Raw reports are in [recording-reliability-pr2-stage1/](recording-reliability-pr2-stage1/).
Temporary harness sources/builds/logs remain under `/tmp/pr2-stage1`; they use the
existing temporary Playwright/esbuild installation under
`/tmp/pr163-webkit-check`, not new repository dependencies. They bind only local
ports 39420–39423 (module fixtures) and 39263–39264 (production app/stubs).
Disposable browser profiles and synthetic media were removed by harness cleanup.
Existing local accounts, browser profiles, recordings, databases, volumes and
services were not used or modified.

To reproduce, archive the integration baseline and candidate frontend separately,
use identical dependencies/fixture construction and disposable persistent profiles,
then run `baseline.mjs`, `after.mjs`, `after-chrome-timed.mjs`, `boundaries.mjs` and
`live-and-counts.mjs`. Build the candidate in isolation with dummy service settings
and run the production `browser-stage1.mjs` / `browser-stage1-ui.mjs` harnesses.
The latter are copies of the PR 1 regression harness adapted for earlier completion
listener registration and the approved first-commit cleanup boundary. Never point
these fault-injection harnesses at a normal browser profile or real backend.

The full Next application in WebKit, real iPhone/native Safari interruption/device
behavior and hosted RLS/Storage/provider policies were not verified here. Full-app
WebKit and real iPhone checks remain requirements before PR 2 merges. Unit tests and desktop WebKit are not
substitutes. Multi-hour live capture, broad native Blob/process-memory profiling
and real provider audio quality remain unverified. No controller/mute/meter or
subscription simplification from stage 2 has started. Keep stage 2 behind the
implementation-review checkpoint; no PR has been opened.
