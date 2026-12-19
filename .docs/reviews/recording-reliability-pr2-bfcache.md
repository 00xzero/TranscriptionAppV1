# PR 2 holistic follow-up — cached-page IndexedDB lock

The holistic review at `1b88b38` approved the rest of PR 2 and required one fix
before opening it. Implementation is `ee009c1` on
`codex/recording-reliability-pr2`; review range is `1b88b38..HEAD`. Claude approved
the cache fix at `9318346`. Hamza authorized one final test, documentation updates,
full checks, push and a PR into `codex/recording-reliability-and-simplification`.
No further review is needed if only that test and documentation change. Merging
remains Hamza's decision.

The later [CodeRabbit follow-up](recording-reliability-pr2-coderabbit.md) records
two small adapter fixes after `f682809` and their current-source checks. Results
below retain the cache-fix and test-only follow-up provenance; they are not
restamped as the CodeRabbit follow-up's browser results.

## Fix and invariants

WebKit can freeze a page in its back/forward cache while a transaction remains
open, blocking the origin's database from the next page and other tabs. The
adapter now tracks transactions created by its shared `transaction()` helper,
including readonly queries. A pagehide handler aborts those transactions only
when `event.persisted` is true. Settlement removes them from tracking. It does
not stop the loop, use `commit()` as a substitute, or close the database from the
pagehide handler.

The existing `withDb` policy handles the resulting `AbortError`: one reopen/retry
when page execution resumes. Retry limits and caller-signal cancellation remain
unchanged. An aborted batch rolls back atomically; committed prefix removal
stands. Batch size remains five, the parent remains last, and accepted deletion
still outlives the caller's cleanup deadline. Non-persisted pagehide does nothing,
leaving the last recording write free to commit as before. This is not a promise
that every browser/OS shutdown durably completes pending work.

The reviewed trial diff and findings were read. **No scripts from the shared
notes folder were run.** The implementation follows the trial's shared tracking
and persisted-only abort approach; other recording, upload, auth and project
behavior is unchanged.

## Targeted regression coverage

The adapter suite now passes 42 tests, including ten new lifecycle cases using
fake IndexedDB and programmatic pagehide events:

| Case | Verified |
| --- | --- |
| Cached pagehide during a queued delete batch | Abort event observed; same first key retried; committed keys remain ascending; parent removed last |
| Non-cached pagehide during deletion | No transaction abort or duplicate batch; parent still last |
| Cached pagehide during a live write queue | Chunk retries under its original parent/key; both init and tail bytes survive; advisory metadata advances; queue stays armed and downgrade callback is never called |
| Non-cached pagehide during live writes | Neither write is aborted; both chunks and counters persist without a retry |
| Cached `readChunks`, `listChunkSeqs`, `chunkStats` | Each aborts/retries once and returns its intact result |
| Two adapter instances with concurrent reads | Both open transactions abort and both reads retry successfully |
| One transaction finishes before its completion event | An `InvalidStateError` from its `abort()` does not stop another active transaction from being aborted and retried |
| Transactions already settled | They are no longer aborted by pagehide |

The Node test environment installs a page event target before importing the real
adapter in module isolation, so its actual module-level listener runs. These
unit cases prove lifecycle policy and queue behavior; they do not simulate native
cache suspension or establish physical-device behavior.

Five deliberate breaks were made only in an isolated source copy: restoring the
old adapter (six failures), aborting normal unload too (two), not tracking reads
(four), retaining settled transactions (one), and aborting only one open
transaction (one). All 14 targeted failures were assertion failures, not
compilation/load errors. Sources were restored. The final supplied test also fails
when the pagehide handler's `tx.abort()` try/catch is removed in an isolated copy:
the finished transaction throws and the second transaction is never aborted.
The approved guard and application source are unchanged. See
[mutations.json](recording-reliability-pr2-bfcache/mutations.json).

## Genuine cached-page verification without visible windows

Playwright's headless WebKit probe did not cache even a bare page:
`pagehide.persisted` and the Back `pageshow.persisted` were false. That run is
retained as an [ineligible probe](recording-reliability-pr2-bfcache/playwright-cache-probe.json),
not evidence for this fix.

An independent background-only system WKWebView host was then used on macOS
27.0.1 (build 26A434). It uses `NSApplication` activation policy `prohibited`,
does not create/order an application window, and checks no visible or key window
at startup and completion. WebKit itself allocates an internal hidden window;
the recorded final total is one, with visible count zero and no key window.
It does not launch Safari or the shared notes scripts. Disposable UUID-scoped
website stores are removed after the host exits; no normal browser profile or
user recording is involved.

Every counted case requires a real cached departure with an active transaction
and a Back restore where **`pageshow.persisted === true` on the same window
identity**. These events are native navigation events, not dispatched test events.

