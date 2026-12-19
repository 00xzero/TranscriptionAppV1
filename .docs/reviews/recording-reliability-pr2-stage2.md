# Recording reliability PR 2 — stage 2 review

Stage 1 was approved at `1960aa6`, including the two Safari follow-ups. Hamza
then authorized the partial-recovery message fix, stage 2 plan steps 6–8 and this
report on `codex/recording-reliability-pr2`. Application source for final checks is
`5e17162` (review diff: `1960aa6..HEAD`). No PR, push, dependency upgrade, migration or development-service
change. Stop here for Claude's review; PR 3 remains outside this work.

## Changes and review dispositions

| Commit | Delivered scope |
| --- | --- |
| `d380ee6` | Offer reload guidance only for a verified recoverable saved part |
| `5d75438` | Plan step 6: share mechanical live runtime and persistence-binding teardown |
| `0e1fd95` | Plan step 7: sustained mute warning across routes, separate from confirmed track loss |
| `fd7ead8` | Plan step 8: isolate microphone levels and narrow recording subscriptions |
| `3b53bd5` | Verification correction: account-marker reads stay in effects, preserving SSR |
| `952342f` | Verification refinement: reuse the acquired graph instead of reopening it on the leaf's first stream render |
| `5e17162` | Keep a late permission result from restarting the analyser after its meter leaf unmounts |

When full-file reconstruction fails, the device copy must independently pass
recovery's two key checks, sequence-zero/contiguity, Blob-value, actual-byte-floor
and wrapped-file checks before the UI promises recovery by reload. If that
verified file is shorter than the independent received-byte total, Stop/Retry
show: “Part of this recording couldn't be read. Reload this page to recover what
was saved on this device.” Download returns the same guidance. The short file
is never substituted for a complete live submission or export. Unreadable,
below-floor or structurally invalid data retains the generic error. So do rows
with a cleanup marker, different owner or different upload intent; the new
optional review tests exercise all three guards and verify no backup read or
upload occurs. Existing Return to Library behavior is unchanged: the new copy
explicitly directs this case to reload instead.

Runtime changes share only mechanical resets. A `LiveCaptureRuntime` groups the
controller, received Blob references, live byte count and accepting-chunks flag.
Persistence detachment is reused for interruption, terminal cleanup and failed
start. Claims, upload cancellation, finalized File/expected bytes and account
ownership remain explicit. Interrupted rows and pending writes remain available
for recovery; terminal deletion still waits only for first-commit readiness;
background completion cannot reset a new session. The error transition reuses
`clearSessionActivity` in the same effect order. No state-machine rewrite or
persisted-prefix/memory-tail replacement was introduced.

Mute now means warning after the existing three-second debounce, without
salvage/submission while the track remains live. Callbacks check the current
controller, session and claim. Initial muted tracks are observed; multiple tracks
must all leave sustained mute before the mute cause clears. A trailing WebKit
chunk cannot clear mute. Pause/resume preserves it. Unmute clears only mute;
an independently stale capture remains warned until fresh chunks or the existing
pause/resume rebaseline. Actual ended/inactive/error signals still use the
existing salvage and empty-floor rules; Stop/final drain, limits and watchdog
flush remain intact.

`captureWarning` selects one message, preferring mute over stale capture. The
recording page uses its existing banner. Other routes use one persistent,
dismissible app toast, without re-emission on every tick/chunk or navigation
between other routes. Navigating to the recording page dismisses the toast in
favor of the banner; terminal/account-stop/unmount paths dismiss it too. The
production build caught an account-stop check reading `document` during SSR;
that check now runs only in an effect, with a ref preserving notice identity.
An SSR regression uses a throwing browser-only callback and verifies it is never
called while rendering.

The mic acquisition/device/prewarm/transfer lifecycle stays in `useMicTest`.
A stable `micLevelMonitor` retains the existing peak calculation and updates only
`MicLevelMeter` through `useSyncExternalStore`. It cancels RAF, disconnects nodes
and closes its AudioContext on stop, transfer, replacement or leaf unmount, while
never stopping transferred tracks. Remount reconnects only a still-owned stream.
Late acquisition after hook unmount stops the untransferred stream. The follow-up
avoids closing/reopening the graph on the initial null-to-stream render; tests
now require exactly one graph per acquisition. A late permission result can keep
its owned stream while the tab is hidden, but must not restart an analyser with
no subscribed leaf; remount reconnects it. This additional pending-acquisition
regression passes.

`useRecordingState` selects the primitive state. Capture Modal selects active and
recovery-pending booleans; the provider selects only needed primitives and
existing references. The full snapshot hook remains for timers, pill and other
consumers that actually need updates. SSR uses the existing idle snapshot.
Owner-loss probes, auth effects, duration/outcome notices and recovery claims
remain. Opus/bitrate work, dev-import isolation and pill-clock restructuring were
not added.

