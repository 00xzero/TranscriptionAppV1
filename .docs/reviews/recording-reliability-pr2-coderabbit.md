# PR 2 — CodeRabbit follow-up

Implementation is `a00e4a5` on `codex/recording-reliability-pr2`, based on
`f682809`. Hamza authorized the two adapter fixes, regression checks and push
to [PR #164](https://github.com/00xzero/TranscriptionAppV1/pull/164), targeting
`codex/recording-reliability-and-simplification`. Stop after publication for
Claude's quick check; merging remains Hamza's decision.

## Selected findings and implementation

Both selected CodeRabbit findings were labelled Minor. The malformed-chunk
case takes priority because the startup recovery probe is also awaited by
`attachAndStart`; an unsettled probe remains cached and prevents subsequent
recording starts on the page.

- `IndexedDBSessionPersistence.chunkStats` now rejects a non-Blob cursor value
  before counting or adding bytes. Recovery treats that as a read failure and
  retains the row and chunks, then proceeds to other candidates. It must not
  skip the value or report an invalid/empty stream: that would authorize
  deletion. Previously `null` hung the callback's work promise; strings and
  ArrayBuffers produced an invalid byte total and could be deleted. This guard
  applies to the fallback scan when the saved counter cannot establish the
  recovery floor. The normal keys/saved-bytes path and action-time validation
  remain unchanged.
- `deleteInBatches` compares the batch's first key with `[sessionId, 0]` using
  IndexedDB ordering. If malformed keys sort before it, that transaction also
  deletes the init key before publishing readiness. Five listed keys remain
  the normal batch size; only this damaged-key case adds the init-key deletion.
  Normal streams get no extra delete requests. Parent-last removal, rollback,
  single retry, accepted background deletion and caller deadlines are unchanged.
  `confirmedHandoff.ts` needs no change: readiness now establishes the safety
  condition for handoff, explicit discard and expiry alike.
- The timer nits are handled by `afterEach(() => jest.useRealTimers())` in
  `recovery.test.ts`, `persistence/gc.test.ts` and `confirmedHandoff.test.ts`.

Project fallback and cancellation behavior are unchanged. No new paid review,
GitHub reply, thread resolution, dependency update, migration or development
service change is part of this follow-up. Shared-note trial files were read for
reference; no shared-note scripts were run.

## Regression evidence

The new `persistence/recoveryIntegrity.test.ts` uses the real adapter with
fake-indexeddb, raw malformed rows and the existing recording/lock fakes.
All six cases failed on the original source and pass with the fixes:

| Case | Required result |
| --- | --- |
| Null chunk with low saved bytes | Probe settles, retains row/chunks, offers the next valid recording |
| String chunk with low saved bytes | Same retention and next-candidate behavior; no invalid-byte cleanup |
| ArrayBuffer chunk with low saved bytes | Same retention and next-candidate behavior |
| Start with a saved null chunk | `attachAndStart` succeeds; the malformed backup remains saved |
| Five negative keys plus chunk 0; second delete batch fails | Readiness committed removal of chunk 0; parent remains until a subsequent cleanup; no recording is offered |
| Same delete after confirmed handoff and failed marker write | In-page marker may clear safely at readiness; no recording is offered |

The pre-fix failures distinguish both hangs from destructive cleanup: null
probe/Start did not settle, string/ArrayBuffer lost their row, and both delete
cases retained chunk 0. Existing adapter tests continue covering normal batch
order, parent-last removal, cached/normal pagehide, reads, live writes and retry.

## Final verification at `a00e4a5`

| Check | Result |
| --- | --- |
| Focused adapter/recovery/GC/handoff suites | 5 suites, 123 tests passed; exit 0 |
| Full Jest | 234 suites, 3,240 tests, seven snapshots passed in 80.2 s; exit 0 |
| Typecheck | Isolated route generation and TypeScript passed; 693 source files matched before build; exit 0 |
| Full lint | Zero errors and 60 existing warnings; exit 0 |
| Isolated production build | Passing retry exit 0; retained log and checksum |
| Production Chrome app | 17 scenarios passed on this source; exit 0 |
| Real adapter checks | Headless Chrome 159.0.8154.108 and WebKit 27.2 passed; exit 0 |

The Chrome app run uses the actual production Next build, IndexedDB, Web Locks,
MediaRecorder and UI with disposable profiles and synthetic local service
responses. Its new case seeds a null chunk, clicks Start Recording, verifies a
real recording starts while the unreadable row remains, then discards the new
capture without submitting or deleting the old row. The existing retry/download,
claims/two-tab recovery, account switch, cancellation, background cleanup, stalled
probe, off-route outcome and duration-stop scenarios also passed.

The separate adapter browser check exercises null, string and ArrayBuffer
values with a low saved counter: stats reject, the original row/value/keys remain,
and the next recording is offered. Both later-delete-failure cases remove chunk
0 before readiness, retain the parent until cleanup and offer nothing. No uncaught
page errors occurred. These are real engine APIs on small synthetic fixtures,
not a full WebKit app rerun, physical Safari/iPhone or multi-hour live capture.

The first isolated build could not resolve a dependency symlink outside its
Turbopack workspace. Replacing it with a local copy of the unchanged dependencies
allowed the retry to exit 0. That first log also contains the existing security
reminder; no upgrade or warning suppression was applied. The passing log is
retained byte for byte, with SHA-256 and actual exit codes in the build proof.
Jest retains the previously recorded listener-limit/delayed-exit warnings.

Artifacts: [summary](recording-reliability-pr2-coderabbit/verification.json),
[red/green tests](recording-reliability-pr2-coderabbit/test-before-after.json),
[Chrome app](recording-reliability-pr2-coderabbit/production-chrome.json),
[adapter browsers](recording-reliability-pr2-coderabbit/adapter-browser.json),
[build proof](recording-reliability-pr2-coderabbit/build-proof.json) and
[passing build log](recording-reliability-pr2-coderabbit/build-passing.log).
Original temporary harnesses and raw check logs are under
`/tmp/pr2-coderabbit-fixes`; no shared-note scripts were executed.

## Cancellation history correction and deferred scope

Codex's earlier triage was too broad in saying a real browser read stall had
not been established. Stalled reads **were reproduced in WebKit before
`ee009c1`**: a cached page with an open read transaction blocked another page's
storage work. The [cache report](recording-reliability-pr2-bfcache.md) includes
that native baseline and its corrected cached-page abort behavior. The older
behavior is not merely hypothetical; the reproduction window is not a claim
that every current cancellation hangs forever.

Cancel still waits for outstanding preparation/recovery reads to settle.
Existing guards prevent late submission and retain saved audio. Independent
cancellation of a stalled read remains deferred to PR 3 review, including
`saveRecovered`; no cancellation implementation is included here. Project
metadata fallback also remains unchanged. iPhone support and verification are
separate dedicated work, not PR 2 or PR 3 merge requirements; iPhone is not
verified by these checks.
