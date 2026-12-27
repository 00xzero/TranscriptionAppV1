# Recording

How recording in the browser works now. The original design is in `../durable-app-level-recording-design.md`. The rules to follow are in `AGENTS.md`.

Durable in-browser recording, in `lib/recording/`:

- **Session state machine** — `sessionCore.ts`, `sessionTransitions.ts`, `sessionActions.ts`, `sessionStore.ts`, exposed via `RecordingSessionContext.tsx`
- **Persistence** — `persistence/` — IndexedDB Blob chunks, FIFO write queue, validated reads and conservative GC. Confirmed saves atomically persist their outcome and `phase: 'cleanup'`; pre-feature readers reject that phase instead of offering the audio again after rollback, and current readers only clean it up. Deletion commits ascending batches of five, removes the parent last, and exposes first-commit readiness separately from full completion. Accepted deletion continues beyond the caller deadline; late completion cannot reset a newer session.
- **Ownership** — `lock/` — Web Locks API, ensures one recording tab owns the session
- **Presence** — `presence/` — BroadcastChannel cross-tab awareness
- **Recovery** — `recovery.ts`, `sessionRecovery.ts` — recover persisted audio after crash/reload, not microphone capture. Validate ownership, intent, sequence-zero/contiguity, Blob values and actual bytes before Save/Download. Missing intent, incompatible options or unknown codec restrict recovery to download/discard; partial audio is never silently substituted for a complete live recording. The signed-in person's own recording is offered however old it is, and is deleted only when they discard it, once it has been handed off, or when there is nothing usable in it. Audio left by another account, or with no known owner, is swept after 7 days (`persistence/gc.ts`). Cancelable preparation reads settle the caller without resetting shared writes, connections or accepted cleanup.
- **Guards** — `useBeforeUnloadGuard.ts` warns on reload/tab close while unresolved live audio remains. Recording continues across in-app navigation; `guardedNavigation.tsx` also preserves the editor's ordered-save leave guard. Sign-out (`Sidebar`) is blocked by unresolved local recording artifacts or active remote recording presence. Account switches stop old-account work without reassigning its audio.
- **Engines** — one that takes only uploads can't be recorded with (`recordingRefusal`): `attachAndStart` refuses it before anything is recorded, because the database wouldn't take the recording afterwards.
- **Limits and health** — engine-specific duration warning five minutes before the automatic stop point, stop one minute before the engine cap, and byte stop at 97% of the upload budget. Time asleep is not recording time: `excludeSleep` leaves out any gap of over two minutes between timer ticks, chunks and transitions, while a stalled microphone still counts. Sustained mute warns without submitting a live track; ended/inactive/error signals retain salvage rules. Stop relies on the final recorder drain without a separate requestData flush. Microphone levels update through a meter-only subscription.
- Plus codec negotiation, mic constraints and Safari prewarming. iPhone support/verification is separate.

Each swappable concern (lock, presence, persistence) ships a real implementation plus `fake`/`noop` variants used by tests. UI lives in `components/RecordingSession/`; the page is `app/(app)/recording/new/page.tsx`. It leaves for the capture window ("Recording session not found") only once this device has been checked for a recording to recover (`useRecoveryChecked`), which waits for the account.

A recording's audio is held both in the page and on the device on purpose: neither copy is reliable alone, since storage can fail and a page can crash. What that costs in memory over several hours has not been measured.

When an upload fails, the person sees only our own sentences: an error that extends `CaptureError` (`lib/capture/captureError.ts`) shows its message, and anything else goes to the console behind a fixed one.