## Production speech and subscription measurements

Compared stage 1 source `1960aa6` (application code identical to its preceding
`58141db` build) with final source `5e17162`. Same isolated production app,
Chrome 159.0.8154.108, 1440×900 headless window (1440×757 captured viewport),
macOS 27.0.1 arm64 host and local backend stubs. Both use the same generated Samantha speech WAV: mono,
48 kHz, signed 16-bit PCM, a 14.325-second passage repeated 12 times. SHA-256:
`a50494659f8ddf4cbfdc313f2fab6524965cbb74738d320ccfd71e7b8b22da72`.

Each mic window starts at Test microphone and lasts three seconds, including
startup; there are three successive acquisitions per disposable profile. A React
commit observer counts function fibers that performed work, identifying Capture
Modal by its unique modal-state destructuring and the meter owner by its
accessible meter label. Before, that owner is RecordAudioPanel; after, it is the
leaf. Attempted renders are not counted. There is no timing/quality guarantee
from these short samples.

| Three-second speech window | Before modal commits | After modal commits | Before meter-owner commits | After meter-leaf commits |
| --- | ---: | ---: | ---: | ---: |
| 1 | 159 | 3 | 163 | 162 |
| 2 | 171 | 4 | 172 | 171 |
| 3 | 173 | 4 | 174 | 172 |

The final run has one running AudioContext per acquisition and closes prior
contexts. Both runs have hundreds of nonzero analyser frames; the meter continues
to respond to speech. Initial sandboxed attempts could not read the WAV and
produced silence; those were rejected, not counted as speech evidence. The
comparable runs use `--no-sandbox` only in the disposable, local-stub browser so
its fake-audio service can read the fixture. Other input flags are
`--use-fake-device-for-media-stream`, `--use-fake-ui-for-media-stream` and
`--use-file-for-fake-audio-capture=/tmp/pr2-stage2/speech.wav`.

| Closed-modal recording window | Before | After |
| --- | ---: | ---: |
| Observation duration ms | 20,004 | 20,007 |
| Capture Modal commits | 42 | 1 |
| RecordingSessionProvider commits | 39 | 8 |
| Added durable chunks | 18 | 18 |
| Added durable bytes | 311,502 | 311,502 |

The window begins immediately after recording-route entry and includes initial
settling. It does not establish zero total closed-modal commits: the new run has
one. Unit tests separately prove byte-only notifications do not commit state,
active/recovery selectors or the provider. Remaining provider commits include
its existing presence/auth work; no wider presence-hook refactor was made.
The final timer control reads `00:00:20`; the baseline raw `timer` field was a
broad text regex matching the generated title rather than the timer and must not
be used as clock evidence. Existing timer/pill tests and final app checks remain
required evidence. No native Blob-memory or multi-hour growth claim follows
from these render counts.

## Verification

| Check | Final result |
| --- | --- |
| Full Jest | 233 suites, 3,215 tests, seven snapshots passed on `5e17162` (serial rerun, 79.9 s) |
| Full ESLint | Zero errors, 60 existing warnings; no new warning suppression |
| Typecheck | Passed, including isolated production route generation |
| Isolated production build | Passed on final source |
| Production speech/subscription comparison | Passed; raw before/after reports retained |
| Full production Chrome regression | All scenarios passed on final source |
| Production Chrome export/discard UI regression | All three scenarios passed on final source |
| Stage 2 Chrome mute/partial-recovery UI | Passed on final source |
| Stage 2 production WebKit app paths | Passed: mute across routes, Stop/Download, canonical Retry and reload recovery Save/Download |

One earlier full run on the same source passed 3,211 tests but hit the existing
five-second timeout in four tests: `editor/renderCost`, `people/personDialog`,
`projects/projectPeopleDialog` and `speakerPopoverLabels`. The complete suite
was rerun alone after build/browser work finished and passed all 3,215 tests,
without source changes, timeout changes or skipped tests. The timing failures
are recorded in [verification.json](recording-reliability-pr2-stage2/verification.json);
the cause was not established. The full suite retains the baseline listener-limit
and delayed-exit warnings.
The isolated build was retried unchanged after the existing Next dependency
security reminder stopped an attempt. No dependency upgrade or suppression is
part of this work. One earlier build exposed the SSR defect described above;
only the corrected final-source build is recorded as passing.

