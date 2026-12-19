# Recording reliability PR 3 — holistic follow-up

**Status:** Claude's holistic review of `d82a936..6abdf40` reported no blocking
bug and requested two small fixes plus coverage/documentation corrections. These
are implemented in `5800b67` and the checks below pass. Ready for the quick
recheck. **Do not push or open the PR until Hamza explicitly authorizes it.**

Stage 2 approval is now recorded in both stage reports, the detailed plan and the
delivery plan, as requested by Claude's holistic feedback. This records that
approval; it does not imply approval of this subsequent source by Claude.

Branch `codex/recording-reliability-pr3` still targets
`codex/recording-reliability-and-simplification`, not main. Integration status
commit `d82a936` is preserved. No paid review, shared Claude-note execution,
WebKit/WKWebView run, dependency change or service reset.

## Source and changes

Application source: `5800b67800e01e5c43258834597c1dd1e7be3428`.
Quick review range: `6abdf40..5800b67`; full PR application range:
`d82a936..5800b67`. The [stage 2 report](recording-reliability-pr3-stage2.md)
retains its approved source and original validation, rather than restamping it.

| Finding | Disposition |
| --- | --- |
| 1. Raw TUS request text and destination retries | TUS failures now use short retained-audio Retry guidance, retaining the 413, offline and account messages. No raw request/error logging was added. Object-info refusal also uses fixed copy. `TransferDestinationError` distinguishes gone, linked and changed rows, is unwrapped from TUS `causingError`, and bypasses network retry. Temporary row-read failure remains retryable. Confirmed gone calls the existing original-account sweep/clear in the same attempt, reports removed transcript and sweep uncertainty, and never creates another row in that attempt. |
| 2. Lost assertions | Restore create-body project/key terms/options and exact shortened filename fallback title; real-session live Cancel → Discard cleanup exactly once; Cancel → Retry → uncertain link → Discard retention; real-hook unmount during create, active canonical PUT and retained failure without delete; project_missing through both saved outcomes. |
| 3. Recovery title race | Replace the fixed setTimeout(0) waits with a subscription to actual `uploading` phase, including both restored-title/external-rename cases and adjacent live/recovered cancellation setup. No application behavior changed for this finding. |
| 4. Approval, lint paths, integration docs | Record stage 2 approval. Replace the home prefix with `<HOME>` in the six requested existing lint logs, update hashes/byte counts and annotate their verification files. Defer root CLAUDE.md upload/recording updates to final integration alongside the one feature changelog entry; the delivery plan explicitly tracks that work. |

The TCP tests use the **installed, unmocked TUS client** and Node HTTP adapter:

- A server 503 exhausts four retries without progress, returns no upload URL,
  request details, server body or token in the user message, and explicit Retry
  resumes through HEAD on the retained URL at the accepted offset. One create
  and one TUS POST across both attempts; original intent/destination retained.
- A row disappears after the initial accepted chunk. The next PATCH guard refuses
  once: no HEAD/retry request, no PATCH bytes, exactly three row reads (initial,
  POST guard, refused PATCH guard), one original-account sweep and no new create
  or start. Repeat with failed sweep and preserve the cleanup uncertainty notice.
- Linked/changed destination refusals send no further bytes/retry requests and
  expose no wrapped TUS URL. Observing linked media still prevents abandonment
  cleanup. A transient row-read failure automatically retries successfully.

Node's installed file reader consumes a Buffer with File metadata and stable
reference in these TCP tests; real browser File behavior is covered separately.
The TCP service, transcript reads/API and authentication are fixtures, not
Supabase or hosted S3. Existing source, account, single-flight, saved-outcome,
completion-info, deadline, cancellation and PR 1/2 guarantees remain unchanged.

## Verification at this source

All **755 tracked frontend files**, excluding environment templates, matched the
disposable production copy byte for byte. [Source proof](recording-reliability-pr3-holistic/source-proof.json)
and [verification with artifact hashes](recording-reliability-pr3-holistic/verification.json)
record provenance and actual exits.

| Check | Result |
| --- | --- |
| Focused capture/session tests | Four suites / 119 tests; exit 0 |
| Installed-client TCP tests | Two suites / nine tests; exit 0 |
| Full Jest | 238 suites / 3,362 tests / seven snapshots; exit 0, 107.583 s |
| Route generation/typecheck | Exit 0 |
| Changed-file lint | Zero errors/warnings; exit 0 |
| Full lint | Zero errors, 60 existing warnings; exit 0 |
| Isolated production build | Existing advisory stopped first attempt (exit 1); unchanged retry passed (exit 0) |
| Production Chrome | All 24 scenarios passed: 17 recording/recovery and seven file; exit 0 |

Production Chrome 159.0.8154.108 runs the optimized Next.js 16.4.4 application,
with Node 24.12.0/npm 11.7.0. MediaRecorder, IndexedDB, XHR, browser File and offline
events are real. Auth, database, Storage, APIs and start outcomes are disposable
stand-ins; no provider is called. The [harness](recording-reliability-pr3-holistic/browser.mjs),
[results](recording-reliability-pr3-holistic/browser-results.json), logs and UI
captures are retained. Source stayed unchanged during final checks. Fixture
services/headless Chrome were shut down; Supabase was not started or mutated.

The build still reports the existing Next.js security advisory. Jest retains its
existing listener/delayed-exit warnings. Neither indicates a new dependency change
or grants authorization to run the deferred upgrade.

## Evidence redaction

Following Claude's request, six existing lint logs now use `<HOME>` instead of
the author's home directory prefix: two in stage 1 and four in stage 2. The
[redaction inventory](recording-reliability-pr3-holistic/lint-redactions.json)
records before/after hashes and byte sizes. Their existing verification files
now hash the redacted bytes and describe the redaction. Diagnostic content,
source commits, counts, exit codes and terminal whitespace are preserved.
The new full lint artifact is redacted the same way. Other historical evidence
is unchanged; earlier Storage/browser verification is not presented as rerun.

## Remaining delivery boundaries

- Hosted interrupted upload larger than 6 MiB, recording the actual Location
  host, remains a separately authorized check. Local file-backed Storage/RLS
  evidence remains stage 1's eleven cases at its own source, not rerun here.
- Real Safari and dedicated iPhone support/verification remain separate; no
  WebKit run without asking Hamza first. Real iPhone is not a PR 3 merge gate.
- Offline abandonment cleanup remains one attempt, without reconnect cleanup;
  an empty transcript can remain. Cross-reload TUS resume, server abandoned-upload
  cleanup/rate limiting, chunk-only scans and duration-refusal library download
  remain separate follow-ups.
- At final integration update root `CLAUDE.md` upload/recording sections and add
  the single feature changelog entry. Those edits are not performed in this
  follow-up. The existing Next.js security upgrade remains separate as requested.

Stop here for the quick recheck and Hamza's next instruction. No push or PR.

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