| Scenario | Before (`1b88b38` app code) | After (`ee009c1`) |
| --- | --- | --- |
| Full production app: discard 7,200 × 16 KiB chunks, fully load another app URL in the same tab | Database query received no answer within 2,501 ms; old page genuinely cached with an active chunk-write transaction; Back restored cache; zero aborts | Database query answered in 78 ms with 7,180 chunks still pending; real cached Back restore; one abort observed on the old page; deletion completed |
| Production-bundled adapter: continuously read 100 stored chunks, load another page, write from that page | Write received no answer within 2,502 ms; active cached reader; Back restored cache | Write completed in 37 ms; cached reader aborted; after Back, reads resumed without error and all 101 keys (including the new write) were present |

These are one validated baseline/candidate sample per scenario, not rate or
latency guarantees. The reviewer's 19/20 adapter reproduction, 10/10 read lock and
larger trial counts remain reviewer-reported, separate from these observations.

The full-app baseline used the earlier production build whose application code
matches `1b88b38` (the original app source was `5e17162`). The candidate was built
from `ee009c1`. Both run the real Next application, real adapter, Blob storage,
IndexedDB and navigation, with synthetic local WorkOS/Supabase responses. The
7,200-chunk data models chunk count and payload size; it is not a multi-hour live
capture or playable audio-quality fixture. No transcription upload is involved.

The next app page can start its existing cleanup of the now-missing prefix. In
the candidate, that page committed five chunk removals before Back; the restored
original page committed the other 7,195. Both pages had active writes when
cached. The recorded combined count is 7,200, the original page's committed keys
remain ascending, and its final removal is the parent. Final database reads show
zero chunks and no parent. The unit test independently verifies exact parent-last
ordering for a single delete interrupted mid-batch.

Raw results:

- [Full-app baseline](recording-reliability-pr2-bfcache/native-app-baseline.json)
  and [candidate](recording-reliability-pr2-bfcache/native-app-candidate.json).
- [Continuous-read baseline/candidate](recording-reliability-pr2-bfcache/native-read-navigation.json).

The temporary original harnesses are under `/tmp/pr2-bfcache`: the background
host source `BackgroundHost.swift`, `native-driver.mjs`, `read-navigation.mjs`,
unit mutation driver and logs. The production app harness is
`/tmp/pr2-stage1/app/frontend/browser-bfcache-native.mjs`. They were written for
this check and do not import or execute the shared notes scripts. The host's
first data-store removal can report “in use” while its view is closing; a fresh
background cleanup process removes only that recorded UUID after host exit.
The stored `cleanupCode: 0` reflects the successful final removal. The stores
from preliminary harness setup trials were also removed by their recorded IDs.

## Final checks and verification limits

| Check | Result (application source `ee009c1`; final test-only follow-up after `9318346`) |
| --- | --- |
| Recording/capture/account regressions | 51 suites, 655 tests passed as a subset of the final full run |
| Full Jest | 233 suites, 3,234 tests, seven snapshots passed in 79.2 s; actual exit 0 |
| Full ESLint | Zero errors, 60 existing warnings; exit 0 |
| Isolated route generation/typecheck | Final source passed; exit 0 |
| Isolated production build | Retained `ee009c1` evidence: first attempt exited 1 at the existing security reminder; unchanged retry exited 0 |
| Native app cache/navigation and read-loop checks | Retained `ee009c1` evidence: passed with genuine cached restores and no visible/focused windows |

The final full run first hit sandbox `listen EPERM` in the AuthKit contract
stand-in server (232 suites passed, one could not load). The unchanged complete
rerun with local loopback access passed. Typecheck ran in an isolated copy with
all 692 TypeScript source files matching the checkout; the live development
build was not touched. The new test passes with the approved adapter and fails
when only its pagehide abort guard is removed in an isolated copy. Details and
counts are in [final-review-verification.json](recording-reliability-pr2-bfcache/final-review-verification.json).
No browser or production-build rerun is claimed for this test-only follow-up.

The build's full passing retry is retained byte for byte as
[build-passing-retry.log](recording-reliability-pr2-bfcache/build-passing-retry.log),
with actual exit codes and checksum in
[build-proof.json](recording-reliability-pr2-bfcache/build-proof.json). No package
upgrade or build-warning suppression was applied. Jest retains the previously recorded
listener-limit/delayed-exit warnings. The complete summary is in
[verification.json](recording-reliability-pr2-bfcache/verification.json).

The plan's stale “stage 2 has not started” status is corrected. Prior stage 1,
stage 2 and test-only evidence remains historical, with this report identifying
the new source. Claude's holistic findings report the broader production
WKWebView app suites passed; that is reviewer evidence, not a rerun claimed here.
Hamza has removed the real iPhone check as a merge requirement for PR 2 and PR 3.
iPhone support, including interruption, background return and recording during
deletion, is deferred to separate dedicated work. iPhone has not been verified.
Hosted policies/providers and physical Safari/iPhone behavior are not verified
by local stubs or these background WKWebView runs.

Hamza has authorized the push and PR after final checks. The final follow-up
changes only the supplied regression test and documentation; no application code
changes were needed. Do not merge without Hamza's decision.