Coverage includes failed start, interruption, instant live discard and its first
commit, later background deletion failure, quiet-cleanup caps, confirmed handoff,
retryable upload, frozen-account boundaries and stale completion; the independent
byte total and stage 1 reconstruction guards remain covered. New mute tests cover
brief/sustained/repeated mute, a trailing chunk, watchdog staleness under mute,
unmute with an independent stale cause, pause/resume, finalization, disposed
callbacks and route-aware notice deduplication. New meter tests cover leaf-only
level commits, transfer without track stop, graph cleanup/remount/replacement and
late acquisition after unmount. Production build plus SSR test verify that
selective subscriptions preserve server rendering.

## Artifacts and limits

Raw reports are in [recording-reliability-pr2-stage2/](recording-reliability-pr2-stage2/);
[verification.json](recording-reliability-pr2-stage2/verification.json) records
the final source, check results, timeout attempt and remaining gates:

- [Speech baseline](recording-reliability-pr2-stage2/speech-before.json) and
  [final-source comparison](recording-reliability-pr2-stage2/speech-after.json).
- [Full final-source Chrome regression](recording-reliability-pr2-stage2/production-chrome-regressions.json)
  and [export/discard UI](recording-reliability-pr2-stage2/production-chrome-export-ui.json).
  These repeat the stage 1 matrix: stable-object retry/download, two-tab claims
  and chained notices, preparation/create/TUS cancellation, account changes,
  frozen recorder, queue/marker/delete stalls, cleanup deadlines, delayed probe
  account guards, off-route save notices and duration auto-stop. Export-only
  unknown format, invalid options and first-batch discard failure/retry pass.
- [Chrome stage 2 UI](recording-reliability-pr2-stage2/production-chrome-stage2-ui.json):
  warning remains through trailing chunks and pause/resume; one message persists
  in Library while stale capture also fires; unmute reveals the independent stale
  cause; fresh chunks clear it. The partial-file case verifies the new guidance,
  Retry/Download refusal, retained row, reload recovery and download without any
  upload request. Its short-memory Blob and shortened persisted init payload are
  injected synthetic faults, not a native storage-process termination.
- [WebKit stage 2 production app](recording-reliability-pr2-stage2/production-webkit-stage2.json):
  all warning paths above, real MediaRecorder Stop, a 110,806-byte downloaded
  WebM after held link failure, Retry reusing one transcript with one start and
  cleanup, then a second recording recovered after reload and saved/downloaded.
  WebKit 27.2 runs the actual Next application with a Web Audio synthetic source;
  acquisition is explicitly stubbed (not native getUserMedia/permission testing).
  Track mute/unmute and withheld data events are controlled policy inputs. The
  initial harness assignment did not override WebKit's protected acquisition API;
  an explicit own-property override fixed the harness without product changes.

Screenshots:

- [Mute on the recording page](recording-reliability-pr2-stage2/muted-recording.png).
- [One mute warning in Library](recording-reliability-pr2-stage2/muted-library.png).
- [Stale audio after unmute](recording-reliability-pr2-stage2/stale-after-unmute.png).
- [Partial-recovery reload guidance](recording-reliability-pr2-stage2/partial-reload-guidance.png).
- [WebKit recording page](recording-reliability-pr2-stage2/webkit-muted-recording.png)
  and [Library](recording-reliability-pr2-stage2/webkit-muted-library.png).

Temporary harnesses/logs are under `/tmp/pr2-stage2`; production app scripts and
isolated build are under `/tmp/pr2-stage1/app/frontend`. Run
`browser-stage2-render.mjs` with `SOURCE_COMMIT` and `SAMPLE_NAME`,
`browser-stage2-ui.mjs` with `SOURCE_COMMIT` and `SCREENSHOT_DIR`, and
`browser-stage2-webkit.mjs` with
`PLAYWRIGHT_BROWSERS_PATH=/tmp/pr163-webkit-check/browsers`. The existing
`browser-stage1.mjs` and `browser-stage1-ui.mjs` rerun the stage 1 production
regression/UI matrix against this final stage 2 build. They use the existing
temporary Playwright/esbuild installation, disposable browser profiles and
synthetic WorkOS/Supabase/create/start/upload responses. Real recording,
IndexedDB, Web Locks, graph and UI APIs are exercised; local stubs do not verify
hosted policies or provider jobs. No user accounts, recordings, normal browser
profiles, databases or development services were used or changed.

Physical iPhone verification, including returning from the background during
capture, remains required before PR 2 merges. Synthetic mute/stall events verify
application policy, not actual iOS interruption timing or native resumption.
The broader full-app WebKit regression matrix also remains a premerge gate;
stage 2 app-path results above are scoped to their named scenarios. Previous
stage 1 long-fixture and native storage-process evidence is preserved in the
[stage 1 report](recording-reliability-pr2-stage1.md); it is not silently restamped
as a stage 2 full-app run. Hosted RLS/Storage/provider behavior, multi-hour native
capture and native process-memory profiling remain unverified.

No PR has been opened. Stage 2 stops here for Claude's review.
