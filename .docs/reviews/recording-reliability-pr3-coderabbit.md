# PR 3 — hosted CodeRabbit review follow-up

**Status:** Claude confirmed the four runtime fixes at `9250a8a` / `0f73869`.
The two requested corrections are in `d1bfc0b`, and final validation below passes.
Hamza explicitly authorized a normal push and the ten inline replies plus one
summary comment. Pushed without force; PR head confirmed at `37524e7` before
posting. All eleven messages are published and verified. No merge or review request.

This follows the [hosted PR review](https://github.com/00xzero/TranscriptionAppV1/pull/165#pullrequestreview-6426790158),
which raised ten inline issues, thirteen summary notes and one architecture
observation. It is distinct from the earlier local CLI reviews. Hamza authorized
the four runtime fixes and cheap test/doc cleanup and explicitly deferred the
rare edges. Stage 1 and stage 2 approvals remain recorded at their own sources.

Branch `codex/recording-reliability-pr3` targets
`codex/recording-reliability-and-simplification`, not main. This follow-up adds
no migrations, providers, service resets, dependency upgrades or feature changelog.
No CodeRabbit review was requested and no WebKit/WKWebView run was started.

## Source and runtime fixes

Final application source: `d1bfc0b6034116add287480f4166deda7ec7a252`.
Review range: `0bb315a..d1bfc0b`. The four original fixes are in `9250a8a`;
`d1bfc0b` contains prompt Cancel settlement and offline-message deduplication.
All 755 tracked frontend files, excluding
environment templates, matched the disposable production copy byte for byte.
[Source proof](recording-reliability-pr3-coderabbit/recheck-1/source-proof.json) and
[verification](recording-reliability-pr3-coderabbit/verification.json) record
source, actual exits, artifact hashes and limits.

| Hosted comment | Disposition and coverage |
| --- | --- |
| [UUID fallback / stuck inFlight](https://github.com/00xzero/TranscriptionAppV1/pull/165#discussion_r4990250689) | Fixed. `useCapture` and gone-row intent rotation use existing `randomUuid`. Submission setup succeeds before taking the single-flight slot; failure leaves it available with friendly guidance. Tests cover missing randomUUID, repeated upload, setup failure and rotation. This preserves synchronous single-flight and original intent through Retry. |
| [Cancel outside active TUS client](https://github.com/00xzero/TranscriptionAppV1/pull/165#discussion_r4990250682) | Fixed. Caller-abort retirement encloses the entire retry loop, including token preflight and backoff. It clears only the matching handle, stores the shared bounded termination, and settles Cancel immediately while termination finishes in the background. The next attempt and row cleanup await that shared promise. Existing one-termination and rejected-URL protections are retained. Regressions cover both Cancel gaps and prove offline backoff retains its URL with no automatic resume. New adapter and installed-client regressions prove Cancel settles with DELETE pending, one DELETE is sent, and Retry waits before a fresh upload. Recording row/ID/intent/audio/claim stay retained. |
| [Offline hides reload guidance](https://github.com/00xzero/TranscriptionAppV1/pull/165#discussion_r4990250669) | Fixed. The original recording error always remains visible. Connectivity is a separate status only when the error is not already CAPTURE_OFFLINE_MESSAGE; an offline failure shows exactly one message. Retry stays disabled offline, without promising Download will succeed. Regression covers incomplete backing data with canRetryUpload=true. |
| [Online single-PUT raw errors](https://github.com/00xzero/TranscriptionAppV1/pull/165#discussion_r4990250678) | Fixed. SDK result errors and rejected PUTs use safe retained-audio Retry guidance after preserving account and offline errors. Numeric/string status and statusCode 413 retain size-limit guidance. Added result/rejection, size and account regressions. Single PUT still has no app timeout or in-flight cancellation. |

## Cheap cleanup

| Comment | Disposition |
| --- | --- |
| [Stale final plan action](https://github.com/00xzero/TranscriptionAppV1/pull/165#discussion_r4990250664) | Corrected: stages/A/B complete, PR open, current fixes verified and pushed; review replies posted. Integration changelog and root CLAUDE.md updates remain deferred. |
| [Footer Cancel / description conflict](https://github.com/00xzero/TranscriptionAppV1/pull/165#discussion_r4990250673) | Keep approved runtime policy: X/Cancel/removal/replacement abandon a failed file submission; Escape/outside do not. Corrected only the conflicting sentence in the hosted PR description. No branch push was involved. |
| [Fixture IDs](https://github.com/00xzero/TranscriptionAppV1/pull/165#discussion_r4990250666) | New canonical harness uses monotonic transcript/upload IDs, preserving an existing ID for a deduped intent. Archived fixtures remain at their original sources. |
| Summary: old sameUrl is only !!url | Historical claim is qualified in stage reports and the evidence-limits sidecar. The new harness compares the actual resumed HEAD URL with the retained fixture Location, logging only the comparison result. No local Storage rerun is implied. |
| Summary: PATCH offset assertion | Added the server-accepted offset assertion to the older installed-client retry-budget fixture. The newer destination fixture already checks it. Both run in full Jest. |
| Summary: deduped Retry success | Assert first failure and second started result for the canonical ID, retaining intent-key checks. |
| Summary: account-case scope | Rename the directly aborted case to caller signal; it proves signal propagation. Existing AuthProvider/account-bound integration and hook account-stop coverage remain separate. No new auth guarantee is claimed from that narrow case. |
| Summary: active-phase unload proof | New harness asserts guard prevention during single PUT, link and start, then release after success. Historical booleans are qualified rather than restamped. |
| Summary: outside pointer listener | Await Radix's listener-registration turn before outside pointerdown. This improves the assertion without changing dismissal behavior. |
| Summary: completed HEAD / info | Wait for full accepted bytes before disconnecting. On explicit Retry observe complete HEAD, successful info for the expected object, then link and start in that order; assert no second PATCH. |
| Summary: report-write cleanup | Canonical harness places teardown in an inner finally, so report-write failure cannot skip socket/process/server/profile cleanup. |
| Summary: report filename | Canonical runner requires an explicit unique PR3_REVIEW_OUTPUT before starting resources. Archived file-only/final artifacts are not retroactively rewritten. |
| Summary: exact replacement cleanup | Capture the replaced intent and ID; assert that exact delete target and disappearance of that old row in the stand-in before reporting cleanup. |

The final source-stamped [canonical browser harness](recording-reliability-pr3-coderabbit/recheck-1/browser.mjs)
is the current runner. Its stronger assertions do not retroactively prove
historical claims. The [evidence-limit inventory](recording-reliability-pr3-coderabbit/historical-evidence-limits.json)
and notes in stage 1, stage 2 and holistic reports qualify earlier URL-retention,
active-phase unload, completed-HEAD info and exact replacement-cleanup fields.
Historical scripts/results/hashes are preserved.

## Deferred by Hamza

| Issue | Limit / reason |
| --- | --- |
| [Gone-row sweep holds recording Cancel](https://github.com/00xzero/TranscriptionAppV1/pull/165#discussion_r4990250686) | Real but bounded: confirmed removal plus slow cleanup can keep Cancel waiting up to the sweep deadline. Audio and ownership remain retained. Do not naively abort accepted cleanup; future decoupling must keep cleanup ownership/retry information. |
| [Cleared recovery title dirty flag](https://github.com/00xzero/TranscriptionAppV1/pull/165#discussion_r4990250676) | Title-only consistency edge involving fallback plus an external rename. Deferred; preserve changed-since-create handling. |
| [Rename during transfer](https://github.com/00xzero/TranscriptionAppV1/pull/165#discussion_r4990250687) | Rare concurrent-title conflict-policy case. Do not broaden this PR or remove untouched-title protections. |
| Architecture: edited title after ambiguous successful link | A Retry discovering already-linked audio can leave a later recovery-title edit unapplied. Library rename/notice can be considered separately; no new media write or delay of safe local cleanup. |
| Summary: retained offset refreshes retry budget | A HEAD watchdog failure followed by an old-offset HEAD can replenish one retry without new bytes. Bounded timing edge; retained offset state is unchanged in this follow-up. |
| Summary: DELETE after three-second wait deadline | Bounded wait is not a network expiry fence. A late token result may still send DELETE to the validated original URL/account. Additional fencing is deferred; the rejected-URL token leak remains fixed by 0bb315a. |
| Summary: object-info network abort | Installed storage SDK info() has no AbortSignal option. Caller deadlines and late-result guards work; a direct REST adapter remains outside this follow-up. |

These deferrals do not authorize another redesign. Offline abandonment remains
one attempt without reconnect cleanup, and unknown create responses can leave
empty rows. Hosted interrupted upload >6 MiB with actual Location host, real
Safari, dedicated iPhone work, Next.js upgrade, cross-reload TUS resume, orphan
GC/rate limiting and duration-refusal library download remain separate.

## Validation

Claude independently reported a clean-copy recheck of `9250a8a` / `0f73869`:
238 suites / 3,379 tests, typecheck, full lint, build and 24 Chrome scenarios.
Those are reviewer-reported results. The table below is this run at `d1bfc0b`;
its [artifacts](recording-reliability-pr3-coderabbit/recheck-1/) preserve actual
exits, source proof and hashes separately from the earlier run.

| Check at application source | Result |
| --- | --- |
| Focused capture/UI/session | Six suites / 287 tests; exit 0; installed-client checks separately: two suites / 12 tests |
| Full Jest | 238 suites / 3,382 tests / seven snapshots; exit 0, 100.921 s |
| Route generation/typecheck | Exit 0 |
| Full lint | Zero errors, 60 existing warnings; exit 0 |
| Isolated production build | Existing Next advisory stopped first attempt (exit 1); unchanged retry passed (exit 0) |
| Production Chrome | All 24 scenarios passed: 17 recording/recovery and seven file; exit 0 |

Chrome 159.0.8154.108, Next.js 16.4.4, Node 24.12.0 and npm 11.7.0. Real browser
MediaRecorder/IndexedDB/File/XHR/offline events; disposable auth/API/database/
Storage/start stand-ins. Full Jest includes the installed TUS client's TCP tests,
including the strengthened offset check and previous token/termination regressions.
No provider job, hosted test, local Supabase restart, Safari or WebKit run.
The stage 1 eleven real local Storage/RLS cases remain evidence at their own
source, not rerun here. Synthetic unload checks prove the event guard is present,
not every browser's physical close-dialog behavior.

Logs retain the existing Next advisory and Jest listener/delayed-exit warnings.
Home prefixes in new lint logs are redacted to `<HOME>` and hashes refer to those
redacted bytes. Other old evidence stays unchanged. Source did not change during
final validation. Disposable Chrome/fixture services were shut down.

## PR communication and review boundary

The hosted PR description accurately states the existing footer Cancel policy.
The earlier automatic approval rejection prevented replies at that point. Hamza's
subsequent explicit authorization covered normal push and external replies.
The branch was pushed without force and PR #165's head was confirmed at `37524e7`
before updating pr-replies.json and posting all ten inline replies, then the one
summary covering all thirteen additional notes and the architecture observation.
All eleven comments were verified through the GitHub API. The final delivery
ledger is a documentation-only follow-up; tested application source stays `d1bfc0b`.

| Inline finding | Published reply |
| --- | --- |
| Plan status | [Reply](https://github.com/00xzero/TranscriptionAppV1/pull/165#discussion_r4990465337) |
| Fixture IDs | [Reply](https://github.com/00xzero/TranscriptionAppV1/pull/165#discussion_r4990465522) |
| Offline recovery guidance | [Reply](https://github.com/00xzero/TranscriptionAppV1/pull/165#discussion_r4990465808) |
| Footer Cancel policy | [Reply](https://github.com/00xzero/TranscriptionAppV1/pull/165#discussion_r4990466056) |
| Cleared recovery title (deferred) | [Reply](https://github.com/00xzero/TranscriptionAppV1/pull/165#discussion_r4990466300) |
| Single-PUT errors | [Reply](https://github.com/00xzero/TranscriptionAppV1/pull/165#discussion_r4990466555) |
| TUS Cancel | [Reply](https://github.com/00xzero/TranscriptionAppV1/pull/165#discussion_r4990466737) |
| Gone-row sweep delay (deferred) | [Reply](https://github.com/00xzero/TranscriptionAppV1/pull/165#discussion_r4990466891) |
| Concurrent title (deferred) | [Reply](https://github.com/00xzero/TranscriptionAppV1/pull/165#discussion_r4990467058) |
| UUID fallback | [Reply](https://github.com/00xzero/TranscriptionAppV1/pull/165#discussion_r4990467298) |

[Summary: thirteen notes and architecture observation](https://github.com/00xzero/TranscriptionAppV1/pull/165#issuecomment-7876745255).
See the [publication ledger](recording-reliability-pr3-coderabbit/publication.json)
and [published reply text](recording-reliability-pr3-coderabbit/pr-replies.json).

No threads were resolved by this agent, no new review was requested and no merge
was performed. CodeRabbit subsequently acknowledged replies and reported automatic
resolution of the footer-policy and TUS-Cancel threads. These are bot actions,
not requested resolutions. No new substantive finding appeared in the first
post-publication snapshot; future feedback goes to Hamza before code changes.

Stop for Hamza. At final integration, update root CLAUDE.md upload/recording
sections and add the one feature changelog entry; neither is done here.
