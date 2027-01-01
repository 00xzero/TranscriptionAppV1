# Changelog

All notable changes to this project will be documented in this file.

## [2027-01-01] - Your account in Settings

- Change your name, and see whether Google and Microsoft are connected and which devices are signed in. Sign out everywhere ends them all.
- Two-step verification: a code from an authenticator app at every sign-in, Google and Microsoft included. There are no backup codes; someone who loses their phone writes to us.
- Delete your account, confirmed by typing its email. It is locked at once, its transcripts, audio, projects, people and tags go in the background, and signing up again starts an empty one.
- Signing out only ends the page's own account, never one signed in from another tab since. Reset links and new codes each wait a minute before another can be sent.
- Known limits: another device can take up to five minutes to notice that it was signed out. Google or Microsoft may still list the connection after a delete. Changing your email is still "Coming soon".
- Before deploying, push the `account_delete` migration, set Multi-factor auth to Optional in WorkOS, and replace the placeholder address for lost phones (#278).

## [2026-12-31] - Recovering a recording keeps the longer copy

- Recovering a recording after a crash no longer replaces a longer copy that was already uploaded.
- An upload that never finished says "Upload not finished" instead of offering a Start that couldn't work.
- `cleanup-orphaned-media.mjs` only reports now. Its `--delete` could remove recordings and results that were still needed.

## [2026-12-28] - Long recordings on Deepgram

- A long recording's transcript is no longer refused on its way back from Deepgram. It is received by a Supabase function instead of the app's own server, which refuses anything over 4.5 MB (about three hours of speech).
- ElevenLabs' callback goes the same way, to a function of its own, so its long results no longer wait up to an hour. If one is still lost, the transcript is fetched within about 20 minutes, not 45 to 55. That holds for every engine that can be asked, so not for Deepgram.
- Before Deepgram is asked to start, the app checks that a result could be received. One is still lost if the function goes down later and stays down for longer than Deepgram keeps trying, which was seen to be about 22 seconds.
- When a result never arrives or is too large to save, the message says so instead of "timed out".
- Before deploying: deploy the `deepgram-results` and `elevenlabs-results` functions with their three secrets (see the README), then the app, then point ElevenLabs' webhook at its function. No transcription may be running at the switch.

## [2026-12-27] - The Library, redesigned

- The sidebar has a searchable tree of projects, with their sub-projects counted in, and Unfiled has its own page. The Project Archive panel, Drafts and Shared are gone.
- Transcripts, projects and people are tables that sort by any heading. Transcripts can be filtered by tag, project, status and date, and their columns hidden and reordered. Manage tags and Manage organisations each have a dialog.
- Tick several transcripts to move, export or delete them. A move can be undone, and an export of several files is one ZIP.
- Deleting runs in the background with progress and Stop, and says which ones failed or couldn't be confirmed.
- "Last seen" and a person's transcripts go by meeting date. Text fields no longer make an iPhone zoom in.
- Limits: deleting thousands at once makes scrolling uneven in Safari. On an iPhone held sideways, the Projects icon may need a scroll. Merging a tag in another tab drops its filter here.
- Before deploying, push the `last_seen_and_moves` migration together with the app: the earlier app calls a function it removes.

## [2026-12-27] - ElevenLabs and Speechmatics

- Two more companies in the engine list: ElevenLabs Scribe v3, and Speechmatics as Enhanced (one language at a time) or Melia 1 (mixed languages).
- ElevenLabs takes uploads and recordings, and its servers are in the United States. Speechmatics is for uploads only, on EU servers. When it was the last engine used, a recording starts with another one and says so.
- Key terms an engine can't take are left out and named in Capture. Speechmatics can't mask swear words, and Melia never writes "um" or "uh".
- Speechmatics can't read WebM or AVI. Most videos are converted first; a file that can't be fails with a message naming the engines that can read it.
- Known limits: Melia can write some Russian in Latin letters when languages are mixed, and a very long ElevenLabs result can arrive up to an hour late.
- Before deploying, push the `elevenlabs` and `speechmatics` migrations and set the `ELEVENLABS_` and `SPEECHMATICS_` variables in `.env.example`. ElevenLabs also needs a webhook made in its dashboard.

## [2026-12-27] - Newer engines, and more to choose from

- Soniox now uses v6 and AssemblyAI uses STT-3.7, in place of models that are being retired early in 2027. AssemblyAI now follows Russian in mixed-language audio. Finished transcripts still name the model that made them.
- Four more choices in the engine list: Deepgram Nova-3 Medical, Nova-3 Pharma and Whisper Large, and AssemblyAI Universal-2, which costs less.
- Capture and Settings show only what each can do. Pharma is English only; Medical is English or mixed languages. Whisper can't tell speakers apart or use key terms, and may fail on very long files. Universal-2 has no Japanese or mixed languages, and uses key terms in English only, up to 200 words in all.
- `DEEPGRAM_MODEL` and `SONIOX_MODEL` are no longer read and can be removed from environment files.
- Before deploying, push the `transcription_models` migration.

## [2026-12-26] - Search everything said

- The search in the header, or ⌘K / Ctrl+K, looks through every finished transcript as you type. It forgives misspellings, and quotes keep words together.
- Narrow it by who spoke, project, tag or meeting date. A preview shows the lines around each match, or how much each person spoke in a meeting and how it starts.
- Opening a result goes to that line, with the words selected in Find and the audio ready there. ⌘-click on Open uses a new tab, where the line lights up instead.
- Back from a result finds search open where it was left. Reopening it also brings back the words, filters and place in the list, until the page is reloaded.
- Not yet: the preview on phones, and spelling help for Japanese.

## [2026-12-26] - Settings

- Settings opens from the account menu, with a search. Profile, which never worked, is gone from the menu.
- Working now: how dates and times are written; the engine, language and other options Capture starts with, either the last ones used or your own defaults; a default project; transcript text size, font and width; the speed a transcript opens at; how far J and L skip; whether the text follows the audio; key terms filled in for every upload and recording; choosing and testing the microphone; the theme; a password reset link; signing out. Privacy says where audio goes and how long each engine keeps it.
- Marked "Coming soon": changing your name or email, connected Google and Microsoft accounts, two-step verification, other sessions, deleting your account, notifications and exporting your data.
- Settings are kept in one browser, separately for each account; the theme, the microphone and the options Capture last used are shared by everyone who uses it, so another account can start with your engine and language. They don't follow you to another computer yet.
- The editor's shortcuts no longer reach the player while a dialog is open.

## [2026-12-25] - Meeting dates

- Every transcript has a meeting date, shown under its title in the editor. Click it to change it, or to go back to the day the transcript was added. Undo works on it.
- A recording is dated the day it started, even if it is saved days later. A file starts with the day it was added.
- Exports and their file names use the meeting date. Lists stay newest added first.
- New transcripts keep whether they were recorded in the app or uploaded. Earlier ones stay unmarked.

## [2026-12-25] - No copy left at the engine after a retry

- Trying a failed transcription again can reuse the result Soniox or AssemblyAI already had. Their copy then stayed there for up to 30 days. It is now deleted within about an hour of the retry, like the copies of any other failed attempt.
- Copies left by earlier retries go when their transcript is deleted, or when the engine drops them.

## [2026-12-25] - Browser journeys in Safari's engine, and a full run on request

- `npm run e2e:safari` runs every journey but recording and playing the audio in WebKit. It found one fault: an empty page's drawing that didn't load threw an error nothing caught. Those two still have to be tried in Safari by hand.
- The slow tests no longer run every night. The full run starts from GitHub's Actions tab, or with the label `full run` on a pull request. The checks on pull requests no longer repeat after the merge, and no job takes more than five minutes.

## [2026-12-24] - Fixes and stronger tests from an outside review

- On a busy computer, the first digits of an emailed code could be lost while typing. The boxes now take every digit, and the first is ready to type in.
- The speaker picker, opened again straight after choosing someone, no longer closes itself.
- New checks: one account can't read another's audio, a recording's sound is whole and in order, mixing keeps both voices, every background job is served, sign-in cookies survive the trip to Google, and media links last long enough.
- A failed browser test now says what became of its transcriptions. Database tests that can't run in CI fail instead of being skipped.
- Each planted break's test must pass before the break counts. Nine more breaks; one repeated test removed.

## [2026-12-24] - Fixes from exploring the app by hand

- An empty file is refused as soon as it is chosen. It used to upload, then fail almost two minutes later with "Please try again".
- A long name in the Transcripts list no longer runs over the buttons beside it; on a narrow screen they go underneath.
- Typing only spaces in the editor's search no longer says "Searching..." for ever, and a title that is only an emoji exports as "Transcript" instead of an invisible name.
- The test for a result sent twice now proves the repeat was handled before checking that an edit survived it. Three more planted breaks.

## [2026-12-24] - Hidden page errors fail the browser tests

- The editor's date is now worked out in the reader's time zone after loading. Away from the server's zone, opening a transcript could throw a hidden React error and redraw the page.
- Every browser journey now fails if the page throws an error nobody catches, which is how that was found.
- The nightly planted breaks run as three jobs, since one could outlast its time limit.

## [2026-12-24] - Library and speaker journeys

- Renaming a project, or moving a transcript, that another tab has deleted now says it no longer exists. It used to say "Something went wrong. Please try again."
- A project delete whose answer is lost is tested to finish on a second try. Each night, browser tests also check that open lists follow another tab, that a named speaker reaches every export and transcript, and playback and waveform retry.
- Six more planted breaks.

## [2026-12-24] - Exports dated where you are, and sign-in journeys

- Dates in an export and its file name are now in the person's own time zone. They were in the server's, so a late meeting could carry the wrong day.
- Browser tests now open all four export formats and check every word is there, and cover Google, Microsoft, a forgotten password and several first sign-ins at once.
- Each night they also cover emailed codes, a session that ends with unsaved text, and exporting while a save fails. Seven more planted breaks.

## [2026-12-24] - More transcription and upload journeys

- Browser-stack tests now cover an engine's answer coming twice, too early, forged, or never, and one whose callback was lost. Each night, Soniox and AssemblyAI each make a transcript and have their copy deleted.
- Uploads: one sent twice makes one transcript, and the app and database agree on key-term limits. Each night, a 14 MB upload breaks off and carries on, and another is cancelled halfway.
- Nine more planted breaks.

## [2026-12-24] - More editor journeys

- Each night, browser tests split, replace, undo and redo, type while offline, edit from a tab left behind, and search and play a half-hour transcript.
- Copying unsaved text, Match Case and the Space shortcut now have tests, and three more planted breaks prove theirs.
- The test that counts how often the editor redraws no longer fails when the computer is busy.

## [2026-12-24] - More recording journeys

- Each night, browser tests pause a recording and move between pages, unplug the microphone, and check that one person's saved recording is never offered to the next person to sign in on the same computer.
- Three more planted breaks: the Pause button, the clock while paused, and Retry upload.

## [2026-12-24] - Vitest replaces Jest

- All 3,688 tests moved to Vitest in one go, and Jest is gone. With the same faults planted under both, the same tests failed.
- The app no longer saves faster when it notices it is being tested; the tests set that themselves.
- Real client names and upload titles are out of the test files.

## [2026-12-24] - Browser journeys

- `npm run e2e` tests the app in a real browser with a local database, Inngest and stand-ins for WorkOS and the engines: signing in, uploading, recording, crash recovery, editing, exporting, deleting, organising and restarting a failed transcription.
- Together with the recording tests they catch all seven breaks that used to pass every test.
- Removed the old end-to-end script, which called the real Deepgram.
- Limit: Chromium only, and the stand-ins can't show that the real engines still behave as they do.

## [2026-12-24] - Checks on every pull request

- Types, lint, all tests and the database tests run on every pull request.
- New tests cover releasing the recording lock, saving audio every second, and the warning before closing the tab. `npm run test:breaks` breaks each of those on purpose to prove its test notices.
- Four test files that could not catch anything are gone.

## [2026-12-24] - Finding out why a transcription never came back

- `scripts/why-transcription.ts` puts a job beside what Deepgram, Soniox or AssemblyAI says of it, including whether its callback reached us, and gives the reason in one line. It works on the local and the hosted database, and only reads.
- When a callback fails in our own code, the reason is saved with the other failures instead of only being in the server's log.
- Limits: Deepgram's side needs a key with `usage:read`. AssemblyAI says what we answered only once it has given up on a callback. When the database is what failed, only the server's log has the reason.

## [2026-12-24] - Safer return after sign-in

- The page someone returns to after signing in is checked again once its path is resolved, so it is always a page of this app.

## [2026-12-24] - Typing with the Speakers panel open

- Typing no longer redraws the whole open Speakers panel on every key press, only the excerpt it shows.

## [2026-12-24] - Line breaks and page tops

- A line break added with Shift+Enter shows when reading the transcript, not only while editing and in exports.
- A page opened after scrolling down another starts at its top, with its heading in view.

## [2026-12-24] - Retry for waveforms

- Opening a transcript whose waveform failed, or whose waveform file is gone, tries it again. A retry arrow above the audio bar spins meanwhile and turns red if it fails; press it to try again. It used to show only a grey bar. Retrying never runs or pays for a new transcription.
- The editor waits up to 15 minutes for a waveform instead of 2.
- Limit: opening shares the three automatic retries with the hourly ones, and a press of the arrow counts as one too. After three, only the arrow tries again.

## [2026-12-24] - Engineering setup

- The guide for copying hosted data to a local database copies only the app's own tables, keeps the dump where Git ignores it, undoes a failed import and ends by deleting the file. Git also ignores the transcripts a test script writes.
- The local start script suggests applying migrations, not resetting the database.
- In tests, a database query nobody stubbed is refused with an error that names it, instead of being missing.
- The Docker image installs exactly the locked packages, and `.nvmrc` and the Node types match Node 24.
- `PRD.md` holds product requirements only, and matches what is built.

## [2026-12-24] - Transcription follow-ups

- A result now survives an outage of about 40 minutes on our side. Trying a failed transcript again uses the result we, Soniox or AssemblyAI already have, instead of paying for a new one.
- A file with several sound tracks is made into one small track. Apple's spatial track is ignored, tracks labelled with different languages use the main one, and any others are mixed.
- Deleting a transcript also deletes any copy Soniox or AssemblyAI still holds, tried again every hour until they confirm it. Before, a copy left by a failed attempt stayed there for up to 30 days.
- The message about key terms appears only when the engine refused them, not for any error that mentions a limit.
- A waveform that failed is tried again after 1, 6 and 24 hours, and long recordings get more time.
- Recordings with more than one sound track, such as Apple's spatial audio, now get their waveform.
- The app needs two migrations, applied before it starts. They queue nothing for transcripts deleted earlier.
- Limits: a new attempt pays again if the engine is still working on the old one. Deepgram keeps no copy to fall back on.

## [2026-12-24] - App frame and library fixes

- The Library and Transcripts pages say so when your lists can't be loaded, and offer Try again. They used to look empty.
- Line breaks typed in a transcript are kept in the Word export.
- The sidebar tells screen readers which page you are on, the Library has a main heading, and the sidebar shows the right row while the page loads.
- Ticking a box in Add Transcripts redraws one row, not the whole list.
- The browser is told never to run plugins or let another site frame the app (a first, small content security policy).
- Left for later: the full security policy (#195), the header search box (#196), the rest of the colour clean-up (#197, #198) and focus after dialogs close (#199).

## [2026-12-24] - Sign-in fixes

- When the sign-in provider is slow to confirm an open session, pages show "trying again" after 8 seconds. They could hang for about 4 minutes.
- A second sign-in tab works after signing in on another one, where it used to say it couldn't reach the server.
- A password reset email that WorkOS refuses to send is logged (unless the address has no account), and the message no longer claims it was sent.
- Limits: signing in, codes and password resets still use WorkOS's own, longer time limits.

## [2026-12-24] - Database follow-ups

- Saving a transcript no longer takes the account-wide speaker lock, so a long save doesn't itself hold up speaker changes, splits and merges in your other transcripts. A speaker change on the transcript being saved still can, for up to 8 seconds; the editor offers none until it is completed.
- Trying again after the connection drops no longer adds a person twice. Repeating a colour or organisation change that had already worked counts as success, not a conflict.
- Records of pipeline trouble are deleted after 30 days. Until now they stayed for good, even after their transcript was deleted.
- `jobs.inngest_event_id` is now `engine_request_id`, and unique; `jobs.type` is gone. The app needs these migrations: finish running jobs and stop the app and Inngest before applying them.
- The database tests fail if a table has no row security or can be reached without signing in.
- Limit: nothing caps how much one account can store yet (issue #177).

## [2026-12-24] - Editor and recording fixes

- An unsaved recording kept on the device is offered however old it is. It used to be deleted after 7 days without a word.
- The transcript's text shows even when its audio can't be loaded. Each has its own message and Retry, and Play works as soon as the audio arrives.
- Opening a transcript that was deleted, or isn't yours, says "Transcript not found".
- A failed upload no longer shows browser or server error text.
- An open Speakers panel no longer redraws all through playback, and the speaker picker explains how to split a segment.
- Limits: not tried in Safari or on iPhone, or with a recording of several hours.

## [2026-12-23] - Development tools tidy-up

- `./dev.sh stop` and `restart` no longer force-kill Docker or a browser with the app open. If the Docker stack is running they leave it alone, and `start` and `restart` say to stop it first.
- `./dev.sh` and the Docker stack run the same Inngest version, 1.59.0.
- The webhook health check reports a Deepgram key only when transcription can use it (`DG_API_KEY` is gone).
- Removed the Soniox proof of concept; `Olivetti.html` moved to `.docs/archive/`.

## [2026-12-23] - Faster first visits

- Local development: the first visit to each page takes 0.2–1 second instead of 1–9. The dev server uses Turbopack and compiles the app's pages in the background when it starts, in about 7 seconds.
- Production: moving to People, or opening a person after hovering over them, shows the page about 0.2 seconds sooner on a simulated 80 ms connection. What is on it (the list, a person's transcripts) still loads after the click.
- Library, Projects and People in the sidebar are links, so they can be opened in a new tab.
- Limits: in development, a page's first visit is still a little slower than its next. In production, opening the app for the first time is as fast as before: only moving around in it changed.

## [2026-12-23] - Light-theme contrast

- Secondary text in the light theme (dates, times, counts, hints, placeholders) is one darker grey that passes 4.5:1, instead of a dozen fainter ones.
- The smallest text is 11px, in both themes. The dark theme's colours are unchanged.
- Left for later: the header search box, and blue text in the dark theme.

## [2026-12-23] - Crash and export fixes

- A page that crashes keeps the sidebar, the header and a recording's controls on screen. "Try again" on every error page now fetches the data again.
- Export saves the editor's waiting edits first. If some can't be saved within 8 seconds, it says so and offers "Export anyway".
- A title that couldn't be saved counts as unsaved work: export warns, and leaving the editor asks first.
- VTT captions are no longer cut short by a blank line or `-->` in the text.
- The Find & Replace button shows Ctrl+F outside Apple devices.
- Limits: an edit dropped because the segment changed in another tab is reported by its own message, not by the export dialog.

## [2026-12-23] - Sign-in clean-up

- Coming back after a break no longer signs you out a few minutes later: the proxy was dropping the renewed session cookie.
- When a session ends, open tabs show "You're signed out" where they are, instead of leaving for the sign-in page. Unsaved text can be copied and a recording stopped and kept.
- A page that can't confirm who is signed in says so after 20 seconds, offers Reload, and keeps trying.
- Every page needs a sign-in unless it is listed, so a new page can't be left open by mistake.
- A sign-in attempt too big for a cookie shows the usual error at once, instead of failing later.
- Only the delete routes renew the session while they work; the others no longer wait for WorkOS.
- Signing in again from the recording page shows the recovered recording on its own, without the capture window saying "Recording session not found" over it.
- Limits: during a WorkOS outage, moving to another page still loads the "trying again" page; the browser asks first if there is work to lose.

## [2026-12-23] - Transcription pipeline clean-up

- A failed transcript always says why in our own words. The cause is kept for us, and `scripts/list-failures.ts` lists it.
- A job is no longer failed at 45 minutes if its result can still be had: a stored result is processed, a missed Soniox or AssemblyAI callback is made up for, and an engine still working is waited for, up to 3 hours.
- A failure only ever touches the job it belongs to. Once a job has its result, only failing to process that result can fail it, and the file is kept.
- Calls to the engines have time limits, and a long transcript is saved with a request about half the size.
- Engine results are taken in without receipts; checks in each write do their job. `core/` holds no database or network code, and lint keeps it so.
- Migration `20261223000001_drop_webhook_receipts.sql` drops `webhook_receipts`. Code from before this needs the table, so deploy this code first.
- Limits: Deepgram still fails on recordings of about 2.5 hours or more (#176). Nothing limits one person's use yet (#177).

## [2026-12-22] - Library, projects, people and tags clean-up

- Long lists stay quick: a reload draws only the rows that changed. Ages such as "5m ago" and the greeting follow the clock.
- A large project is deleted a few transcripts at a time, over several requests if needed, so it is much less likely to time out. If it stops partway, Retry carries on from there.
- Adding hundreds of transcripts to a project at once works, and tags load in one request.
- Unfiled can be filtered by tag. A refused transcript delete says why, and a failed transcript's reason has its own Retry.
- One dialog for every name, one transcript section, one module for deletes and one set of database error helpers.
- Migration `20261222000007_library_functions.sql` adds three functions and changes no rows. It must reach a database before this code does.
- Limits: tags still don't cross tabs. A file landing just as a project delete is cut off is left to `scripts/cleanup-orphaned-media.mjs`. After most dialogs close, keyboard focus doesn't return to the button that opened them.

## [2026-12-22] - Security updates

- Next.js 16.5.3 and Inngest 4.28.1, plus fixed versions of the packages under them. `npm audit --omit=dev` finds nothing.
- Local Docker setup: engines fetch media through a rewrite that forwards signed links to local Storage. The `media-proxy` route and `MEDIA_PROXY_SECRET` are gone.
- Limits: 22 audit entries remain, all in Jest and its helpers, which have no safe fix yet.

## [2026-12-22] - Data layer: schema, guarantees, reads and live updates

- One baseline migration replaces the first 47. Supabase clients and database calls are typed from the schema, and `npm run test:db` / `test:db:clean` test the database itself.
- The database, not only the app, now enforces how media is linked and where uploads may go, and lets the browser change segment text and titles only through guarded functions. Key terms are saved with their transcript; the `watchlist` table is gone.
- The editor opens as fast in a large library as in a small one. A 10-hour transcript has time to save, and a delete waits for a save that is running.
- Other tabs follow every change to transcripts and projects through one private signal, catch up on reconnecting, and poll meanwhile.
- Fixed: a file of 6 MiB or less that the browser reported with the wrong type was refused by Storage.
- Limits: a tab stops following other changes while its own delete, move or rename waits for an answer that never comes; two windows side by side can miss a lost signal until the next change; tags still don't cross tabs. Deleting a project with many very long transcripts can still time out.

## [2026-12-20] - Recording reliability and resumable uploads

### Changed

- Recording warns before the selected engine's time limit and stops automatically with headroom for the final audio, alongside the existing upload-size stop. Time the computer spends asleep does not count. Sustained microphone mute shows a warning without automatically submitting a live track.
- Recording recovery validates the original account, upload intent, audio format and saved chunks before submission. Unsupported recovery data remains available for download/discard; incomplete audio is not silently substituted for a complete recording.
- Local recording cleanup releases foreground work after committed deletion progress or the existing quiet-cleanup deadline while accepted deletion continues. Microphone levels update independently of the capture dialog, and recording selectors avoid unrelated byte updates.
- Large uploads support same-page Retry from the accepted offset using the exact retained File and destination. Retry preserves transcript/intent/options; reconnect enables explicit Retry without automatically restarting work.
- Recording Cancel keeps the audio and submission for Retry. File controls distinguish safe cancellation/abandonment from small PUT, link and start phases that must settle. Uncertain create/link/start responses reconcile with the original submission and show distinct saved-media outcomes.

### Verification and limits

- Full Jest passed 238 suites / 3,382 tests / seven snapshots, alongside typecheck, lint and an isolated production build. Chrome regressions, a real hosted interrupted upload and scoped desktop Safari checks passed.
- Transfer resume does not survive page reload. Local recovery remains best effort; offline abandonment attempts cleanup once, and unknown create outcomes can leave empty rows. iPhone support and multi-hour recordings are not verified.

## [2026-11-09] - Transcript editor performance and recovery

### Changed

- Find displays a continuous virtualised list of results. Replace All batches the text changes, save acknowledgements and expiry of the Saved labels. Cards keep their render state when unrelated text, playback or scroll state changes.
- Typing stays responsive with a Find search kept open: matches are recounted only for the segment that changed, and kept highlights update at lower priority than the keystroke.
- The editor uses one source for committed text and keeps unfinished input-method composition in the textarea. Text input and speaker picker interactions have their own components or hooks.
- Initial metadata arrives alongside transcript data, and word responses omit repeated fields. Focus refresh and save repair reconcile against a single segment snapshot.

### Fixed

- Find and Replace use ranges in the original text when case folding changes its length. Whole Word handles supplementary Unicode letters and invisible joiners, and Find results never cut such a letter in half at their edges.
- Audio recovery caps automatic URL refreshes and offers Retry after failure. Playback keeps the latest seek during recovery, whether it came from a word, a segment, the scrubber or the ±5 s buttons.
- If another tab changes a segment while you are editing it, the editor displays the saved version and offers to copy your local draft. The recovery notice stays available until dismissed and protects against accidental page reload or close while open.

### Verification

- The final production build's median first-card times were 173 ms for the 2-hour fixture and 360 ms for the 10-hour fixture. The original baseline measured 186 ms and 338 ms respectively. Word responses transferred about 26% less data on both fixtures. See the integration benchmark and checks.
- Migration `20261108000000_editor_segment_snapshot.sql` is required for focus refresh and repair. It adds one read-only function and changes no rows. It was exercised on the local Supabase stack, rehearsed on hosted Supabase in a rolled-back transaction, and pushed to hosted on 2026-11-09 after that day's backup.

## [2026-11-03] - Late segment saves refused

### Fixed

- A late duplicate run of the transcription pipeline can no longer replace a finished transcript's segments. Saving deletes every segment and writes the engine's result again, and nothing checked whether the transcript had finished since; a duplicate run that read its job before completion could reach its save after the user had edited, silently reverting text fixes, splits and per-segment speaker changes and giving every segment a new id. `save_transcript_segments` now names its job (`p_job_id`) and is refused (`SP005`) once the transcript is `completed`, or unless that job is the transcript's and still `processing`. Both are checked under the transcript row lock the save already took, so a completion that committed first is always seen and one in flight waits for the save; the job itself is not locked, since that would deadlock with a transcript delete (transcript, then its jobs) or with completion (job, then transcript). The handler then skips without sending `transcription/completed`. A future re-transcription, as a new job, saves as usual; leftovers of the old job are refused. `transcription/webhook` is now sent with the id `transcription-webhook:<jobId>`, so Inngest drops a resend after a lost answer.
- Migration `20261103000000_segment_save_guard.sql` replaces the two-argument function, keeping it service-role only. It rewrites no existing rows.

### Verification

- `__tests__/transcriptionWebhookReplay.test.ts` reproduced the bug before the fix (a resent event without an id; a duplicate with a memoised `processing` read reaching the save on a completed job) and now shows the late save refused with nothing completed, the running attempt saving, and other save errors still retried. All 228 Jest suites / 2,946 tests and 7 snapshots pass (the Deepgram baseline is unchanged); typecheck and lint (0 errors / 58 warnings) pass.
- On the local database: `scripts/smoke-test-segment-save-guard.sql` (the reproduction, now refused, with the editor's edit and segment ids kept; re-saves while processing; wrong, unknown and old jobs refused) and `scripts/concurrency-test-segment-save.sh` (completion first, save first, two overlapping saves, an old job against a new attempt, a delete before and after a save) pass. Without the transcript lock the late save gets through, and with the job locked first a delete deadlocks: the race test catches both. `smoke-test-speakers.sql` is updated and passes. Not yet run end to end in the app, and the hosted migration is not pushed.

## [2026-11-02] - Recording retry after a lost link

### Fixed

- **Retry upload** now saves a stopped recording whose upload landed but whose link to the transcript was lost, and whose follow-up check failed too. Each retry reused the same transcript and file path, and storage refused to replace the file ("The resource already exists"), so only a page reload could save it. An upload that carries a recording's upload intent now replaces the file an earlier attempt left; the separate `allowUpsert` switch that only recovery set is gone, so Retry and recovery follow one rule. Uploads without an intent (file uploads) still never overwrite. It is only reached while the transcript has no media linked, inside that transcript's own folder.

### Verification

- New regression test `__tests__/recording/retryAfterAmbiguousLink.test.ts` runs the real session and upload against a fake server whose storage refuses to overwrite: before the fix three Retry presses each failed, now the first submits; a reload/recovery save still works. All 227 Jest suites / 2,941 tests and 7 snapshots pass; typecheck and lint (0 errors / 58 warnings) pass.
- In Chrome on the host dev server (hosted Supabase), with the browser's `/rest/v1/transcripts` requests failed by a page-level stub: before the fix every Retry got a 400 from storage on the same path; after it, one Retry linked the file and started transcription. The `media` bucket's own-folder INSERT/SELECT/UPDATE policies cover the overwrite.

## [2026-11-02] - iron-session 9

### Changed

- Updated the app's `iron-session` from 8.0.4 to 9.0.1 and its sealing dependencies. AuthKit 4.6.2 retains its supported nested iron-session 8.0.4; no dependency override or application auth logic changed.
- Configured Jest to transform the new ESM sealing packages while preserving Next.js defaults. Tamper tests now corrupt the authenticated MAC rather than the unsigned version suffix; added coverage for the version marker and real v8/v9 seal compatibility in both directions.

### Verification

- All 226 Jest suites / 2,939 tests and 7 snapshots pass. Typecheck, production build, lint (0 errors / 58 warnings), dependency-tree checks, and `git diff --check` pass. Audit counts are unchanged, with 0 critical findings.
- Live staging checks pass for signup, verification delivery/resend and invalid/superseded codes, password sign-in, reset delivery and recovery, old-password/used-link rejection, session refresh, sign-out, protected-route blocking, and Google/Microsoft OAuth using the approved cached identities.
- Disposable account, app-user row, and mailbox removed; the protected account's 68 transcript ID/owner rows are unchanged. Its browser session was restored and the normal development server resumed.

## [2026-11-02] - WorkOS Node 12

### Changed

- Updated `@workos-inc/node` from 10.14.0 to 12.1.0. AuthKit 4.6.2 and iron-session 8.0.4 remain unchanged; no application auth logic or database permissions changed.
- Extended the real AuthKit/SDK contract probe with realistic user timestamps and two regression checks: reading an existing string-valued sealed session and refreshing through SDK 12 both return valid `Date` values.

### Verification

- All 226 Jest suites / 2,937 tests and 7 snapshots pass. Typecheck, production build, full lint (0 errors / 58 warnings), targeted lint, dependency-tree checks, and `git diff --check` pass. The audit remains at 0 critical findings.
- Live staging checks pass for signup, verification email delivery/resend, invalid and superseded codes, password sign-in failures, password reset email delivery, weak-password recovery, successful reset, old-password and used-link rejection, session refresh, sign-out, and protected-route blocking. Google and Microsoft OAuth returned to their requested destinations and correct accounts; Microsoft required a user-completed verification step.
- Disposable account, app-user row, and mailbox removed with exact-identity guards. The protected account's transcript IDs and ownership match the starting snapshot. Its browser session was restored, and the normal development server is running.
- Revoked refresh tokens are rejected; an already-issued JWT can remain accepted until expiry/renewal. The manually invoked AuthKit refresh action returned a terminal error, and subsequent session checks returned the browser to sign-in.

## [2026-11-02] - Compatible Dependency Updates

### Changed

- Updated 38 direct dependencies within their existing major versions, including React/React DOM 19.3.1, Radix components, Supabase JS 2.118.0, AuthKit 4.6.2, Inngest 4.26.2, DOCX 9.15.1, Jest/jsdom 30.5.2, and TypeScript 6.0.3. Preserved the existing exact/caret version policy and refreshed the lockfile.
- Declared JSZip 3.10.2 as a development dependency: the export tests import it directly, and DOCX no longer supplies it transitively. No application logic changed.
- Deferred WorkOS Node 12, iron-session 9, ESLint 10, and TypeScript 7. WorkOS Node is already current within 10.x; TypeScript uses the latest 6.x patch.

### Verification

- All 226 Jest suites / 2,935 tests and 7 snapshots pass in one full run. Typecheck and production build pass; lint reports 0 errors / 58 warnings.
- Production-browser smoke checks pass for email/password sign-in, library loading, capture dialog/project popover focus restoration, transcript playback, and authenticated DOCX export. The known hosted Supabase tag-table gap remains separate.
- npm audit still reports 0 critical findings and 7 affected production package entries; only the four deferred majors remain in `npm outdated`.

## [2026-11-02] - Security Dependency Updates

### Changed

- Updated Next.js and `eslint-config-next` from 16.3.1 to 16.4.4 and the app's Zod from 4.3.6 to 4.6.7. Refreshed compatible transitive dependencies, including Sharp 0.35.5, gRPC 1.14.7, `systeminformation` 5.33.19, `source-map-js` 1.2.2, and patched `brace-expansion` and `js-yaml` releases. Other direct dependency versions stay unchanged.
- Corrected the repository instructions to describe the installed Next.js version and TypeScript-compatible lint tooling.

### Verification

- Typecheck, production build, and lint pass (58 lint warnings, no errors). All 226 Jest suites / 2,935 tests and 7 snapshots pass across the full run and the auth outage suite's retry outside the sandbox. Browser checks pass for email/password sign-in, library loading, opening an existing transcript, and audio playback.
- npm audit reports no critical findings: affected package entries fell from 47 to 40 overall and from 13 to 7 excluding development dependencies. Remaining advisories concern Inngest's Zod 3 dependency and glob/minimatch chains, plus development-only `deepmerge`; compatible upstream fixes are not available.
- The browser check found missing tag tables on the configured hosted Supabase project (`PGRST205`). The existing tag migration has not been applied there as part of this update.

## [2026-11-02] - Transcript Tags

Transcripts can carry coloured tags, as in Notion: added from the editor or
any list row, shown as soft chips on every transcript list, and used to filter
the Transcripts page and project pages. Tags belong to transcripts only, not
projects, and use the people directory's colours.

### Added

- **Migration** `20261101000000_transcript_tags.sql` — `tags` (name unique per person ignoring case, 1–50 characters; colour from `speaker_palette()`), which goes only with its owner, and `transcript_tags`, whose links go with their transcript, tag or owner, so transcript and project deletes need no change. The browser can only read them. Every write is a `SECURITY DEFINER` function that recognises its own earlier success, so a resend after a lost answer is safe: `add_transcript_tag`, `remove_transcript_tag`, `create_transcript_tag`, `undo_created_tag`, `rename_tag`, `set_tag_color`, `delete_tag` and `merge_tags`. The client picks a new tag's id, and creating answers `own` (a resend found its tag), `adopted` (another tag already has the name and is used instead) or `created`. Functions lock tags in id order and then links, so racing creates, renames, deletes and merges either finish cleanly or refuse, and opposite merges can't deadlock.
- **Tag box** (`TagPicker`) — search, add, remove and Create (in the least-used colour), with keyboard control: arrows, Enter, Backspace on an empty field removes the last tag, and Escape closes one layer at a time. Each tag's ⋯ menu renames it inline (a name another tag has offers to merge them), changes its colour, says how many transcripts carry it, and deletes it after asking. Until tags have loaded it shows "Loading tags…", or "Couldn't load your tags." with Retry, and takes no changes.
- **Lists** — chips under each transcript (up to three, then "+N") in the Library, Transcripts, project and Unfiled lists, and Tags… in each row's ⋯ menu. The Transcripts page and project pages get a tag filter bar that works like the People organisation filter (any selected tag matches), with Rename, Change colour and Delete for a single selected tag.
- **Editor** — a tag row under the title. Adding, removing and creating tags are steps of the editor's undo/redo. Undoing a create deletes the new tag, unless another transcript uses it by then, when it only comes off this one and a toast says so. Redo recreates it under the same id, or uses a tag that has taken its name meanwhile. Renaming, recolouring, deleting and merging change every transcript, so they stay out of the history.
- **Tags store** — `TagsProvider` holds every tag and link for the app, with pending edits shown on top. A write's failure undoes only its own edit: a refusal drops it, a lost answer reloads what the database holds, and a write still out when the editor closes is settled by its own answer. A reload that started before a write was answered is thrown away and run again, so it can never hide that write.

### Changed

- **Shared with People** — the colour picker (`components/ColourPicker.tsx`), the filter chips (`FilterChips`), name matching (`core/names.ts`), the listbox keyboard (`useListboxKeys`), chip tints and least-used colour (`lib/speakers/palette.ts`) and the write error messages (`'tag'` subject) moved out of People so tags use the same pieces. People behaves as before.
- **Focus** — a popover opened from a menu item (the row's Tags…, the filter's Change colour…) gives focus back to the ⋯ button when closed with Escape, and leaves it where a click outside put it. Arrow keys in a listbox move at once after the list shrinks under the highlight.

### Tests

- 225 suites / 2,929 tests pass; `npm run typecheck`; lint has no errors. `scripts/smoke-test-tags.sql` covers every function with two accounts, and `scripts/concurrency-test-tags.sh` runs 9 two-connection races on the local database. `supabase db diff --local` finds no difference after applying every migration.

### Notes

- Checked in a real browser on the local stack: creating, filtering, editor create, undo (deletes) and redo, undo after another tab used the tag (kept, with the toast), merging by rename, deleting, light and dark, focus on close, and the arrow keys after a delete.
- Hosted: not pushed yet. Rehearsal, backup check and `db push` come next, with your go-ahead.

## [2026-10-31] - WorkOS Sign-in

Sign-in moves from Supabase Auth to **WorkOS AuthKit**, so business customers
can later sign their staff in with their company's own login (SSO). People
sign in on our own page, never WorkOS's hosted one. Supabase keeps the
database, files and live updates, and accepts WorkOS tokens as a third-party
auth provider. Every library stays personal, and every row, file and event
keeps our own user id.

### Added

- **Migration** `20261023120000_workos_auth.sql` — `app_users` maps one WorkOS user (`user_01…`) to one of our UUIDs and keeps nothing else (WorkOS owns the email). Existing accounts are copied in with their ids, unlinked. `public.current_user_id()` returns the signed-in person's UUID, or NULL; all 32 functions and 23 policies that used `auth.uid()` (public tables, the `media` and `waveforms` buckets, the private Projects v1 delete invalidations on `realtime.messages`) use it instead, and the migration refuses to apply while anything still uses `auth.uid()`. Owner foreign keys point at `app_users`.
- **Our own sign-in page** — `/auth`: email and password (sign in or create an account), Google and Microsoft, an emailed code when WorkOS asks for one (sign-up, an unconfirmed account, or a Radar challenge), and password resets through `/auth/reset-password`. Every success takes one path: `app_users` first (retried up to 3 times), then the session cookie, then a full load of `/auth/finish`, which checks the browser kept the cookie. WorkOS's own messages are never shown, since they include the email. Attempts in flight live in sealed, short-lived cookies, so WorkOS's pending tokens never reach the browser. Radar's browser signals go with every form; the Server Actions are rate-limited per IP.
- **One account per page** — the session cookie is shared by every tab, so another tab can sign out or sign in as someone else. A page now keeps the first account it resolves for its whole life. A readable `olivetti-account` cookie (our UUID, or `none`) is written with the session; when it changes, the page stops for good: no more tokens, Realtime disconnected, playback paused, and the app shell unmounted. `AccountChangedScreen` then offers the editor's unsaved text, Stop for a running recording, and the stopped recording as a file on a device that can't keep it. Its button follows the cookie at the click, so a stale screen never signs out an account that signed in since. The cookie lasts 400 days whatever `WORKOS_COOKIE_MAX_AGE` says, so it outlasts the session, and it is renewed only alongside a real session renewal (in the proxy when AuthKit writes a new session cookie, and in route handlers' own renewals). A request that didn't renew the session never rewrites it, so a delayed response can't write an old account over a newer sign-in or sign-out.
- **Sign-out** — `POST /auth/sign-out`, a plain form post from same-origin pages only (others get 403), answered with 303 to AuthKit's logout. It is blocked while a recording runs in this tab or another.
- **WorkOS outages are not sign-outs** — when a session cookie came in and AuthKit found no user but kept the cookie, the proxy answers 503 instead of sending anyone to sign in: a plain failure for Server Actions, `{ code: 'AUTH_UNAVAILABLE' }` for `/api/*`, and a self-reloading page for page loads. `__tests__/authkitOutageContract.test.ts` runs the installed AuthKit to keep that true across upgrades.
- **Account-bound writes** — the four mutation routes (transcript create, start and delete, project delete) require `x-expected-user-id` to match the signed-in person and answer `409 ACCOUNT_CHANGED` otherwise; the browser sends them through `accountBoundFetch`. Capture and recordings keep the owner they started with.
- **Sanitized auth diagnostics** — auth failures log a category, elapsed time and a correlation id, never SDK messages or payloads.

### Changed

- **Proxy** — runs AuthKit on every request except `/api/inngest` and `/api/webhooks/*`, whose handlers authenticate callbacks themselves. Signed-out visitors on app pages go to `/auth?next=<path>`; a Server Action from a page whose session ended elsewhere gets a full-page redirect.
- **Supabase clients** — the browser client is one shared client signed with the AuthKit token; the server client is signed with `withAuth()`'s token, and route handlers renew it on time during long work. `@supabase/ssr`, the Supabase Auth UI and `infra/supabase/cookie.ts` are gone.
- **Prerendering** — the root layout reads no session, so pages prerender again. `AuthProvider` holds Supabase requests until AuthKit knows the user, and a "no user" counts only once a session read that reports failures confirms it, so a failed check shows an error with Try again, never an empty library.
- **Editor** — the playback position and the reader's own scrolling survive re-renders.
- **Fixtures** — `seed.sql` seeds the documented test account by its WorkOS subject; the SQL and concurrency smoke scripts use `app_users` rows. The speakers, people directory and people editor scripts now pass again, with checks for stale revisions and missing ids.

### Removed

- `scripts/smoke-test-waveform-trigger.ts`, which tested a trigger that server-owned writes had already replaced; `TEST_EMAIL` / `TEST_PASSWORD`.

### Tests

- 218 suites / 2,833 tests pass; `npm run typecheck`; lint clean on the changed files. All eight SQL smoke scripts pass against local Supabase.

### Notes

- Checked in a real browser on the local stack against WorkOS staging: sign-in and sign-out, the Library, editor, export, live updates past the 5-minute token lifetime, company SSO with WorkOS's test organization, a cross-tab sign-out (the other tab freezes and offers its draft), sign-out refused while another tab records, and a controlled WorkOS outage: the editor kept its unsaved edit and saved it once WorkOS was back, with no sign-in.
- Checked with two disposable accounts and real WorkOS sign-ins: switching A to B froze A's editor, paused playback, preserved its unsaved text and leave-page warning, blocked a stale project write, and kept A's transcript inaccessible to B. With IndexedDB disabled, Chrome's real MediaRecorder captured generated audio; the freeze screen's download saved a file whose hash matched the finalized recording, and the saved file decoded and played successfully. The transcript-owning account was untouched and disposable fixture data was cleaned up.
- Not yet checked: recording through a physical microphone, Safari/mobile, and hosted HTTPS. The immediate-submit background-tab case used controlled document visibility.
- Hosted: not pushed. The migration, linking your existing account by its UUID before its first WorkOS sign-in, and the check happen together in one maintenance window.

## [2026-10-23] - People Loading State

The People page now loads in the shape it ends up in, so the list no longer
drops by about 300px when the directory arrives.

### Changed

- **People skeleton** — `PeopleListSkeleton` (in `PeopleListView.tsx`, also the Suspense fallback in `PeopleShell.tsx`) replaces the project-row `ProjectListSkeleton`. It shows the real "People" heading, a placeholder the height of the search box and the sort toggle, one non-wrapping row of organisation chips, and six `PersonRowSkeleton` rows. `PersonRowSkeleton` shares `PersonRow`'s layout class and line heights, so rows arrive without moving or resizing, on phone widths too.

### Tests

- **Frontend** — `peopleListView.ui.test.tsx` waits for the skeleton to go instead of for the heading (which the skeleton now shows), and checks the loading state. `197` suites / `2,513` tests passing; `npm run typecheck`; lint clean on the changed files.

### Notes

- A directory whose organisation chips wrap onto two rows still drops by about 40px, and one with no organisations moves up a little: the skeleton reserves one chip row.
- Layout shift not measured in the browser yet: the dev server was on the hosted project and the browser pane was signed out.

## [2026-10-22] - AssemblyAI Engine

Each transcript can now also be made with **AssemblyAI Universal-3.5 Pro**, on
AssemblyAI's EU servers, beside Deepgram Nova-3 and Soniox v5. Engines can now
differ by language in what they offer, key terms are limited to six words, and
Deepgram's callbacks are checked the way Deepgram documents today, so one sent
without its old header is no longer lost.

### Added

- **AssemblyAI** — `infra/assemblyai` starts a transcript from our signed URL with `speech_models: ["universal-3-5-pro", "universal-2"]` (Russian falls back to Universal-2), speakers, filler words, profanity masking where the transcript records it, and key terms (`keyterms_prompt`). Mixed languages listen for our nine other than Russian: with Russian in the list AssemblyAI moves the whole file to Universal-2, which drops every other language. Its callback brings only `{ transcript_id, status }`; `POST /api/webhooks/assemblyai` checks our secret and passes it to Inngest, and `handle-assemblyai-callback` fetches the transcript, stores it exactly as returned, confirms the handoff, and only then deletes it at AssemblyAI (kept 30 days otherwise). AssemblyAI's 400 "not found" on delete counts as deleted.
- **AssemblyAI words** — `core/transcription/engines/assemblyai-words.ts` turns speakers A, B… into 0, 1… and reads where each word sits against the one before from AssemblyAI's own text, so Japanese pieces (こ / ん / にちは。) rejoin with no spaces while Japanese inside English keeps the spaces around it. Real AssemblyAI answers in `__tests__/fixtures/assemblyai/` (English, Japanese, mixed scripts, Russian, speakers off, an error) each write back out to exactly AssemblyAI's text.
- **The model that made it** — `transcripts.engine_model` records the model an engine reports having used, written by the pipeline before the segments (a failed write retries the step) and never by the browser. The editor header names it: "ASSEMBLYAI UNIVERSAL-2" on a Russian transcript, "ASSEMBLYAI UNIVERSAL-3.5 PRO" otherwise.
- **Migration** `20261023000000_assemblyai_engine.sql` — AssemblyAI as an engine; its filler words always recorded kept (`IS TRUE`, so neither false nor NULL); profanity masking refused for AssemblyAI in Russian; `engine_model` with no client INSERT or UPDATE grant.

### Changed

- **Per-language options** — `core/transcription/engines/capabilities.ts` now says, per engine and language, where keeping "um"/"uh" is a choice, where an engine keeps them whatever it is asked, and where it can mask profanity. AssemblyAI keeps filler words in every language (checked live in all ten), so its switch shows on and greyed out, "Always kept with AssemblyAI"; Russian greys out profanity masking, "Not available with AssemblyAI". `storedFillerWords` and `storedProfanityMasking` record what the engine will really do. Deepgram and Soniox behave as before.
- **Key terms, six words at most** — for every engine, checked by one `KeyTermSchema` in the key-terms field (upload and recording) and the create route; the field also refuses a term over 100 characters instead of leaving it to the server.
- **One handler for fetched results** — Soniox and AssemblyAI share `lib/inngest/fetching-engine-callback.ts`. Soniox keeps its function id, step ids and saved step results (pinned by Inngest's step hashes in `sonioxCallbackSteps.test.ts`, which pass against the old and new handler). The storing step now reads our records again, so a retry after our copy was stored resumes from it instead of fetching from the engine, which Soniox could not do before.
- **Deepgram callbacks authenticated with Basic Auth** — The route accepted a callback only with a `dg-token` header, Deepgram's documented check when it was built. Deepgram now recommends Basic Auth in the callback URL and does not send `dg-token` on every callback: on 22 Oct one job called back without it on all ten tries and its transcript was lost at the timeout. The callback URL now carries `deepgram:<DEEPGRAM_WEBHOOK_SECRET>@` (hex, so nothing needs encoding; plain http refused except on localhost), the route checks it strictly, and `dg-token` and `DEEPGRAM_API_KEY_IDENTIFIER` are gone. Deepgram error text that quotes the URL is logged and stored without the secret. `start-local.sh` generates the secret when it is missing or invalid.

### Tests

- **Frontend** — `197` suites / `2,510` tests passing; `npm run typecheck`; `npm run build`; lint (`0` errors / `58` existing warnings). `deepgramPipelineBaseline` and its snapshot unchanged.
- **Live, local Docker stack** — AssemblyAI uploads in English (two speakers, key terms, masking), Japanese (no spaces; click-to-seek to the exact stored time), Russian (Universal-2 recorded), mixed English and Spanish, English with Japanese inside, webm/Opus, a corrupt file, a transcript deleted while AssemblyAI was working, replays, and exports, split and undo. Interruptions: a held receipt, a retry finding our copy already stored (with AssemblyAI's copy deleted first, to prove nothing was fetched again), the handoff confirmation refused twice (AssemblyAI's copy kept until it succeeded), retries running out (copy never deleted), and a refused link for AssemblyAI and Soniox. Deepgram after the Basic Auth change: uploads and three real error callbacks accepted with Basic Auth; forged callbacks refused with nothing changed.
- **Database** — Migration applied locally; `supabase db diff` clean; CHECKs and grants checked as the `authenticated` role.

### Notes

- Before AssemblyAI works on hosted, push `20261023000000_assemblyai_engine.sql` to hosted Supabase (after checking backups). For a deployment, set `ASSEMBLYAI_API_KEY`, `ASSEMBLYAI_WEBHOOK_SECRET` and `DEEPGRAM_WEBHOOK_SECRET` (hex) before it goes live, and drop `DEEPGRAM_API_KEY_IDENTIFIER`.
- Provider behaviour noted, not changed: with Mixed languages, short Japanese inside English comes back in Latin letters; with auto-detection AssemblyAI's text can space out Japanese and split names ("Qu int essa"); English and Spanish voices mixed came back as one speaker; Russian can't be masked or mixed. Russian in mixed audio is a known gap to revisit.

## [2026-10-21] - Transcription Engine Choice

Each transcript can now be made with **Deepgram Nova-3** or **Soniox v5**,
chosen in the capture dialog for uploads and recordings alike. Behind it, the
pipeline no longer has Deepgram built into every stage: it talks to one small
engine contract, so a further engine is one folder and one route. Japanese and
Hindi are handled properly for both engines, and a Deepgram callback cut off
partway now recovers on its own.

### Added

- **Engine choice** — An **Engine** select leads the capture dialog's Advanced section, listed by brand name and remembered per browser with the other options. The closed row leads with it ("Soniox v5 · English · speakers on"). Soniox keeps no "um"/"uh" and masks no profanity, so with Soniox picked those switches are shown off and greyed out with "Not available with Soniox", keeping their settings for when Deepgram is picked again. The editor header names the engine after the date and duration ("OCT 19, 2026 • 00:00:21 • SONIOX V5").
- **Soniox v5 (`stt-async-v5`)** — `infra/soniox` starts a job from our signed URL. A single language is held strictly and mixed languages are identified; key terms go to Soniox's `context.terms`. The callback URL names the exact job attempt (`transcript_id`, `job_id`) and carries our secret. `POST /api/webhooks/soniox` checks the secret and passes the callback to Inngest. `handle-soniox-callback` reads our own records first (a replayed or late callback fetches nothing), fetches the result, stores `{ transcription, transcript }` the same way Deepgram's result is stored, confirms the handoff on its receipt, and only then deletes the job at Soniox, which otherwise keeps it for 30 days. A failed attempt's copy is kept there, retrievable; an orphaned start's is deleted.
- **`transcripts.engine`** — Which engine made the transcript, set with the other options and granted for INSERT only; every earlier transcript is truthfully `deepgram`. CHECKs refuse an unknown engine, and a Soniox transcript that records filler words or profanity masking as on (migrations `20261019000000_transcription_engine.sql`, `20261020000000_soniox_engine.sql`).
- **Engine contract** — `core/transcription/engines/types.ts` (an engine starts a job and turns its stored result into our words), the server-only registry `lib/transcription/engines.server.ts`, and `core/transcription/engines/capabilities.ts`, which says what each engine can do (languages, filler words, profanity masking, longest file) and is safe in the browser.
- **Five-hour limit** — Media preparation refuses a file longer than its engine takes, once it has measured it, with a plain message naming the engines that can take it ("Soniox v5 accepts audio up to 5 h; this file is 6 h 13 min. Upload it again and choose Deepgram Nova-3.").

### Changed

- **Deepgram behind the contract** — Deepgram's word handling moved out of the segment builder into `core/transcription/engines/deepgram-words.ts`. A frozen snapshot (`__tests__/deepgramPipelineBaseline.test.ts`), taken before anything moved, and 35 real stored Deepgram results show identical output.
- **Deepgram callbacks through Inngest** — On 20 Oct a Deepgram callback stopped after its result was stored and linked but before it was handed off. Its receipt's five-minute lease turned all of Deepgram's retries away, and the transcript timed out with a valid result stored. The webhook route now only stores the result at its exact job attempt's key and passes it on as `deepgram/callback`; it holds no receipt, so Deepgram's next retry simply redoes it. `handle-deepgram-callback` links and hands it off with Inngest's retries, waiting out a held lease however long Deepgram's own retries lasted. Deepgram's request names `job_id` and `user_id` in `extra`, so the old lookup by request id and the latest-active-job fallback are gone.
- **Exact job attempts** — `recordEngineResult` acts on one exact job attempt for both engines, and `persistWebhookFailure` does when given a `jobId`, with their checks repeated in the conditional write itself. A callback for a failed or different attempt is `stale` and changes nothing of ours. A refused link is retried after releasing the receipt; a receipt held by a killed attempt is waited out with a `RetryAfterError`; running out of retries fails the job only when nothing of the result reached us, and never deletes Soniox's copy.
- **Japanese and Hindi** — Words written without a space before them (Japanese) are marked `joinsPrevious`: by their missing leading space for Soniox, and from Deepgram's own transcript for Deepgram. Segment text keeps no spaces between them, and the editor matches such text character by character, joining each word's characters back into one token for click-to-seek, the playing-word highlight and splitting. Sentences also end at `。！？｡।॥`, so long Japanese and Hindi speech splits between sentences.
- **Wording** — The speaker popover's "Back to Deepgram's original assignment" now reads "Back to the original assignment"; comments that said "Deepgram" where they meant "the engine" say so.
- **Soniox POC** — `soniox-poc/` uses `stt-async-v5`, deletes its test data after each run, and has a Context box and an Audio events checkbox.

### Fixed

- **PostgREST v14** — An update filtered with `or` must also return the filtered column, so the guarded writes return `inngest_event_id`; the test database fake enforces the same rule.

### Tests

- **Frontend** — `192` suites / `2,396` tests passing; `npm run typecheck`; `npm run build`; lint (`0` errors / `58` existing warnings); `git diff --check`. Made-up Deepgram and Soniox fixtures, real Japanese answers from both engines (synthetic speech), and tests for every review finding that fail without their fix.
- **Live, local Docker stack** — Two independent runs of a 58-item list (one by Claude, one by Codex) passed with no app defects: both engines through uploads and recordings, speakers, languages, key terms, filler words and profanity masking (Deepgram), exports, delete, Japanese and Hindi, the corrupt-file error path, a real five-hour file refused, replays, orphaned starts, held leases, refused links, a worker killed mid-store, a transcript deleted while the engine was working, the timeout reaper on its real schedule, and the Deepgram callback recovering from being cut off at each point. Soniox's copy was gone after every run.
- **Database** — Migrations applied locally; `supabase db diff` clean; CHECKs and INSERT-only grants checked as the `authenticated` role.

### Notes

- Before deploying, push the transcription-options migration and both engine migrations to hosted Supabase (after checking backups), then set `SONIOX_API_KEY` and `SONIOX_WEBHOOK_SECRET` (and optionally `SONIOX_MODEL`) in Vercel. Without the migrations, creating a transcript fails on hosted; without the keys, Deepgram still works and choosing Soniox fails.
- Not exercised: the hosted project, Vercel's time limits, and retries running out during a long provider outage (covered by unit tests). After deploying, run one short Soniox upload on hosted and check its copy is deleted at Soniox.
- Provider behaviour noted, not changed: Soniox can still write "um"/"uh", and it acts on key terms for some words and not others.

## [2026-10-19] - Upload Progress

The capture dialog and recordings now show how far an upload has got, instead
of a spinner alone.

### Added

- **Progress bar** — While a file uploads, a thin bar fills along the top edge of the dialog's footer, and the hint beside it reads "48 of 182 MB" in place of "60-min file ≈ 5 min process". It stays full through "Starting transcription…" and goes once the upload ends, fails or is cancelled. Screen readers hear "48 of 182 MB uploaded". The count sits in the footer rather than by the file name because the drop zone dims while uploading. The count never reaches the shown total early: a 6.4 MB file shows as "6 MB", so the count stays at "5 of 6 MB" until the file is in (raised by CodeRabbit on #136).
- **Recording pill** — While a recording uploads, the header pill fills behind its text ("Uploading 41%"), then reads "Starting..." once the file is in. The fill is 15% trust-blue in light and 40% in dark, where 15% was barely visible.
- **Recording page** — The "Uploading…" spinner row becomes the same thin bar, with "Uploading… 12 of 29 MB" and then "Starting transcription…" under it. A retry whose file was already in has nothing to count and keeps the spinner.
- **`components/ui/progress.tsx`** — A Radix Progress wrapper in the style of the other `components/ui` primitives (`@radix-ui/react-progress` 1.1.16, the release built on the Radix internals already installed; newer ones were under two weeks old).

### Changed

- **Byte progress from the upload** — `transferToStorage` takes `onProgress(sent, total)`. Files over 6 MB (tus) report as they go and never go backwards: a resent chunk starts again from its offset, and the count holds until the resend passes it. Files of 6 MB or less (single PUT through supabase-js, which can't measure) report once, when the file is in. Nothing is reported after a cancel, including from a small file whose PUT finishes after it (raised by CodeRabbit on #136). The whole size is reported only once storage accepts the file: tus counts bytes sent, and a last chunk sent in full can still be refused and resent, so the count stops one byte short until `onSuccess` (raised by CodeRabbit; the bar keeps moving within chunks rather than jumping 6 MB at a time on `onChunkComplete`). `runCaptureUpload` passes it on as `onUploadBytes`, and `useCapture` keeps `{ sent, total }`.
- **Recording session** — The snapshot carries `uploadBytes`, set when the bytes start going up and cleared on leaving `uploading` (like `lastResumeAt` outside `recording`), so a late report from a finished or cancelled upload changes nothing. Small recordings behave as in the dialog: one report when the single PUT is done.
- **Shared pieces** — `UploadBytes` lives in `lib/capture/upload.ts`; `formatFileSize` and `formatUploadedBytes` moved from `components/CaptureModal/shared.ts` to `lib/utils.ts`.

### Tests

- **Frontend** — `179` suites / `2,219` tests passing; `npm run typecheck`; `npm run build`; lint (`0` errors / `58` existing warnings); `git diff --check`. New: progress forwarded and held still on a resend, once-only progress for small files, none after a failure or a cancel, the hook's count from zero to cleared, and the footer's bar, count and screen-reader text, the session's count (set, updated, cleared on error, ignored when late), and the pill's fill and the page's bar.
- **Browser** — On the local Docker stack, with storage uploads sent through a proxy limited to 1.5 MB/s, a 30 MB WAV counted from "0 of 30 MB" to "30 of 30 MB" over about 19 seconds in 67 steps, never backwards, and the bar went once the dialog closed. A recording of about 8 MB (fake microphone noise, bitrate raised for the test only, uploads at 300 KB/s) showed the pill counting 27% → 75% → "Starting..." in 16 steps and the page "2 of 8 MB" → "8 of 8 MB", then cleared on submit. Its last 2 MB chunk landed in one step (75% → 100%), most likely the test proxy's local buffering. The pill fill was checked in light and dark.

### Notes

- Saving a recovered recording from the recovery dialog still shows no progress; it uploads through its own path.

## [2026-10-19] - Transcription Options

The capture dialog now lets you choose how a transcript is made: its language,
whether speakers are told apart, whether "um" and "uh" stay, and whether
swearing is masked. It offers your last choice next time.

### Added

- **Advanced section** — Below Key terms, closed each time the dialog opens. Its row sums up the choice ("English · speakers on", "Spanish · speakers off · profanity masked"), and opening it brings it into view. It replaces the two "coming soon" fields (Language, Speaker Diarization). Upload and Record share it.
- **Language** — English, Spanish, French, German, Portuguese, Italian, Dutch, Japanese, Hindi, Russian, or Mixed languages (Deepgram's `multi`, for audio that switches between those ten). Key terms work in all of them.
- **Detect speakers** — Off, Deepgram is not asked to tell voices apart, and the transcript is saved with no speakers ("Unknown speaker" in the editor).
- **Keep filler words** — Keeps "um" and "uh". English only: for other languages the switch is off and says so, nothing is sent, and the transcript records them off (raised by CodeRabbit on #135).
- **Mask profanity** — Swear words come back as asterisks, in the text and its words.
- **Last choice remembered** — Per browser, like the microphone. It's saved only once a transcript is created or a recording starts, so a change you cancel, or an upload or recording that fails to start, is forgotten. It's read each time the dialog opens, so a choice made in another tab is picked up (raised by Codex).

### Changed

- **Dropdowns** — At least as wide as their field and never taller than the room on the side they open to; a long list scrolls instead of running off the window.
- **Results without speakers** — Deepgram leaves out the paragraph speaker when speaker detection is off. The webhook contract, and the segment builder and webhook types now derived from it, accept that.

### Database

- Migration `20261018000000_transcription_options` adds `language` (CHECK on the offered list), `detect_speakers`, `keep_filler_words` and `mask_profanity` to `transcripts`. They're granted for INSERT only, so the browser sets them when it creates a transcript and can never change them. A CHECK refuses filler words kept in any language but English. Recordings carry them through IndexedDB and recovery; the start route sends them with the job.
- Existing transcripts keep a true record: none ever sent a language (Deepgram used English), all detected speakers, and none masked profanity. Filler words were kept only from 2026-10-10 (`2834a9e`), so a completed transcript's `keep_filler_words` is NULL, meaning not recorded; ones not yet completed get `true`, which is what they'll get when they start. The backfill leaves `updated_at` alone.
- Applied locally only. Until it reaches hosted, creating a transcript with options fails there.

### Tests

- **Frontend** — `177` suites / `2,199` tests passing; `npm run typecheck`; `npm run build`; lint (`0` errors / `58` existing warnings); `git diff --check`. New: the Deepgram request per option, create and start carrying the options, media preparation forwarding them on its normal, skipped and fallback paths, an event sent before options existed getting the old behaviour, a speakerless result parsed and saved with no speakers, old saved recordings getting the defaults, recovery keeping the options, and the dialog (collapsed by default, summary, English-only filler words, locked while uploading, saved only on a real start, read on each opening).
- **SQL** — Locally, in a rolled-back transaction: a browser insert with options and one without, a language not offered refused, filler words kept outside English refused, every UPDATE of an option refused, and the backfill on rows in each state. `supabase db diff --local` finds no drift.
- **Browser** — On the local Docker stack, a spoken clip with "um", "uh" and a swear word, sent as English with speakers off, filler words off and profanity masked, came back as one Unknown-speaker segment with no fillers and the word as `****`. The dialog was checked in light and dark, and in a 420px-tall window.

### Notes

- A completed transcript's filler-word setting could be recovered later from its stored Deepgram response (one carrying the usage tag was made after the change). Nothing reads it today, so it's left NULL.

## [2026-10-18] - Project People Dialog

A project's header speaker faces now open a People dialog for the project and
every project nested in it: who speaks there, and in which transcripts.

### Added

- **People dialog** — The faces ("+N", "N speakers") in a project's header are now a button. The first screen lists the people, most transcripts first, then most talk time. Voices nobody has named sit in a folded "unnamed voices" section, and each row opens its transcript. Long lists (9 or more people) get a filter by name or organisation. A project with no speakers says "Nobody here yet".
- **Person screen** — Choosing someone slides to their transcripts in this folder, nested ones included, with their talk time. "Open in People" hands over to the People page without a fade or flash. Nothing in the dialog edits.
- **Back and Forward** — The dialog lives in the address (`?people`, `?people=<person-id>`), so browser Back steps person → list → closed, and a person's screen can be linked. Coming back from a transcript or the People page finds the dialog as it was left: screen, person, filter, unnamed-voices section and both scroll positions, saved per history entry in `sessionStorage`. A click on the faces always starts fresh. The steps use `history.pushState`/`replaceState` with only our own `{ projectPeople }` state, since passing Next's internal fields back makes it skip its `useSearchParams` sync.

### Changed

- **Header count** — The project header now counts the whole folder, sub-projects included, matching the dialog: each named person once plus each unnamed voice. It used to count only the project's direct transcripts.
- **Header on narrow screens** — On phones the faces now sit beneath the counts instead of hiding, since they are the only way into the dialog. Below a 448px row they always take that line, loading or not, so the card doesn't grow when they arrive.
- **Shared People pieces** — `PersonRow`, `PersonHeading` (with a new `PersonHeadingSkeleton`) and `AppearanceList` are shared by the People page, the People dialog and this one. The People dialog now opens at once with placeholders while it loads.
- **People list behind a dialog** — While a person dialog is open over the People list, the list is `inert` and hidden from assistive tech. Radix leaves `aria-live` regions exposed, so it wasn't before.

### Fixed

- **Double steps back** — ← and × ask the browser to go back, which it reports about 50ms later. A second press in that gap (× then Esc, a double click, a held arrow key) went back again, past the list or off the project page. Presses are now ignored while a step back is under way, for at most a second. Raised by CodeRabbit on #134.

### Database

- Migration `20261017000000_project_people` adds `project_people(p_project_id)`: `SECURITY DEFINER`, filtered by `auth.uid()`, and refusing (`SP001`) a project that isn't the caller's or is being deleted. It returns the people and unnamed voices across the project's active branch. Read-only; no tables change.
- Applied locally only. Until it reaches hosted, the dialog there shows "Couldn't load the people".

### Tests

- **Frontend** — `177` suites / `2,162` tests passing; `npm run typecheck`; `npm run build`; lint (`0` errors / `58` existing warnings); `git diff --check`. New: the dialog's history logic (`peopleDialogHistory.test.ts`), the dialog itself (34 tests: ordering, filter, unnamed voices, focus, Back/Forward, restored views, failed loads, empty project, double presses), the header button and its address-opened state, and the query contract.
- **SQL** — `smoke-test-project-people.sql` passes locally: ownership, deleted sub-projects, ordering and voice counts.
- **Browser** — On the local Docker stack: open → choose a person → Back → Back → Forward → Forward, with focus on the right row or Back button at each step; opening a transcript from a person and coming back to the same screen, scroll and filter; a double ← and × then Esc each take one step. Layout shift on a project page: `0.0002`–`0.0032` at 375, 460, 600 and 1280px wide (baseline `0.004`).

### Notes

- Untried with many people: local data has 3. The filter and long-list scroll restore are covered by tests only.
- The dialog refreshes its data when the window regains focus, not live while open.

## [2026-10-16] - Deepgram Failure Callbacks

When Deepgram cannot transcribe a file (corrupt or unsupported audio), the
transcript now shows Deepgram's error within seconds instead of "Transcribing…"
until the 45-minute timeout.

### Fixed

- **Failure callbacks** — Deepgram reports a failed transcription with only `err_code`, `err_msg` and `request_id`, without `metadata`, so the webhook rejected it for missing ids and the job stayed `processing`. The webhook now finds the job by `request_id` (the job's `inngest_event_id`) and fails it: `error_message` is "Transcription failed: " plus Deepgram's message, and `error_detail` holds Deepgram's body.
- **Retries until saved** — The webhook answers 503 with `Retry-After: 30`, so Deepgram resends, when the job has not stored its `request_id` yet (a callback can arrive before the start handler saves it) or when saving the error fails. `forceJobError` now reports whether its write went through, and `persistWebhookFailure` reports what it failed.

### Tests

- **Frontend** — `167` suites / `1,975` tests passing; `npm run typecheck`; lint (`0` errors, no warnings in changed files); `git diff --check`. New webhook tests cover the failure callback, the retry before the job has its `request_id`, the retry when saving fails, and a failure body without `request_id`.
- **Local stack** — 200 KB of random bytes uploaded as `audio/wav`: the job reached `error` 2–3 seconds after it was created, and /transcripts showed "Transcription failed: Bad Request: failed to process audio: corrupt or unsupported data".

### Notes

- No database changes or migrations are required.

## [2026-10-12] - Audio Scrubbing and Playback Continuity

### Fixed

- **Late waveform loading** — AudioPlayer retains the same audio element when peaks arrive, preserving playback position, readiness, rate and playing state. A fallback drag interrupted by the swap closes its seek and clears waveform pinning before conditionally resuming playback.
- **Seek cleanup** — Pointer cancellation, lost capture, hidden controls, source changes and unmounts close active seeks exactly once. Source changes and full teardown never restart playback.
- **Follow-mode scrubbing** — Pointer seeking now stays open from the initial press until release, so transcript follow scrolling cannot collapse or replace the active control before dragging starts. Clicks still seek immediately without pausing audio.
- **Touch drag continuity** — Once horizontal intent is accepted, a non-passive touch handler prevents browser panning from cancelling the scrub when the finger drifts vertically. Gestures that begin vertically still scroll normally.
- **Mini scrubber width** — The collapsed track spans the full editor width even when Speakers is open; the floating player remains centered on the transcript column.
- **Header hit targets** — Export, Find & Replace and breadcrumb controls sit above the mini scrubber’s 24px hit area. The header backdrop blocks clicks to covered transcript cards and stays above the waveform while it is pinned during a drag, while the track stays visible and usable.
- **Scrubber hint** — “Scrub audio” waits for a fresh 700ms hover, dismisses on press and stays hidden through dragging, release and pointer-driven focus handoff until a fresh hover. Keyboard focus still exposes the hint.
- **Pointer focus styling** — Clicking and dragging no longer displays the browser's large blue outline. Keyboard focus retains a visible indicator, including after control handoff.

### Changed

- **Shared scrubbers** — The waveform, mini bar and fallback bar share pointer and keyboard handling. Mouse/pen presses seek immediately with a 3px drag threshold; touch taps seek on release, horizontal drags use an 8px threshold, and vertical gestures retain scrolling.
- **Accessibility** — Hidden waveform wrappers use `inert`, focus transfers between visible controls, the mini bar has a 24px hit area around its unchanged 6px track, and all sliders expose whole seconds plus elapsed-time text. Arrow keys seek 5 seconds, Page keys 30 seconds, and Space leaves playback unchanged.

### Tests

- **Frontend** — `145` suites / `1,657` tests passing; `npm run typecheck`; `npm run build`; lint (`0` errors / `57` existing warnings); `git diff --check`. Follow-mode integration tests drive actual scroll events during the initial press and repeated drag previews for all three controls.
- **Browser** — Local editor in Chrome: fresh-open follow mode, desktop presses and backward/forward dragging, expanded and mini touch scrubbing with vertical drift at 390px, vertical gestures without seeking, pointer versus keyboard focus styling, focus handoff, and hidden-control exclusion from Tab order and the accessibility tree. The mini track retains its full width with Speakers open or closed on desktop and at 390px, including seeking above the panel. Clicks and touch taps across the header background, including its bottom border, do not activate covered transcript cards. Header top-edge clicks and mobile touch taps open Export/Find & Replace without seeking; the mini hint waits on hover and remains absent during a scrub, after release and when focus transfers from the expanded waveform to the mini control. Keyboard focus and a fresh delayed hover still show the hint.
- **Manual follow-up** — On a real iPhone, check vertical scrolling versus horizontal scrubbing on both controls, touch taps, cancellation/resume, and VoiceOver focus when the waveform collapses or expands. Chromium emulation does not verify Safari behavior.

## [2026-10-11] - Editor Scroll Stability

### Fixed

- **Transcript scroll jumps** — Scrolling around a selected card no longer shifts the transcript when off-screen rows are recycled. `TranscriptList` now contains each card's top margin in a `flow-root` wrapper, so Virtuoso includes the 16px speaker-turn gap in its measured row height.

### Tests

- **Frontend** — Three focused editor suites (`57` tests passing); `npm run typecheck`; `npm run lint` (`0` errors, `57` existing warnings); `git diff --check`.
- **Browser** — Repeated forward and reverse scrolling around the same selected card in the local transcript. The previous 80–96px jumps are gone; the first row-window transition had a 0.5px rounding adjustment and subsequent transitions stayed aligned.

### Notes

- Frontend-only change. No database changes or migrations are required.

## [2026-10-10] - Deepgram Request Options

Reviewed every pre-recorded `/v1/listen` option against Deepgram's current API
reference and updated the request: the newest speaker model, filler words, an
opt-out from Deepgram's model improvement programme, and a usage tag.

### Changed

- **Speaker detection** — `diarize=true` is deprecated and always uses Deepgram's v1 diarizer. Requests now send `diarize_model=latest` (v2 today). Deepgram rejects requests that send both.
- **Filler words** — `filler_words=true` keeps "um" and "uh". The segment builder's filler flag now fires on them; before, Deepgram removed them first.
- **Model improvement opt-out** — `mip_opt_out=true` keeps audio out of Deepgram's Model Improvement Partnership Program, so Deepgram holds it only while processing. Deleting a transcript now leaves no copy there.

### Added

- **`DEEPGRAM_TAG`** — Optional. When set, requests carry it as Deepgram's `tag`, so usage reports separate environments (`local` in `infra/.env.docker.example`; set `hosted` in `frontend/.env.local`).

### Notes

- **Model** — Deepgram has no "latest" model alias. `nova-3` is its newest pre-recorded model (Flux is for streaming), and the `version` parameter already defaults to the latest release. Change `DEEPGRAM_MODEL` when a newer model ships.
- **Pricing** — Deepgram's reference says to check pricing before setting `mip_opt_out`; its docs give no figure. Confirm in the Deepgram console.
- **Left as is** — `punctuate`, `numerals` and `measurements` (covered by `smart_format`), `keywords` (not supported on Nova-3; `keyterm` is used), `utterances` (segments come from paragraphs), `redact`, `multichannel`, and the paid analysis features (`summarize`, `topics`, `intents`, `sentiment`, `detect_entities`).

### Tests

- **Frontend** — New `deepgramRequest.test.ts` pins the request parameters. `npm test` (`135` suites / `1,487` tests passing); `npm run typecheck`; lint clean on changed files.
- **Live** — The same 2-hour EPB call through the local Docker stack completed in about 45 seconds. Speakers went from 12 (v1) to 10 (v2), segments from 722 to 745, and 35 segments are now flagged as fillers (none before).

## [2026-10-10] - Server-Owned Writes and Folder-Based Deletion

The browser and every route on the server client run as the same
`authenticated` role. An audit (forged writes as the test user, rolled back)
showed a user could rewrite pipeline-owned state on their own transcripts:
status, duration, jobs, segment rows, and storage keys outside the
transcript's folder. No cross-user access was possible. The database now
refuses those writes, and deleting a transcript or project removes its files
before its rows, enforced in the database. Merged as #120.

### Added

- **Transcript delete route** (`POST /api/transcripts/[id]/delete`) — Sweeps the transcript's folder, deletes the row through `delete_transcript`, then sweeps once more. Up to three attempts when a file lands mid-delete (`TR002`); an already-deleted transcript (`TR001`) is swept and reported as gone. Replaces the browser-side `deleteTranscript`.
- **Folder cleanup helpers** (`lib/transcripts/folder-cleanup.ts`) — `removeTranscriptFiles` and `sweepTranscriptFolders` back both delete routes. Strict: an unreadable inventory throws and failed removals are reported; each route decides whether a failure blocks the delete or is only logged.

### Changed

- **Server-owned writes** — `authenticated` can no longer write jobs, transcript `status` or `duration_seconds`, insert or delete segments, or edit and delete watchlist terms. It keeps only the columns the app writes: transcript `title`, `project_id`, `source_object_key` and segment `text`/`is_edited`. `FOR ALL` policies are narrowed to the commands still granted.
- **Start flow** — Job rows are written through the admin client, after the RLS ownership read.
- **Files live in their transcript's folder** — `source_object_key` must sit under `{user_id}/{transcript_id}/` and `waveform_object_key` must be that folder's `waveform.json`. The browser links media once and can't clear or replace the key.
- **Deletion is folder-based** — A transcript owns every file in its folder, linked or not. `delete_transcript` and `finish_project_delete` refuse while the folder still holds a file (`TR002`, `PJ005`), so calling the functions directly can't skip file removal. `finish_project_delete` now takes `(project id, transcript ids)` and locks the transcripts before checking. The project inventory comes from the folders, so unlinked uploads are removed too.
- **Upload rollback** — Reports cleanup failure only if something is still known to remain, and goes through the delete route. A transcript reused by a retry is never deleted; its leftover upload is swept only once that transcript is gone.
- **Docs** — `CLAUDE.md` and `AGENTS.md` state when the browser may write directly and when a route is needed, plus the deletion contract.

### Removed

- The "Some files could not be removed and will be cleaned up later" toast. A file problem is now a normal delete error and the transcript stays, so the delete can be retried.

### Database

- Migration `20261010120000_server_owned_writes`: grants, policies, folder CHECKs, the link-once guard (`protect_transcript_server_columns`), `transcript_folder_objects` (internal), `transcript_delete_inventory`, `delete_transcript`, and the new `finish_project_delete`.
- Applied to hosted on 2026-10-10, after checking that day's backup. A read-only pre-check beforehand found 0 source keys outside their folder and 0 off-shape waveform keys. Any copy of the app older than #120 can no longer start or delete transcripts against hosted.
- On 2026-10-10, 96 leftover waveform files (1.3 MB) were removed from hosted Storage with `cleanup-orphaned-media.mjs`. All dated 18 May – 4 July 2026, from deletes made before `20260704000000_allow_waveform_delete`. Hosted now has 72 recordings and 70 waveforms, all linked.

### Notes

- The folder check is point-in-time: row locks don't block Storage inserts. A file that commits after the final check is removed by its writer's own cleanup, the route's post-delete sweep, or `cleanup-orphaned-media.mjs`, which is a manual backstop (stop Inngest and uploads before `--delete`).
- Deepgram requests don't send `mip_opt_out=true`. Without it Deepgram may keep audio for model improvement, which deleting in the app can't reach. Open decision.
- File uploads can't be cancelled once started; only recording uploads can.

### Tests

- **Frontend** — `npm test` (`134` suites / `1,483` tests passing); `npm run typecheck`; lint clean on every changed file. New: static migration test, transcript delete route, delete client, folder cleanup helpers, and upload rollback cases.
- **SQL** — Rollback-only smoke tests pass locally, including the new `smoke-test-server-owned-writes.sql`; existing fixtures were updated for the new grants. `smoke-test-projects-concurrency.ts` passes all eight two-connection scenarios, including the point-in-time limit. `supabase db diff --local` reports no drift.
- **Browser** — On the local Docker stack: upload and transcribe a 2-hour file, rename, edit text, move into a project, delete the transcript, delete a project. Rows and both storage files were confirmed gone after each delete.

## [2026-10-10] - Speaker Identity Overhaul

Speakers can now be linked to reusable people across transcripts. Each
transcript keeps the speakers Deepgram detected, naming a voice moves its
segments to a named speaker, and one Remove returns them to what Deepgram
gave. A People directory lists everyone with their appearances, and project
summaries count each person once. Built in four slices from
`.docs/speaker-identity-functional-spec.md` (decision log in §14), merged as
#112, #114, #116, #117 and #118.

### Added

- **People and organisations** — Account-owned `people` and `organisations` tables with RLS. Every write goes through a guarded definer function granted only to `authenticated`; calls on another account's rows are refused (`SP001`).
- **Speaker picker** — The editor popover has All / This segment / This turn scopes, directory search, inline person creation, local labels and Remove. Changes go through an optimistic queue with Undo and Retry toasts, and speaker data refreshes on window focus.
- **People directory** (`/people`) — Search by name or organisation, order by most recent appearance or **Name A–Z**, multi-select organisation filters, **Show hidden**, and **New person** with the least-used colour. Sidebar entry after Projects; sign-in required.
- **Person page** (`/people/<id>`) — Opens as a dialog over the list, keeping its search, filters and scroll. It shows transcripts, speaking time and Last seen, and offers rename, organisation, colour, hide, delete (only with no appearances) and merge. Appearances are listed newest first with share of the talking. **Remove from this transcript** can be undone.
- **Merge people** — A preview lists every transcript and voice that will move. The merge runs as one transaction and is checked against a fresh preview under database locks, so it never acts on state the user did not confirm.
- **Participants** — DOCX, TXT and Markdown exports list the transcript's participants.
- **Shared UI** — `Avatar`, `IconButton`, `DialogCloseButton` (also used in Capture), an `outline` Toggle variant (also used in Find & Replace) and a `focusSelfOnOpen` option on `DialogContent`.
- **`verify` skill** — Drives the local stack and measures layout shift.

### Changed

- **Speaker model** — Speakers carry `ordinal`, `custom_label`, `diarization_index` and `user_id`. `label` and `color` are dropped. Composite keys tie a speaker to its transcript's owner, and a segment to a speaker of its own transcript.
- **One label resolver** — `core/speakers/labels.ts` builds every speaker label: editor, exports and project previews. Namesakes read `Paul (2)`. Unassigned segments read **Unknown speaker**. `Speaker N` counts from 1.
- **Guarded speaker writes** — Speaker and `segments.speaker_id` writes go through atomic, owner-only functions. Stale expectations are refused (`SP002`) and the editor refreshes only speaker data, never unsaved text. Direct writes from the browser are closed.
- **`save_transcript_segments`** — Keys speakers on Deepgram's speaker number instead of the label, so a re-run creates no duplicates.
- **Project summaries** — Count each linked person once per scope and each unlinked voice separately. Previews show people first, in their colours, then grey voices.
- **Speaker popover** — Its height comes from the window (half of it less 1.75rem, between 12rem and 32rem), so it is the same size wherever it opens. The footer is two equal halves, **Rename everywhere** (or **Rename here**) and **Manage people**, and the popover is 20rem wide.

### Fixed

- **Completed transcripts can't be restarted** — A restart no longer overwrites speaker corrections. Speaker edits require a completed transcript, and identity and content changes are serialised per account.
- **Switching speaker names** — With the popover open, clicking another speaker name moves the popover to it. Before, Radix's deferred outside-press dismiss closed the popover the click had just opened. Clicking the same name again closes it.
- **Directory recovery** — Merge results and saved edits stay visible when a reload fails, and Retry reloads without repeating the write. Organisation search no longer clears the current assignment.
- **VTT voice tags** — `>` and line breaks are escaped.

### Database

- Four migrations:
  - `20260924000000_speaker_identity_foundations`
  - `20260924120000_people_editor`
  - `20260926000000_people_directory`
  - `20261010000000_speaker_identity_review_guards`
- `people_editor` rewrites existing rows once: named detected speakers are split out, segments get their Deepgram number, and detected speakers are renumbered from 1.
- All four were applied to hosted on 2026-10-10, after checking that day's backup.
- The same day, the existing named labels were linked to people by hand: 83 labels became 73 people in 7 organisations.

### Notes

- Two transcripts have words without Deepgram speaker numbers, so they kept 13 speakers with no number, label or person. They show `Speaker N`, but Remove sends their segments to Unknown. Neither opens under the main account, so they were left as is.
- #115 is still open: Undo after **Remove from this transcript** can't be reached by keyboard or screen reader while the person dialog is open.

### Tests

- **Frontend** — `npm run test:ci` (`131` suites / `1,462` tests passing); `npm run typecheck`; `npm run lint` (`0` errors, `57` warnings, all existing).
- **SQL** — Rollback-only smoke tests pass locally: `smoke-test-speakers.sql`, `smoke-test-people-editor.sql`, `smoke-test-people-directory.sql`, `smoke-test-project-speakers.sql`. `supabase db diff --local` reports no drift.
- **Browser** — Every slice was checked on the local stack. Before the merge, a smoke test against hosted data covered library project cards, the People directory with filters and sort, a person page, and the editor (waveform, linked names, picker, switching between names). There were no console errors.

## [2026-09-24] - Text Length Limits and Character Count

Capped transcript titles and speaker names, which previously had no limit and
broke layouts when very long (the editor title ran off-screen and speaker names
pushed timestamps out of their cards). All three text limits now live in one
file, and every capped input shares one character counter that follows the
GOV.UK character count pattern.

### Added

- **`frontend/contracts/limits.ts`** — `TEXT_LIMITS` (project name `80`, transcript title `120`, speaker name `50`) and `CHARACTER_COUNT_THRESHOLD` (`0.75`). Every input, counter, validation message, and API check reads from here, so each limit is a one-line change.
- **`frontend/components/ui/character-count.tsx`** — Shared counter, hidden until 75% of the limit is used. It fades in and out, rolls its digits with NumberFlow (`@number-flow/react`, 180ms), turns red with a single pulse when the count crosses the limit, and tells screen readers "N characters remaining" or "N characters too many" once typing pauses.
- **`frontend/core/transcripts/title.ts`** — Shared transcript-title length check and message, plus `fitTranscriptTitle` for filename fallbacks only (never splitting a surrogate pair).

### Changed

- **Capped inputs** — Project name, Capture title, recovered-recording title, editor title, live recording title, and the speaker popover's new-name and rename fields. Users can type or paste past the limit (no `maxLength`), and saving is blocked with an error until the value fits:
  - Forms show the error on submit and clear it once the value is edited or fits.
  - Inline editors stay open with the typed text on Enter or blur. Escape cancels.
  - The speaker popover does not close on an outside click while a name is over the limit.
- **Capture title prefill** — Filenames are prefilled in full, even over the limit, and the user is asked to shorten them. Picking a different file replaces an untouched automatic title but keeps one the user edited. A cleared title falls back to the filename, fitted to the limit.
- **Explicit titles are never changed silently** — Only a hidden filename fallback is fitted to the limit, in both the client upload and `core/transcripts/create.ts`.
- **`POST /api/transcripts`** — Titles are validated against the shared limit (previously `500`).
- **`frontend/contracts/db.ts`** — Limits apply to insert and update schemas only. Read schemas (`TranscriptSchema`, `SpeakerSchema`, `ProjectSchema.name`) stay unconstrained, so lowering a limit never hides existing rows.
- **`frontend/components/ui/input.tsx`** — `aria-invalid` inputs now show the error border.

### Notes

- Editor title and speaker writes go straight from the browser to Supabase, so their limits are enforced in the UI only. Closing that gap needs a database check or moving those writes behind API routes, and both need a migration, which was deliberately left out.
- CodeRabbit review: the reduced-motion finding was a false positive (the global `prefers-reduced-motion` rule in `globals.css` already covers the counter), and the recovery-modal fallback finding was skipped because no pre-limit recordings exist. Separately, clearing the recovery title still restores the previous title rather than the generated one; parked as a minor follow-up.

### Tests

- **Frontend** — `npm test` (`121` suites / `1,223` tests passing); `npm run typecheck`; `npm run lint` (`0` errors, no new warnings).
- **New coverage** — Counter threshold, colour, and announcements; blocked saves in the project dialog, editor title, and speaker popover; Capture prefill, file-switch, and cleared-title fallback; explicit titles passed through unchanged; filename fallback fitting, including surrogate pairs; over-limit rows still loading.
- **Browser** — Not yet verified in the browser. The fade, pulse, and digit roll need a manual look.

## [2026-09-22] - Accessibility and Consistency Cleanup

Standardized asynchronous feedback, transcript controls, and hook ownership
without changing business logic or request shapes. Completed transcript actions
now intentionally use the neutral secondary treatment instead of a bespoke blue
button.

### Changed

- **Loading feedback** — Projects, transcripts, editor audio, export progress/results, and project deletion counts now expose one appropriately scoped status or alert region while decorative skeletons remain hidden from assistive technology.
- **Transcript actions** — Replaced bespoke action-button and retry-link colors with shared semantic roles while retaining the existing compact sizing, labels, disabled states, and click behavior.
- **Module ownership** — Colocated editor recovery and scroll-sync modules, grouped capture and microphone hooks by domain, removed the empty top-level hooks directory, and kept the generic media-query hook in `lib/hooks`.
- **Key-term contract** — Exported `MAX_KEY_TERMS` from `contracts/api.ts` so API validation and both key-term editors share the same limit.

### Tests

- **Frontend** — `npm run test:ci` (`117` suites / `1,200` tests passing); `npm run typecheck`; `npm run lint` (`0` errors, existing `58` warnings); `npm run build`; `git diff --check`.
- **Browser** — Verified dashboard, Projects index/detail, transcripts, editor audio loading, and export dialog in dark and light themes; loading announcements were exposed, transcript controls retained their compact layout, and the browser console remained clean. Restored the original dark theme afterward.

## [2026-09-22] - Compact Shared Transcript Index

Narrowed the app-wide transcript state from full database rows to a validated
seven-field summary. The shared index still covers every transcript, but the
list fetch and in-memory state are smaller and list data now has a clear
boundary. Full-row reads for the editor, deletion, storage, and waveforms are
unchanged.

### Added

- **`frontend/contracts/db.ts`** — Added `TranscriptSummarySchema` via `TranscriptSchema.pick(...)` (`id`, `project_id`, `title`, `status`, `duration_seconds`, `created_at`, `updated_at`) and the derived `TranscriptSummary` type.

### Changed

- **`frontend/lib/supabase/queries.ts`** — Replaced `fetchTranscripts` with `fetchTranscriptSummaries`, which selects exactly the summary columns, keeps the 1,000-row pagination and `created_at DESC, id ASC` ordering, and validates the result with Zod. The column list stays a string literal for Supabase's type-level `select` parsing; a test pins it to the schema's keys.
- **`frontend/lib/supabase/hooks.ts`** — Realtime INSERT/UPDATE payloads are stripped to summaries by a module-level transformer.
- **Summary consumers** — `restoreTranscript` and `TranscriptRow` take `TranscriptSummary`; `core/projects` activity and tree helpers take the smallest `Pick` they need, and `transcriptsInProject` is generic so callers keep their row type.

### Fixed

- **`frontend/lib/supabase/realtime/reconciliation.ts`** — A throwing `transformRealtimePayload` no longer escapes the Supabase change callback and silently drops the update. The failure is logged, the row is skipped, and the already-queued reconciliation refetch restores authoritative state.

### Notes

- Measured against a 62-transcript dev library, the uncompressed list response dropped from `42,533` B (`686` B/row) to `16,815` B (`271` B/row), a `60.5%` reduction. Postgres Changes payloads still carry full rows over the wire.
- A rejected row in the initial fetch surfaces `transcriptError`; a rejected later realtime payload is skipped and reconciled; if that refetch also fails validation, the hook keeps its last good data.
- Follow-up: opening a deleted transcript's editor URL still shows a half-empty editor with a media-URL 404 instead of a not-found state.

### Tests

- **Frontend** — `npm run test:ci` (`1,193` tests passing); `npm run typecheck`; `npm run lint` (`0` errors, no warnings in changed files); `npm run build`; `git diff --check`.
- **New coverage** — Summary schema stripping/rejection, exact query columns and malformed-row rejection, throwing-transformer skip-and-reconcile (confirmed failing without the fix), and full-row realtime INSERT/UPDATE stored as summaries.
- **Browser** — Verified the list request selects only the seven columns; Library recents/counts, Projects tree, Unfiled, project page, and `/transcripts` render; a move and an editor title rename synced live (then reverted); a deleted test transcript disappeared immediately and stayed gone after reload; no console errors.

## [2026-09-21] - Realtime Hook Modularization

Split the 892-line `lib/supabase/realtime.ts` into internal modules with no
runtime behavior change. The public API and the `@/lib/supabase/realtime`
import path are unchanged.

### Changed

- **`frontend/lib/supabase/realtime/index.ts`** — The façade now owns scope identity, epoch refs, both layout effects, and all four passive effects in their original order, calling explicit phase functions on the modules.
- **`frontend/lib/supabase/realtime/reconciliation.ts`** — The only module that changes epoch-scoped data: authoritative fetches, refetch waiters, revisions, trailing reconciliation, optimistic fencing, mutations, and realtime payload application.
- **`frontend/lib/supabase/realtime/subscription.ts`** — Owns the channel, connection status, polling fallback, and bounded retries.
- **`frontend/lib/supabase/realtime/types.ts`** — Internal types plus the public `ConnectionStatus`.
- **Module boundaries** — Each module owns its own refs and reads façade state only through a memoized, read-only `scopeAccess`; every cross-module function is a stable `useCallback`, so the subscription effect re-runs exactly when it did before.

### Notes

- Removed one `react-hooks/set-state-in-effect` suppression that ESLint reported unused once the setter moved into `connect()`.
- `connectionStatus` intentionally still reports `'connecting'` while `subscriptionEnabled` is false.

### Tests

- **Frontend** — `npm run test:ci` (`117` suites / `1,186` tests passing; existing assertions unchanged); `npm run typecheck`; `npm run lint` (`0` errors, `58` warnings, matching baseline); `npm run build`. Each of the four commits passes these checks on its own.
- **New coverage** — `supabaseRealtime.test.tsx` pins channel stability across rerenders with inline options; it fails (6 channels instead of 1) if a cross-module callback becomes unstable.
- **Browser** — Not run; nothing in the UI changes.

## [2026-09-21] - Centralized Client Auth Provider

Replaced scattered client-side auth ownership with one root `AuthProvider`.
Previously `useAuthIdentity()` ran its own session lookup and listener per
consumer, and Sidebar, ContextualHeader, LibraryView, and the auth page each did
their own lookup; Sidebar and the header had no stale-result guard, and the
Library greeting went stale on account switch.

### Added

- **`frontend/lib/auth/AuthProvider.tsx`** — One provider mounted above `ModalProvider`, `ProjectsProvider`, and `RecordingSessionProvider`, exposing `useAuth(): { user, userId, ready, signOut }` with a single app-owned `onAuthStateChange` subscription. A cached session exposes `userId` early; `ready` becomes true only after `getUser()` verifies, and a failed verification keeps `userId` with `ready: false`. `INITIAL_SESSION` never downgrades a verified identity, and every other auth event atomically sets identity and invalidates in-flight verification, so in-app sign-in and `USER_UPDATED` reach the chrome without a remount.
- **`frontend/__tests__/helpers/auth.tsx`** — Shared auth test helper replacing per-suite `useAuthIdentity` mocks.

### Changed

- **Auth consumers** — Projects, recording recovery, presence, and capture use `useAuth()`; Sidebar and Library read `user`; ContextualHeader renders authenticated chrome from the cached `userId` and keeps unauthenticated chrome on `/auth`.
- **`frontend/components/Sidebar.tsx`** — Signs out through the provider behind the existing recording-artifact guard.
- **`frontend/app/auth/page.tsx`** — Redirects on `userId` rather than `ready`, so a failed verification cannot strand a signed-in user; `proxy.ts` remains the primary redirect.
- Server routes, mutation-time ownership checks, exports, and upload-token refresh keep their direct Supabase auth calls.

### Removed

- **`frontend/lib/supabase/hooks.ts`** — Deleted `useAuthIdentity` with no compatibility shim.

### Fixed

- `signOut()` clears identity once Supabase has removed the local session, including when only the server-side revoke fails. When sign-out errors without a `SIGNED_OUT` event (local session intact), it keeps identity and rejects; Sidebar then stays on the page with an error toast instead of routing to `/auth` over a live session.
- Account switches no longer leave the Library greeting or header chrome showing a stale identity.

### Tests

- **Frontend** — `npm run test:ci` (`117` suites / `1,185` tests passing); `npm run typecheck`; `npm run lint` (`0` errors, warnings `60` → `58` after removing two `set-state-in-effect` cases); `npm run build`; `git diff --check`.
- **New coverage** — `authProvider.test.tsx` (19 cases covering cached/verified/failed/signed-out identity, stale verification, post-mount sign-in, `USER_UPDATED`, `INITIAL_SESSION` no-downgrade, revoke-only failure vs. surviving local session, single subscription across remount, and outside-provider use) and `authPage.test.tsx`; the `providerChannels` account-switch test now runs through the real provider.
- **Browser** — Verified signed-out `/auth`, in-app sign-in updating the Library greeting/avatar without reload, capture and Record tab enabled, cached-session startup, and sign-out to `/auth` with identity cleared immediately; no console errors.

## [2026-09-21] - Projects v1

Added recursive project folders for organizing transcripts, with project-aware
capture, navigation, management, realtime synchronization, and deletion. The
Library and Projects surfaces now expose the hierarchy consistently while
preserving Unfiled as the home for transcripts without a project.

### Added

- **Projects database foundation** — Added the user-owned `projects` hierarchy, nullable `transcripts.project_id` membership, sibling-name uniqueness, RLS and explicit Data API grants, recursive branch helpers, guarded project/transcript writes, and private per-user delete invalidations.
- **Safe recursive deletion** — Added the authenticated two-phase project deletion workflow: mark and inventory the branch, remove and verify media/waveform objects in bounded batches, then atomically delete the matching transcripts and projects. Concurrent moves, child creation, object-key linking, and ordinary deletion are blocked or reconciled so retries remain safe.
- **Project browsing and management** — Added `/projects` and `/projects/[projectId]`, recursive breadcrumbs, sub-project and transcript lists, Unfiled, create/rename/delete dialogs, transcript move/add dialogs, shared row action menus, loading/error/deleting states, and nearest-ancestor recovery when a viewed project disappears.
- **Project archive navigation** — Added a searchable hierarchy panel with transcript counts, expandable branches, active-route state, persisted expanded/collapsed rail modes, and responsive hiding on narrow layouts.
- **Library project experience** — Added a dependency-free CSS scroll-snap carousel of recent ground-level projects, branch-aware activity/count rollups, card actions, a trailing New Project Folder tile, transcript project-path labels, and consistent loading skeletons.
- **Project speaker summaries** — Added a batched, RLS-protected `project_speaker_summaries` RPC plus accessible avatar groups for recent-project cards and project headers, using the editor's canonical speaker palette and deletion-aware direct/descendant scopes.
- **Project-aware capture and recovery** — Added project selection to uploads and recordings, persisted project membership across interrupted recording recovery, and an idempotent Unfiled fallback with a warning when the destination project no longer exists or is being deleted.

### Changed

- **Shared project data ownership** — Added a layout-scoped provider with separate project and transcript contexts, paginated full-list reads, user-scoped realtime subscriptions, optimistic mutations, account-scope epochs, reconnect/polling fallback, mutation fences, and trailing authoritative reconciliation.
- **Editor and app navigation** — Added project-aware editor breadcrumbs and move actions, reused shared transcript/project dialogs across Library, Projects, and editor surfaces, and protected capture controls while a destination project is unavailable or being deleted.
- **Transcript and waveform cleanup** — Hardened storage deletion against missing, RLS-hidden, partial, and ambiguous Storage responses; late-linked keys are swept or reported for orphan cleanup, and waveform/upload writers now detect rows removed during project deletion.
- **Speaker colours** — Moved the shared speaker palette out of the editor-specific module so editor speakers and project summaries resolve colours identically.

### Fixed

- Stale initial fetches, reconnect fetches, realtime bursts, or failed optimistic writes can no longer overwrite newer project/transcript state or lose the required trailing reconciliation.
- Filtered realtime DELETE limitations no longer leave deleted projects or transcripts visible in other tabs; private invalidations trigger user-scoped authoritative refetches with bounded retries.
- A non-null project reference that is absent from the fetched tree is no longer mislabeled as Unfiled.
- Deleting descendants no longer inflate recent-project activity, transcript totals, nested-project totals, or speaker summaries.
- Recent-project stretched links, menus, speaker tooltips, keyboard order, and focus treatment no longer interfere with one another.
- Project-header speaker avatars no longer increase the compact header height on constrained desktop or mobile layouts.

### Tests

- **Frontend** — `npm run test:ci` (`115` suites / `1,160` tests passing); `npm run typecheck`; `npm run lint` (`0` errors, existing warnings only); `npm run build`; `git diff --check`.
- **Local database** — Rollback-only Projects and project-speaker SQL smoke suites passed, covering schema constraints, RLS/privileges, recursive branch deletion, more than 1,000 transcripts, private delete invalidations, speaker ordering/counts, descendant pruning, and malformed/foreign inputs.
- **Concurrency** — The five-scenario local harness passed for moves before/after marking, object-key links, late child creation, and transcript deletion racing with project deletion.
- **Browser** — Verified Library, Projects index/detail navigation, hierarchy/archive presentation, breadcrumbs, speaker summaries, and the compact project header at desktop and 390px mobile widths with no console warnings or errors.

## [2026-08-20] - Offline Local Stack Startup

Added an explicit preparation and offline-start workflow so the local frontend,
Inngest, and Supabase services can restart without internet connectivity. Ngrok
and the Deepgram transcription pipeline remain intentionally unavailable offline.

### Added

- **`infra/start-local.sh`** — Added `--prepare-offline` to pull/build and warm required resources while connected, plus `--offline` to require cached images, forbid Compose pulls/builds, skip ngrok, and provide actionable cache-recovery errors.
- **Frontend dependency cache guard** — Passes offline state into the frontend container and exits before `npm ci` when the lockfile hash is stale, preventing a hidden registry request.

### Changed

- **Frontend fonts** — Replaced `next/font/google` with locked Fontsource packages for Inter, Newsreader, and IBM Plex Mono so route compilation uses self-hosted font files.
- **Local Supabase startup** — Excludes the unused Edge Runtime, whose remote Deno/JSR bootstrap prevented an otherwise local stack from starting without connectivity, and suppresses Supabase CLI telemetry only during offline startup.
- **Local development documentation** — Documented preparation, offline startup, limitations, and when cached resources must be refreshed.

### Tests

- **Scripts and Compose** — `bash -n infra/start-local.sh`; `sh -n frontend/scripts/docker-dev-start.sh`; help/invalid-option checks; `docker compose -f infra/docker-compose.dev.yml config --quiet`; `git diff --check`.
- **Frontend** — Focused ESLint for `app/layout.tsx`; `npm run typecheck`; `npm run build`.
- **Offline stack** — Completed `./start-local.sh --prepare-offline`, stopped normally, then completed `./start-local.sh --offline` with outbound HTTP(S) routed to an unreachable local proxy. Frontend, Studio, Inngest, and Supabase Auth health endpoints all responded locally; Compose performed no pull/build; frontend logs showed no dependency refresh.
- **Missing-cache behavior** — A read-only temporary container confirmed offline startup exits with the preparation command before running npm when its dependency hash is absent.

## [2026-08-15] - Inline Transcript Editing Refinements

Refined inline transcript editing so entering edit mode preserves the segment's text layout while making the active editing surface, focus state, and playback position easier to distinguish.

### Changed

- **`frontend/app/editor/[id]/components/TranscriptSegmentCard.tsx`** — Replaced the fixed-height editor with a content-sized textarea that reflows when its width changes, aligns read and edit typography, focuses the caret on entry, returns focus on Escape, and keeps card-chrome playback seeking available during editing. The edit control now transitions between pencil and close icons, and the active card uses semantic surface, border, and accent tokens.
- **Editor transcript state plumbing** — Localized textarea focus and resize lifecycle ownership to each segment card and removed the unused shared textarea-ref registry from `TranscriptList`, `EditorScreen`, and `useTranscriptMutations`.

### Tests

- **`frontend`** — `npm test -- --runInBand` (`81` suites / `735` tests passing)
- **`frontend`** — `npm run typecheck`
- **`frontend`** — `npm run lint` (completed with existing warnings only)
- **Repository** — `git diff --check`

## [2026-08-14] - Explicit Supabase Data API Grants

Adopted Supabase's opt-in Data API permission model before the October 2026 rollout. Public-schema access is now declared in migrations instead of inherited from Supabase's historical default privileges: anonymous clients have no table access, authenticated users can reach only the RLS-protected browser-facing tables, and trusted service-role clients can also reach words and internal processing tables.

### Added

- **`infra/supabase/migrations/20260814000000_explicit_data_api_grants.sql`** — Revokes automatic table, sequence, and function privileges for future `public` objects, clears inherited privileges from the nine active tables, then explicitly grants authenticated CRUD on `transcripts`, `speakers`, `segments`, `watchlist`, and `jobs`, with service-role CRUD also covering `words`, `failed_events`, `job_events`, and `webhook_receipts`.
- **`AGENTS.md`** — Requires future public-table migrations to define least-privilege Data API grants, RLS, and policies together, including explicit sequence or API-function grants when needed.

### Preserved

- Existing RLS policies, Storage permissions, Realtime configuration, and RPC grants are unchanged.
- The local migration was applied without resetting the database; the existing `3` transcripts and `180` segments were preserved.

### Tests

- **Local DB** — `supabase migration up`; `information_schema.role_table_grants` and `pg_default_acl` verified against the intended current and future privilege matrix.
- **Local Data API** — anonymous transcript access returns `42501`; authenticated browser-table CRUD succeeds while `words` and internal-table access return `42501`; service-role word/internal-table access and `transition_job_status` RPC invocation succeed.
- **Future function ACLs** — a rollback-only probe confirmed newly created `public` functions are not executable by `anon`, `authenticated`, or `service_role` until explicitly granted.
- **Local waveform permissions** — authenticated server-owned waveform updates return `42501`; service-role updates succeed.
- **Hosted rollout** — `supabase db push` applied only this migration; remote history is synchronized, and read-only Data API probes confirmed anonymous and authenticated `words` access returns `42501`, authenticated transcript access succeeds, and service-role `words` access succeeds.
- **Cleanup** — temporary smoke-test rows were deleted and the original transcript/segment counts were restored.
- **Database lint** — `supabase db lint` reached the running schema and reported only the pre-existing `save_transcript_segments` temporary-table analysis error.

## [2026-07-08] - Global Browser Security Headers

Added a small global security-header baseline for the Next.js frontend. Every app route now sends browser instructions that prevent clickjacking via third-party framing, stop MIME-type sniffing, reduce referrer leakage when users leave the app, and restrict unused powerful browser features while preserving the in-browser microphone recording flow.

### Added

- **`frontend/next.config.mjs`** — Added a global `headers()` config for all routes with `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and a `Permissions-Policy` that blocks camera and geolocation while explicitly allowing microphone access for the app itself via `microphone=(self)`.

### Notes

- Deliberately left out `Strict-Transport-Security` for now so the app does not make a production-domain HTTPS commitment before deployment details are settled.
- Deliberately left out `Content-Security-Policy` for this pass because a useful CSP needs separate testing against Supabase, media playback, recording, styles/scripts, and local development origins.

### Tests

- **`frontend`** — `npm run build`

## [2026-06-29] - Rename "Project" Entity to "Transcript"

Renamed the core domain entity from "project" to "transcript" across the entire stack. The entity has always represented a single transcript (one media file plus its transcription), so "project" was a misnomer. Scope covered the database (table, foreign keys, functions, and all dependent objects), API routes (a clean break with no compatibility redirects), every TypeScript identifier/type/Zod schema, and user-facing copy. Because the app is pre-launch with no production users, the database is renamed in place via a new append-only migration rather than left as a physical-name detail. The Library home's "Recent Projects" section is intentionally retained as "Projects" — it is a placeholder for a future feature where a project groups multiple transcripts/files, a distinct concept from the renamed entity.

### Added

- **`infra/supabase/migrations/20260627000000_rename_projects_to_transcripts.sql`** — Append-only, idempotent, drift-tolerant migration that renames the `projects` table to `transcripts`; renames the `project_id` foreign key to `transcript_id` on `speakers`, `segments`, `watchlist`, `jobs`, `failed_events`, and `webhook_receipts`; recreates the three functions whose bodies referenced the old names (`transition_job_status`, `derive_project_status` → `derive_transcript_status`, and `save_transcript_segments` with its `p_project_id` parameter renamed to `p_transcript_id`); cosmetically renames every dependent index, constraint, trigger, and RLS policy; and re-asserts the renamed table into the `supabase_realtime` publication. Verified applied non-destructively against real local data (55 transcripts / 12,989 segments preserved).

### Changed

- **`frontend/app/transcripts/`** (was `app/projects/`) and **`frontend/app/api/transcripts/`** (was `app/api/projects/`) — Renamed the route directories. Clean break: old `/projects` and `/api/projects/*` URLs now 404 with no redirect.
- **`frontend/contracts/db.ts`**, **`frontend/contracts/api.ts`**, and **`frontend/contracts/events.ts`** — Renamed `Project`/`ProjectStatus`/`ProjectSchema`/`ProjectInsert`/`ProjectUpdate` and derived types to their `Transcript` equivalents, and switched the `project_id` field to `transcript_id`. Removed the dead, unused `TranscriptInsertSchema`/`TranscriptInsert` (nothing references it; `createTranscript` builds its insert inline).
- **`frontend/core/transcripts/create.ts`** (was `core/projects/create.ts`), **`frontend/core/transcription/start.ts`**, **`frontend/core/transcription/webhook.ts`**, and **`frontend/lib/inngest/functions/*`** — Switched all `.from('projects')` calls to `.from('transcripts')`, every `project_id` filter to `transcript_id`, the Inngest event field `projectId` to `transcriptId`, and the `save_transcript_segments` RPC argument `p_project_id` to `p_transcript_id`.
- **`frontend/lib/supabase/hooks.ts`**, **`frontend/lib/supabase/queries.ts`**, and **`frontend/lib/supabase/realtime.ts`** — Renamed `useProjectsRealtime` → `useTranscriptsRealtime` (and `deleteProject` → `deleteTranscript`), the realtime table name `projects` → `transcripts`, and all query identifiers.
- **`frontend/components/LibraryView.tsx`** and **`frontend/app/editor/[id]/**`** (including `useProjectTitleEditing` → `useTranscriptTitleEditing`) — Renamed identifiers and user-facing copy ("Project" → "Transcript"). The Library "Recent Projects" placeholder section is intentionally kept as "Projects" for the future grouping feature; its View All CTA currently still links to `/transcripts`.
- **`infra/supabase/seed.sql`** — Updated local-dev seed inserts to the `transcripts` table and `transcript_id` columns so `supabase db reset` seeds against the renamed schema.
- **`CLAUDE.md`**, **`PRD.md`**, and **`README.md`** — Updated entity references, route tables, and the data model to use "transcript". Historical refactor docs and prior changelog entries are left as-is.

### Preserved

- **`frontend/lib/capture/storageTransfer.ts`** and its test — "Supabase projects" references are deliberately left untouched; they refer to Supabase-platform projects, not the renamed entity.

### Tests

- **`frontend`** — `npm run test:ci` (`75` suites / `686` tests passing)
- **`frontend`** — `npm run typecheck`
- **`frontend`** — `npm run lint` (existing warnings only)
- **Local DB** — migration applied via `supabase migration up`; schema verified free of `project`-named objects; `transition_job_status`, the `derive_transcript_status` trigger, and the fixed `seed.sql` exercised in rolled-back transactions
- **Browser smoke test (local migrated DB)** — login, Library, `/transcripts` list with live realtime, editor (segments/speakers/words load, Supabase queries return 200), and old `/projects` → 404 confirmed

## [2026-06-13] - Recording Architecture Refinements

Refined the live-recording implementation after the Record on Demand launch by separating the shared capture-upload pipeline from React UI state, making recording session transitions declarative, and aligning the header recording pill with the Olivetti light/dark theme tokens.

### Changed

- **`frontend/lib/capture/upload.ts`** and **`frontend/lib/hooks/useCapture.ts`** — Moved the shared capture upload/transcription pipeline, validation, MIME normalization, rollback handling, size constants, and upload progress contract into a framework-free capture module. The `useCapture` hook now focuses on React state and navigation while both file upload and browser recording submission import the same upload pipeline.
- **`frontend/components/CaptureModal/FileDropZone.tsx`**, **`frontend/components/CaptureModal/useCaptureForm.ts`**, and recording tests — Pointed capture UI constants and recording-session tests at the extracted upload module, removing the mutable capture-uploader test seam from the recording session public API.
- **`frontend/lib/recording/sessionTransitions.ts`** and **`frontend/lib/recording/sessionActions.ts`** — Replaced advisory from-state checks with structural transition specs. Snapshot actions now flow through a single transition helper that owns guards, runtime side effects, elapsed-time folding, target-state calculation, and subscriber notification.
- **`frontend/components/RecordingSession/RecordingPill.tsx`** and **`.docs/live-recording-feature-spec.md`** — Updated the header recording pill to use themed Olivetti surface, text, and border tokens instead of documenting and rendering a dark-only `night-surface` chip in every theme.

### Fixed

- The recording pill no longer stays in dark-mode colors when the rest of the UI is in light mode.

### Tests

- **`frontend`** — `npm test` (`51` suites / `470` tests passing)
- **`frontend`** — `npx tsc --noEmit`
- **`frontend`** — `npm run lint` (completed with existing editor warnings only)
- **`frontend`** — `npm test -- headerPill.test.tsx --runInBand`

## [2026-06-12] - Live Recording (Record on Demand)

Added a complete in-app microphone recording flow as a sibling of file upload. The Capture modal now offers Upload Audio and Record Audio tabs; recording happens on a dedicated session page with a live waveform, pause/resume, guarded navigation, size budgeting, and upload handoff into the existing transcription pipeline. The session survives in-app navigation, recovers interrupted drafts, salvages usable audio after recorder failures, keeps failed uploads retryable, and works around Safari's microphone fade-in and silent WebM playback quirks.

### Added

- **`.docs/live-recording-feature-spec.md`** and **`.docs/live-recording-implementation-plan.md`** — Added the Phase 1 design spec (codec selection, session state container, project-creation timing, navigation policy, dynamic size budget, empty-floor gate, recorder-failure salvage policy) and the PR-sequenced delivery plan.
- **`frontend/components/ui/tabs.tsx`**, **`frontend/components/CaptureModal/UploadAudioPanel.tsx`**, **`frontend/components/CaptureModal/RecordAudioPanel.tsx`**, and **`frontend/components/CaptureModal/CaptureMetadataFields.tsx`** — Added the Radix-backed capture-mode tabs and split the upload/record surfaces into dedicated panels sharing the title/key-terms metadata fields.
- **`frontend/lib/recording/session.ts`** with **`sessionTypes.ts`**, **`sessionStore.ts`**, **`sessionActions.ts`**, **`sessionTransitions.ts`**, **`sessionDraft.ts`**, **`sessionRestart.ts`**, **`sessionRuntime.ts`**, and **`sessionDev.ts`** — Added the recording-session singleton as a public facade over focused internals: a typed state machine with explicit legal/ignored transitions (`canTransition`), elapsed-time tracking clamped against backward clock changes, draft persistence hardened against storage failures, interrupted-session restart, terminal-state runtime cleanup with recorder disposal and upload aborts, retryable-upload state, and dev-only force-state helpers kept out of the production action surface.
- **`frontend/lib/recording/RecordingSessionContext.tsx`** — Exposed the session runtime through React context with subscription hooks and a production `useRecordingActions` surface separated from dev/mock controls.
- **`frontend/lib/hooks/useMicTest.ts`**, **`frontend/lib/recording/recorderController.ts`**, **`frontend/lib/recording/codecs.ts`**, **`frontend/lib/recording/micConstraints.ts`**, and **`frontend/lib/recording/preferredDevice.ts`** — Added microphone permission/device probing, mic testing with level display, preferred-device persistence, supported-codec selection, normalized mic-acquisition errors, and `MediaRecorder` lifecycle ownership that waits for the true final recorder drain on stop and cleans up tracks.
- **`frontend/app/recording/new/page.tsx`** and **`frontend/components/RecordingSession/*`** — Added the dedicated recording page with start/pause/resume/stop/submit/discard flows, entry-condition handling for invalid direct visits, interrupted-restart handling, retry-after-failure UI, plus the controls, timer, state label, header pill, size-budget banner, and dev-controls components.
- **`frontend/components/RecordingSession/LiveAudioVisualizer.tsx`** and **`frontend/components/RecordingSession/RecordingWaveform.tsx`** — Added a live waveform driven by analyser samples from the active mic stream, with responsive bars, frozen states while finalizing/uploading, and clean fallback when live input is unavailable.
- **`frontend/lib/recording/guardedNavigation.tsx`** and **`frontend/lib/recording/useBeforeUnloadGuard.ts`** — Added guarded in-app navigation, browser-back interception, and unload protection covering unsaved, finalizing, and uploading recordings.
- **`frontend/lib/recording/sizeBudget.ts`** and **`frontend/components/RecordingSession/SizeBudgetBanner.tsx`** — Added the empty-recording floor, size-limit prediction, warning UI, and auto-stop headroom for long recordings.
- **`frontend/lib/recording/safariPrewarm.ts`** — Added WebKit detection and an abortable ~4s mic warmup (surfaced as "Preparing microphone…" in the modal and record panel) so Safari's first-seconds input attenuation does not fade in the start of recordings; reused on interrupted-session restart and abortable when the modal closes mid-prepare.
- **`infra/supabase/migrations/20260605000000_allow_audio_webm_media_bucket.sql`**, **`frontend/infra/supabase/storage.ts`**, and earlier bucket migrations — Allowed `audio/webm` in the media bucket so browser recordings can persist; the migration fails fast when the media bucket is missing.
- **`frontend/__mocks__/MediaRecorder.ts`**, **`frontend/__mocks__/getUserMedia.ts`**, and **`frontend/__mocks__/recording-session.ts`** — Added reusable browser-media test doubles for recorder, stream, track, and audio-context scenarios, plus a helper for forcing synthetic session states that is isolated from the real interrupted-recovery draft.
- **`frontend/.env.example`** and **`infra/.env.docker.example`** — Added the `NEXT_PUBLIC_RECORDING_DEV_CONTROLS` flag that gates the recording dev panel and guarded dev actions.

### Changed

- **`frontend/components/CaptureModal/CaptureModal.tsx`**, **`frontend/components/CaptureModal/CaptureFooter.tsx`**, and **`frontend/components/CaptureModal/useCaptureForm.ts`** — Reworked the modal body into a tabbed layout that preserves the last-used tab across reopen, locks tabs while an upload or recording is active, surfaces mic readiness/device selection/codec availability, keeps the footer CTA disabled with action-specific titles during recording startup and Safari prewarm, blocks dismissal mid-prepare, and cleanly discards/releases the mic if navigation to the recording page fails.
- **`frontend/lib/hooks/useCapture.ts`** — Routed recording-origin uploads through the same capture flow as file uploads, including metadata, project creation, editor navigation, failure handling, and rollback guidance on canceled uploads.
- **`frontend/components/AudioPlayer.tsx`** and **`frontend/lib/audio/ffmpeg.ts`** — Added recorded-media playback support: WebM duration probing that prefers numeric format duration with numeric stream/packet fallbacks (reusing resolved ffprobe URLs), object-URL cleanup, correct relative seeking when duration is unknown, and a one-time internal seek at `canplay` that primes Safari WebM sources so recorded projects are audible from initial playback (Chrome and non-WebM media untouched).
- **`frontend/app/layout.tsx`** and **`frontend/components/ContextualHeader.tsx`** — Wired the recording provider into the app shell and surfaced the recording pill while sessions are recording, paused, finalizing, or uploading.
- **`frontend/components/Sidebar.tsx`**, **`frontend/components/LibraryView.tsx`**, **`frontend/components/ErrorFallback.tsx`**, **`frontend/app/projects/page.tsx`**, and **`frontend/lib/ModalContext.tsx`** — Routed user navigation through the guarded flow so active recordings are not silently discarded, added capture-modal open intents so invalid direct visits to the recording page return users to the Record tab, and preserved partial-upload retry/status guidance through the Projects redirect with query-state cleanup on dismiss.
- **`frontend/app/editor/[id]/EditorScreen.tsx`** and **`frontend/app/editor/[id]/hooks/useEditorPlayback.ts`** — Passed freshly recorded audio through to the editor playback path after capture completion, with resilient object-URL and fallback-source handling.
- **`frontend/proxy.ts`** — Protected `/recording` routes behind auth.
- **`frontend/package.json`** — Added `@radix-ui/react-tabs`.

### Fixed

- Safari recordings no longer begin with a multi-second fade-in (mic prewarm before `MediaRecorder` start, plus enabled `autoGainControl` to even out capture levels), and recorded WebM projects are no longer silent in Safari until the user scrubs the player.
- Failed recording submissions keep their captured blob and session context for retry instead of dropping into a dead terminal state, and in-flight uploads are aborted during terminal cleanup.
- Recorder errors route through the salvage policy so usable captured audio can still be submitted, and stop finalization enforces the empty-recording floor and waits for the final recorder drain instead of treating a manual `requestData` flush as the trailing chunk.
- Guarded navigation treats finalizing like uploading, so in-flight recording saves cannot be discarded by links, browser back, or `beforeunload`.
- Live recorder/controller resources are disposed when sessions are interrupted, errored, or forced into terminal dev states, and the idle session snapshot's nested key terms are frozen against mutation.

### Tests

- **`frontend/__tests__/recording/*`** — Added suites covering the session state machine and transitions, session restart, salvage policy, recorder controller, Safari prewarm, guarded navigation, size budget, entry conditions, live visualizer, recording waveform, recording page, header pill, dev controls, and the session context.
- **`frontend/__tests__/captureModal.ui.test.tsx`**, **`frontend/__tests__/captureModal/useCaptureForm.test.tsx`**, and **`frontend/__tests__/audioPlayer.test.tsx`** — Extended coverage for capture-mode tabs, codec-gated recording, mic failures, active-session locking, prewarm-locked dismissal, recorded-media playback/conversion, and Safari/Chrome WebM priming behavior.
- **`frontend/__mocks__/MediaRecorder.ts`** and **`frontend/__mocks__/getUserMedia.ts`** — Browser-media test doubles restore globals and event spies between tests.
- **`frontend`** — `npm test -- --runInBand` (`51` suites / `468` tests passing)
- **`frontend`** — `npm run build`

## [2026-05-15] - Scrollbar Rail and Editor Return Scroll

Improved long-document navigation by making native scrollbars easier to see and by removing the layout motion that could fight slow upward scrolling when the editor waveform returned.

### Changed

- **`frontend/app/globals.css`**, **`frontend/app/layout.tsx`**, and editor/modal scroll containers — Reworked the native scrollbar into a bolder "Archive Rail", exposed the rail beside the translucent contextual header, reserved the correct gutter on layout and editor scroll regions, and added a compact scrollbar variant for tighter modal/popover lists.
- **`frontend/components/CollapsibleWaveform.tsx`**, **`frontend/app/editor/[id]/hooks/useTranscriptSync.ts`**, and **`frontend/app/editor/[id]/utils.ts`** — Stabilized the waveform return-to-top behavior with reserved layout space, collapse/expand hysteresis, transition-safe height measurement, and opacity-only reveal so slow upward wheel scrolling is no longer pulled back by reflow above the transcript.

### Fixed

- Scrollbars are now clearly visible on contextual-header pages instead of disappearing into the background or being visually covered at the top edge.
- Slow upward scrolling in the editor no longer gets caught while the full waveform/player returns into view.

### Tests

- **`frontend`** — `npm run test:ci` (`35` suites / `337` tests passing)
- **`frontend`** — Focused browser verification on the live editor route at `http://localhost:3000`, including slow upward return through the waveform transition.

## [2026-05-13] - Realtime Publication Setup

Library and Projects views were not seeing realtime updates because the `supabase_realtime` publication was empty. Subscriptions reached `SUBSCRIBED` but Postgres never emitted any logical replication events for `projects`/`jobs`/`speakers`, so newly-created projects only appeared after a manual refresh and the processing → completed status flip never arrived. Prior client-side hardening (filtered channels, retry, prepend ordering) could not surface this because the channel never delivered any payloads.

### Added

- **`infra/supabase/migrations/20260513010000_realtime_publication.sql`** — Adds `projects`, `jobs`, and `speakers` to the `supabase_realtime` publication, wrapped in an idempotent `DO` block guarded against duplicate adds so re-applies do not fail.

### Fixed

- New transcript projects now appear in the Library and Projects views without a manual refresh because Postgres now publishes the `INSERT` event the client was already subscribed to.
- The "Processing" badge flips to "Completed" within the realtime round-trip when the `derive_project_status` trigger updates `projects.status`, instead of waiting for the user to refresh.

### Notes

- Scope is INSERT and UPDATE only. Per the Supabase docs, filters are not applied to DELETE events, and with RLS enabled the DELETE payload's `old` record is restricted to primary keys regardless of `REPLICA IDENTITY`. The client already handles deletions optimistically in `useProjectsRealtime.deleteProject` / `useSpeakersRealtime.deleteSpeaker`, so this is sufficient for the reported symptoms.

### Tests

- **`frontend/__tests__/realtimePublication.test.ts`** — Locks in the migration contract: each realtime-published table is in the allowlist the migration iterates over, the `ALTER PUBLICATION` is issued via the dynamic-table template, and the add is guarded against duplicates so partial re-applies do not fail.

## [2026-05-13] - Inngest Dev Server Bump

Bumped the local Inngest dev server image so its protocol matches the v4.x Inngest SDK in the frontend. Every function run was being marked as failed with `error reading generator opcode response: RunComplete does not belong to Opcode values`, even though the underlying work (transcription, waveform, status transitions) executed successfully.

### Changed

- **`infra/docker-compose.dev.yml`** — Pinned `inngest/inngest` from `v0.27.0` to `v1.19.2`, which understands the opcode model emitted by `inngest@4.x` in the frontend. Existing CLI flags (`-u <url> --no-discovery`) remain compatible.

### Fixed

- Local Inngest dev-server runs for `handle-transcription-webhook`, `handle-transcription-completed`, `handle-transcription-requested`, `handle-transcription-failed`, `handle-transcription-timeouts`, and `handle-waveform-requested` no longer fail with an unknown-opcode error.
- The cascading failure where webhook "failures" emitted `transcription/failed` events that then failed with `Invalid transition: completed -> error` is gone — those failures were downstream of the protocol mismatch, not a real state-machine bug.

### Notes

- Production uses Inngest Cloud, which is on a current protocol version; this fix is local-development-only.

## [2026-05-13] - Atomic Transcript Segment Persistence

Moved webhook transcript persistence from multi-step row writes to a single Supabase RPC so segment, word, and speaker updates are applied atomically for each completed Deepgram webhook.

### Added

- **`infra/supabase/migrations/20260513000000_save_transcript_segments_rpc.sql`** — Added `save_transcript_segments(project_id, payload)` to delete existing transcript rows, upsert speakers, insert segments, insert words, and return persisted counts inside one database transaction.
- **`frontend/contracts/db.ts`** — Added Zod schemas and inferred types for the `save_transcript_segments` RPC payload and result.

### Changed

- **`frontend/lib/inngest/functions/handle-transcription-webhook.ts`** — The webhook handler now builds the canonical segment payload in TypeScript, pre-generates segment UUIDs, validates the payload, and calls the RPC once instead of issuing delete/upsert/insert calls in a loop.

### Tests

- **`frontend/__tests__/inngestHandlers.test.ts`** — Updated webhook coverage around RPC payload shape, no-words fallback behavior, replay skipping, malformed RPC summaries, and failure handling that avoids emitting completion when persistence fails.

## [2026-05-13] - Realtime Subscription Reliability

Removed the recurring REST polling that still ran after realtime subscriptions connected, then hardened the surrounding subscription flow so the Projects and Library views continue to update live without that background polling.

### Changed

- **`frontend/lib/supabase/realtime.ts`** — Removed recurring REST polling once a channel reaches `SUBSCRIBED`; the hook now performs a single resync fetch on subscribe and then relies on realtime until the channel drops.
- **`frontend/lib/supabase/realtime.ts`** — Polling is now limited to connecting/error fallback states, preserving the scalability goal of the filtered realtime subscription work.
- **`frontend/lib/supabase/hooks.ts`** — Project subscriptions now read the browser session first, then verify with `getUser()`, so the filtered `user_id` realtime channel can open promptly during navigation while still reconciling against the authenticated user.
- **`frontend/lib/supabase/hooks.ts`** — Project and job realtime lists opt into prepending incoming rows, matching their newest-first query ordering and keeping new transcripts visible in Library and Projects.
- **`frontend/lib/supabase/realtime.ts`** — Added an `insertPosition` option and a shared row merge path for realtime `INSERT` and `UPDATE` payloads, replacing existing rows by `id` and inserting new rows in the configured position.
- **`frontend/lib/supabase/realtime.ts`** — Realtime channel names now include a per-hook subscription id and retry nonce, giving overlapping subscriptions and retry attempts distinct topics while retaining the same row-level `filter`.
- **`frontend/lib/supabase/realtime.ts`** — Channel errors now retry with a fresh channel topic before settling into a disconnected state.

### Fixed

- Newly-created transcript projects now appear immediately in the Library and Projects views without a manual refresh.
- Processing projects now recover from missed realtime events through reconnect/error fallback polling and a one-shot subscribe resync, without reintroducing background polling while subscribed.
- The Projects page realtime indicator now stays in `connecting` while auth/subscription inputs are still loading instead of flashing `disconnected`.

### Tests

- **`frontend/__tests__/supabaseRealtime.test.tsx`** — Added regression coverage for prepend/merge behavior, duplicate replacement, no connected-state polling, initial connecting state, and channel retry.
- **`frontend/__tests__/supabaseHooks.test.tsx`** — Added regression coverage for session-seeded filtered project channels and distinct channel topics for overlapping project subscriptions.

## [2026-05-11] - Editor Audio Scroll Flow

Refined the editor waveform/player scroll behavior so the expanded waveform stays in the transcript flow until most of the player has scrolled away, while the collapsed mini scrubber remains available once the player is out of view.

### Changed

- **`frontend/app/editor/[id]/EditorScreen.tsx`** and **`frontend/components/CollapsibleWaveform.tsx`** — Split the collapsed mini scrubber into a standalone `MiniWaveformProgress` export and moved the expanded waveform/player shell into the transcript scroll container. The mini scrubber now overlays at the top of the editor and fades/pointer-disables based on collapse state instead of mounting only when collapsed.
- **`frontend/app/editor/[id]/hooks/useTranscriptSync.ts`** and **`frontend/app/editor/[id]/utils.ts`** — Replaced the fixed `scrollTop > 50` collapse trigger with a measured expanded-player height and a shared `shouldCollapseWaveform` threshold helper, so collapse timing tracks the actual player size.
- **`frontend/app/editor/[id]/hooks/useEditorPlayback.ts`** — Added expanded-player scrub state so the full waveform stays pinned while users drag/scrub it, then re-evaluates collapse state after the gesture ends.
- **`frontend/components/CollapsibleWaveform.tsx`** — Preserves the measured expanded waveform height while collapsed, preventing transcript layout jumps as the mini scrubber appears. The hidden mini scrubber is also removed from keyboard navigation while the expanded waveform is visible.

### Tests

- **`frontend/__tests__/collapsibleWaveform.test.tsx`**, **`frontend/__tests__/editor.test.tsx`**, **`frontend/__tests__/audioPlayer.test.tsx`**, **`frontend/__tests__/editor/useEditorPlayback.test.ts`**, and **`frontend/__tests__/editor/useTranscriptSync.test.ts`** — Updated coverage for the extracted mini scrubber, measured collapse threshold, pinned expanded-player scrub flow, collapsed-layout spacer behavior, hidden mini-scrubber focus behavior, and collapsed-transition height measurement.

## [2026-05-11] - Editor Small Fixes

Small editor polish pass covering issues 69 and 70.

### Fixed

- **`frontend/app/editor/[id]/components/EditorHeader.tsx`**, **`frontend/app/editor/[id]/components/TranscriptSegmentCard.tsx`**, and **`frontend/components/CaptureModal/CaptureModal.tsx`** — Replaced raw `dark:text-[#EAEAEA]` text colors with the Olivetti `dark:text-paper` design token.
- **`frontend/app/editor/[id]/components/TranscriptSegmentCard.tsx`** — Made same-speaker reassignment controls keyboard-reachable so consecutive segments from the same speaker can open the speaker assignment dialog without relying on hover.

### Tests

- **`frontend`** — `npm test -- --runInBand` (`32` suites / `315` tests passing)
- **`frontend`** — `npm run lint` (completed with existing warnings and no lint errors)

## [2026-05-11] - Hover-Reveal Speaker on Consecutive Segments

Restored per-segment speaker reassignment on cards inside a same-speaker run. Previously only the first card of a monologue exposed the click-to-change speaker affordance; subsequent cards hid the header entirely, so users could not retarget a single segment without going through the run's first card.

### Changed

- **`frontend/app/editor/[id]/components/TranscriptSegmentCard.tsx`** — `SegmentHeaderRow` now always renders the speaker button when `onSpeakerClick` is provided. On consecutive same-speaker cards it collapses to zero width with a negative margin offset so default spacing stays clean (no phantom indent before the timestamp), then expands on card hover with a width + opacity + slide-in animation. Reveal is non-interactive while collapsed (`pointer-events-none`, `aria-hidden`, `tabIndex={-1}`) so Testing Library's `getByRole` still matches a single speaker button and no hover-only tab stops are introduced.

### Accessibility

- Hover-reveal honors `prefers-reduced-motion` via `motion-reduce:transition-none` — the show/hide still fires but without the fade/slide/width animation.
- `aria-hidden` on the collapsed buttons is a deliberate scope choice: keyboard / AT users retain today's behavior (the duplicate buttons did not previously exist on those cards). A keyboard-accessible per-segment affordance is a follow-up.

### Tests

- **`frontend`** — `npx jest __tests__/editor.test.tsx` (30/30 passing — speaker popover and edit-button cases unaffected)
- **`frontend`** — `npm run lint` (no new warnings)

## [2026-05-11] - Waveform Branch Cleanup

Follow-up simplification pass over the waveform branch: deduplicated helpers, cut a re-render hot path in the audio engine, and removed narrating comments left over from the initial implementation.

### Changed

- **`frontend/infra/supabase/storage.ts`** — `getSignedMediaUrl` now accepts an optional bucket argument (defaults to `media`) and a shared `localizeSignedUrl` helper handles the `host.docker.internal → localhost` rewrite for both media and waveform routes.
- **`frontend/lib/audio/compute-peaks.ts`** — Promoted `WAVEFORM_BUCKET` and `buildWaveformObjectKey` from the Inngest handler so the route, the handler, and any future consumer share one source of truth.
- **`frontend/app/api/projects/[id]/waveform-url/route.ts`** and **`frontend/app/api/projects/[id]/media-url/route.ts`** — Routes now use the shared signed-URL and localization helpers instead of inlining `createSignedUrl` and string `replace`.
- **`frontend/lib/utils.ts`** — Added a single `formatClockTime(seconds, mode)` helper. `AudioPlayer`, `Waveform`, and `FloatingPlayerDeck` now use it instead of three near-duplicate seconds-to-clock formatters.
- **`frontend/app/editor/[id]/hooks/useEditorData.ts`** — Imports `WAVEFORM_ARTIFACT_VERSION` instead of hardcoding `z.literal(1)` in the artifact schema.
- **`frontend/lib/inngest/functions/handle-waveform-requested.ts`** — Replaced the nested-promise `ffmpegDone` block with `node:events.once(ffmpeg, 'close')`, and now imports the shared bucket/object-key helpers.
- **`frontend/core/transcription/start.ts`** — Reused a single `createAdminClient()` instance for the waveform claim and the rollback path instead of creating it twice.

### Fixed

- **`frontend/components/AudioPlayer.tsx`** — Quantized `timeupdate` handling to ~10Hz and skipped redundant `setCurrentTime` writes in `audioEngineOnly` mode, so sub-100ms native ticks no longer trigger React re-renders that propagate into the waveform tree.

### Tests

- **`frontend`** — `npm test -- --runInBand` (`32` suites / `315` tests passing)
- **`frontend`** — `npx tsc --noEmit`
- **`frontend`** — `npm run lint` (no new warnings)

## [2026-05-10] - Olivetti Waveform Player

Added the final Olivetti-style editor waveform while preserving the native `<audio>` playback architecture introduced after the WaveSurfer memory regression. Waveform rendering now uses small precomputed peak artifacts generated server-side, so long recordings keep bounded browser memory and the editor falls back to the lightweight flat player whenever peaks are unavailable.

### Added

- **`frontend/components/Waveform.tsx`** — Added a responsive vertical-bar waveform with two-layer active/inactive rendering, playhead knob, time ruler, click/drag scrubbing, keyboard scrubbing, and bounded bar count regardless of recording length.
- **`frontend/lib/audio/compute-peaks.ts`** and **`frontend/lib/audio/ffmpeg.ts`** — Added server-side helpers that probe media with `ffprobe`, stream PCM from `ffmpeg`, and aggregate fixed-size normalized peak artifacts without loading full audio into memory.
- **`frontend/lib/inngest/functions/handle-waveform-requested.ts`** — Added an Inngest waveform generation function that validates event payloads against the project row, signs media URLs server-side, uploads peak artifacts to Storage, and updates project waveform metadata.
- **`frontend/app/api/projects/[id]/waveform-url/route.ts`** — Added a signed URL route for private waveform artifacts with project ownership checks and strict artifact path validation.
- **`infra/supabase/migrations/20260510000000_add_waveform_columns.sql`** — Added waveform metadata columns on `projects` plus a DB trigger that prevents authenticated clients from mutating server-owned waveform fields.
- **`infra/supabase/migrations/20260510010000_add_waveforms_bucket.sql`** — Added a private `waveforms` Storage bucket for JSON peak artifacts, keeping waveform JSON separate from the audio/video-only media bucket.
- **`frontend/scripts/backfill-waveforms.ts`** and **`frontend/scripts/smoke-test-waveform-trigger.ts`** — Added operational scripts for retrying historical projects and smoke-testing the waveform trigger path.
- **`frontend/__tests__/computePeaks.test.ts`** and **`frontend/__tests__/waveform.test.tsx`** — Added focused coverage for peak aggregation and waveform UI behavior.

### Changed

- **`frontend/app/editor/[id]/EditorScreen.tsx`** and **`frontend/app/editor/[id]/hooks/useEditorData.ts`** — The editor now loads waveform artifacts for ready projects, renders the Olivetti waveform when peaks are available, and gracefully falls back to the existing flat player otherwise.
- **`frontend/components/AudioPlayer.tsx`** — Added an engine-only mode so the native audio element can drive playback while the waveform owns the visible scrubber, avoiding duplicate focusable sliders.
- **`frontend/components/CollapsibleWaveform.tsx`** — Updated the expanded waveform shell to match the Olivetti spacing, wider edge fades, and immersive header offset while keeping the collapsed mini-scrubber behavior.
- **`frontend/components/Waveform.tsx`** — Polished the waveform visual treatment with fixed-width bars, normalized display heights, timestamp ruler spacing, and a full-height playhead matching the maximum theoretical peak height.
- **`frontend/core/transcription/start.ts`** and **`frontend/lib/inngest/events.ts`** — Dispatch waveform generation alongside transcription start without letting waveform failures block transcription.
- **`frontend/next.config.mjs`**, **`frontend/package.json`**, and **`frontend/package-lock.json`** — Added and configured `ffmpeg`/`ffprobe` installer packages for server-side waveform generation.
- **`infra/supabase/config.toml`** — Added the local `waveforms` bucket configuration used by Supabase CLI.

### Fixed

- Prevented stale or failed waveform Inngest attempts from overwriting already-ready waveform rows.
- Fixed intermittent editor fallback to the old player caused by waveform artifacts being missing or stored in the wrong bucket during early local testing.

### Tests

- **`frontend`** — `npm run typecheck`
- **`frontend`** — `npm test -- --runInBand computePeaks.test.ts waveform.test.tsx startRouteIdempotency.test.ts inngestHandlers.test.ts editor.test.tsx`
- **`frontend`** — `npm test -- --runInBand collapsibleWaveform.test.tsx waveform.test.tsx`

## [2026-05-07] - Project Media Cleanup

Prevented deleted projects from leaving media files behind in Supabase Storage, and added a maintenance script for reconciling existing orphaned storage objects against live project records.

### Added

- **`frontend/scripts/cleanup-orphaned-media.mjs`** — Added a dry-run-first maintenance script that compares `projects.source_object_key` values with objects in the private `media` bucket, reports orphaned files and total bytes, and deletes them only when run with `--delete`.

### Changed

- **`frontend/lib/supabase/queries.ts`** — Updated project deletion to fetch `source_object_key`, remove the associated file from Supabase Storage, and only then delete the project row so existing database cascades can clean up related records.

### Operations

- Cleaned up existing orphaned media in remote Supabase Storage (`21` objects, `412.1 MB`) and local Supabase Storage (`1` object, `31.4 MB`).
- Verified both environments report `0` orphaned media objects after cleanup.

### Tests

- **`frontend`** — `npm run typecheck`
- **`frontend`** — `npm run lint` (completed with existing warnings and no lint errors)

## [2026-04-20] - Segments-Only Migration

Moved the transcription pipeline from chunk-backed transcript editing to canonical segment-backed editing. New transcriptions now request Deepgram paragraph metadata instead of utterances, build readable speaker-homogeneous segments from word-level diarization, persist enriched word metadata for future rebuild/debugging, and use those same segments for editor rendering, editing, speaker assignment, search/replace, and exports. The legacy chunk/consolidation layer has been removed from runtime code and schema cleanup is now covered by a Supabase migration.

### Added

- **`.docs/segments-only-migration-plan.md`** — Documented the phased migration from `chunks` to canonical `segments`, including builder invariants, rollout strategy, and deletion criteria.
- **`.docs/paragraphs-payload-example.json`** and **`.docs/utterances-payload-example.json`** — Added Deepgram payload examples used to compare paragraph-first and utterance-era response shapes during the migration.
- **`frontend/core/transcript/segment-builder.ts`** and **`frontend/core/transcript/text-utils.ts`** — Added a shared, versioned canonical segment builder that normalizes Deepgram words, paragraph hints, sentence-end hints, speaker labels, filler detection, silence gaps, and soft readability boundaries.
- **`infra/supabase/migrations/20260413000000_enrich_segments_words.sql`** — Added segment metadata columns (`is_edited`, `is_filler`, `algo_version`) and normalized word metadata (`speaker`, `speaker_confidence`, `punctuated_text`, `paragraph_index`, `sentence_end`).
- **`frontend/__tests__/segment-builder.test.ts`** — Added coverage for paragraph boundaries, speaker changes, partial/missing paragraph metadata, sentence-boundary preference, silence gaps, duration overrun behavior, filler marking, and speaker-homogeneous output.
- **`frontend/__tests__/exports/fetchExportData.test.ts`** — Added export-loader regression coverage proving exports read from `segments`, preserve order, handle auth/data errors, and do not regress to the old `chunks` table.

### Changed

- **`frontend/infra/deepgram/index.ts`** and **`frontend/contracts/webhook.ts`** — Switched Deepgram requests from `utterances=true` to `paragraphs=true`, expanded webhook schemas for paragraph/sentence metadata, and kept legacy utterance fields parseable only for compatibility.
- **`frontend/lib/inngest/functions/handle-transcription-webhook.ts`** — Reworked webhook ingestion to use channel-level words as speaker truth, build canonical segments at ingestion time, persist enriched word rows, and stop relying on utterance majority-speaker assignment.
- **`frontend/lib/inngest/functions/handle-transcription-webhook.ts`**, **`frontend/lib/inngest/functions/handle-transcription-completed.ts`**, and **`frontend/contracts/events.ts`** — Removed the consolidation step and simplified `transcription/completed` payloads to segment-only completion metadata.
- **`frontend/lib/supabase/queries.ts`**, **`frontend/lib/supabase/hooks.ts`**, **`frontend/lib/supabase/realtime.ts`**, **`frontend/contracts/db.ts`**, and **`frontend/contracts/editor.ts`** — Made `segments` the only live transcript row model, including segment text updates that mark `is_edited`, segment speaker reassignment, and segment-only realtime/query helpers.
- **`frontend/app/editor/[id]/*`** — Removed chunk/segment source-selection logic and the raw-segment “Mix Mode” banner so transcript rendering, inline editing, find/replace, playback sync, and speaker assignment all operate on canonical segments.
- **`frontend/core/exports/data.ts`**, **`frontend/core/exports/index.ts`**, and **`frontend/app/api/projects/[id]/export/*/route.ts`** — Updated DOCX/VTT export loading to read from `segments` and renamed the export view model from chunk terminology to segment terminology.
- **`frontend/scripts/test-e2e-transcription.ts`** and **`frontend/scripts/view-results.ts`** — Reworked manual inspection scripts to report segment/word/speaker output instead of chunk-era summaries.
- **`CLAUDE.md`**, **`PRD.md`**, **`README.md`**, and **`frontend/.env.example`** — Updated architecture and configuration docs to describe canonical segments and remove obsolete consolidation configuration.

### Removed

- **`frontend/core/transcript/consolidation.ts`**, **`frontend/core/transcript/consolidation-service.ts`**, **`frontend/__tests__/consolidation.test.ts`**, and consolidation scripts — Deleted the chunk consolidation implementation, tests, repair tooling, and manual consolidation runners.
- **`frontend/app/editor/[id]/components/MixModeBanner.tsx`** — Removed the degraded raw-segment editing banner now that segments are the normal editable transcript unit.
- **`frontend/contracts/db.ts`** and related frontend query/hooks/tests — Removed `Chunk`, `ChunkWord`, chunk update schemas, chunk query helpers, and chunk-facing editor/export fixtures.
- **`infra/supabase/seed.sql`** and **`infra/supabase/migrations/20260420000000_drop_chunks_and_consolidation.sql`** — Removed chunk seed data and added the schema cleanup migration that drops `chunks`, `chunk_words`, and `save_consolidated_chunks`.

### Migration Notes

- **Existing projects** — Pre-existing `segments` rows are raw Deepgram segments, not canonical-builder output. After this lands, the editor will surface those rows as-is. Any old project whose transcript still matters should be retranscribed so it gets canonical segments and enriched word metadata; otherwise readability and editing parity with new projects is not guaranteed.

### Tests

- **`frontend`** — `npm test -- --runInBand` (`30` suites / `301` tests passing)
- **`frontend`** — `npm test -- --runTestsByPath __tests__/exports.test.ts __tests__/exports/fetchExportData.test.ts` (`2` suites / `31` tests passing)
- **`frontend`** — `npm run typecheck`
- **`frontend`** — `npm run lint` (completed with existing warnings and no lint errors)

## [2026-04-02] - Tooltip Polish And Header Cleanup

Finished a small UI consistency pass by wiring the shared Radix tooltip provider into the app shell, replacing a handful of remaining native `title` tooltips in the library, projects, header, and floating player surfaces, and swapping one ad-hoc divider plus one global range reset for the shared primitives and current slider implementations already used by the editor. This keeps behavior intact while making the controls rely on the same wrapper layer introduced in the Radix migration.

### Changed

- **`frontend/app/layout.tsx`** — Wrapped the app shell in the shared `TooltipProvider` so tooltip-backed controls work consistently across the routed UI.
- **`frontend/components/ContextualHeader.tsx`** — Replaced native `title` attributes on the project breadcrumb, Export, Find & Replace, and Capture controls with the shared Radix tooltip wrapper.
- **`frontend/components/FloatingPlayerDeck.tsx`** — Replaced native `title` attributes on transport and playback-rate controls with the shared Radix tooltip wrapper.
- **`frontend/components/LibraryView.tsx`** — Added a Radix tooltip to the overflow-menu trigger while preserving the existing controlled `DropdownMenu` delete flow.
- **`frontend/app/projects/page.tsx`** — Added a Radix tooltip to the delete-project icon button in the projects list.
- **`frontend/app/editor/[id]/components/EditorHeader.tsx`** — Replaced the custom horizontal rule with the shared `Separator` primitive.
- **`frontend/app/globals.css`** — Removed the old global `input[type=range]` reset now that the active player and scrubber UIs use custom controls instead of native range inputs.
- **`frontend/__tests__/contextualHeader.test.tsx`**, **`frontend/__tests__/editor.test.tsx`**, and **`frontend/__tests__/libraryView.ui.test.tsx`** — Wrapped renders in `TooltipProvider` so the updated tooltip-backed controls continue to be exercised in tests.
- **`frontend/__tests__/editor/useSpeakerAssignments.test.ts`** and **`frontend/__tests__/editor/useTranscriptSearch.test.ts`** — Updated hook fixtures to match the current speaker-popover and search hook interfaces used by the editor.

### Tests

- **`frontend`** — `npm test -- --runInBand __tests__/contextualHeader.test.tsx __tests__/editor.test.tsx __tests__/libraryView.ui.test.tsx __tests__/editor/useSpeakerAssignments.test.ts __tests__/editor/useTranscriptSearch.test.ts` (`5` suites / `55` tests passing)
- **`frontend`** — `npm run typecheck`
- **`frontend`** — `npm run lint -- --quiet`
- **`frontend`** — `npm run build` remains blocked in this environment only by `next/font` Google Fonts fetch failures (`Inter`, `Newsreader`, `IBM Plex Mono`), with no new code-level build errors observed before the external fetch step

## [2026-04-02] - Radix Control Cleanup

Finished another small pass on the Radix migration by replacing a few remaining native labels and toggle/select controls in the editor and capture flows with the shared UI primitives. This keeps the existing behavior while making these surfaces visually and semantically consistent with the new Radix wrapper layer introduced earlier in the migration.

### Changed

- **`frontend/components/AudioPlayer.tsx`** — Replaced the native playback-rate `<select>` and adjacent text label with the shared `Select` and `Label` primitives while preserving the existing playback-rate update behavior.
- **`frontend/components/FindReplaceModal.tsx`** — Replaced the Match Case and Whole Word toggle buttons with the shared `Toggle` primitive so the find/replace controls use the same pressed-state semantics and styling system as the rest of the Radix migration.
- **`frontend/components/CaptureModal/CaptureDetails.tsx`** — Replaced the title label, disabled language select, and speaker-diarization preview control with the shared `Label`, `Select`, and `Switch` primitives while keeping the “coming soon” fields disabled.
- **`frontend/components/CaptureModal/FileDropZone.tsx`** — Replaced the file picker label with the shared `Label` primitive.
- **`frontend/components/CaptureModal/KeyTermsInput.tsx`** — Replaced the key-terms input label with the shared `Label` primitive.

### Tests

- **`frontend`** — `npm test -- --runInBand __tests__/findReplaceModal.ui.test.tsx __tests__/audioPlayer.test.tsx` (`2` suites / `15` tests passing)
- **`frontend`** — `npm test -- --runInBand __tests__/editor.test.tsx -t "treats accented letters as word characters in whole-word mode|treats Arabic letters as word characters in whole-word mode"` (`1` suite / `2` tests passing)
- **`frontend`** — `npm test -- --runInBand __tests__/captureModal.ui.test.tsx` (`1` suite / `3` tests passing)

## [2026-04-02] - Radix Overlay Migration

Migrated the remaining hand-rolled overlay surfaces to the shared Radix wrappers by moving the Library view overflow menu to `DropdownMenu` and the editor speaker-assignment surface to an editor-level `Popover` anchored with Radix virtual positioning. This phase preserves the existing delete-confirmation UX, keeps the speaker popover non-modal, and removes the last manual positioning and outside-dismiss logic from the speaker overlay shell.

### Added

- **`frontend/components/SpeakerPopoverContent.tsx`** — New content-only speaker assignment surface that keeps the existing search, assign, create, rename, and untag workflows while delegating overlay positioning and dismissal to the shared Radix popover wrapper.
- **`frontend/__tests__/libraryView.ui.test.tsx`** — New focused regression coverage for the Library view Radix dropdown behavior, including Escape dismissal, confirmed delete, and canceled delete preserving the open menu state.

### Changed

- **`frontend/components/LibraryView.tsx`** — Replaced the custom three-dot menu, manual outside-click/Escape listeners, and hand-rolled menu markup with a controlled Radix `DropdownMenu` while preserving the existing “cancel confirm keeps menu open” behavior.
- **`frontend/app/editor/[id]/hooks/useSpeakerAssignments.ts`** — Replaced raw `anchorRect` state with a stable `Measurable` virtual anchor, added a persistent `anchorRef` for Radix positioning, and fixed close behavior so the popover exit animation does not flash in the top-left corner after dismissal.
- **`frontend/app/editor/[id]/EditorScreen.tsx`** — Replaced the conditional inline speaker overlay render with an always-mounted controlled Radix `Popover`, including virtual anchoring, Radix-managed dismissal, and a named dialog surface for the speaker assignment UI.
- **`frontend/__tests__/editor/useSpeakerAssignments.test.ts`** — Updated hook fixtures from `anchorRect` to `anchorMeasurable` and added regression coverage for the stable virtual anchor ref used by the Radix popover.
- **`frontend/__tests__/editor.test.tsx`** — Added editor integration coverage for speaker popover focus-on-open and Escape dismissal, alongside the existing Find/Replace auto-close regression.

### Removed

- **`frontend/components/SpeakerPopover.tsx`** — Deleted after the speaker assignment overlay shell moved to `Popover` in `EditorScreen` and the remaining UI was extracted into `SpeakerPopoverContent`.

### Tests

- **`frontend`** — `npm run typecheck`
- **`frontend`** — `npm run lint` (completed with the repo’s existing pre-existing warnings; no new lint errors introduced by the overlay migration)
- **`frontend`** — `npm test -- --runInBand` (`29` suites / `307` tests passing)

## [2026-04-01] - Radix Dialog Migration

Migrated the app's three hand-rolled modal surfaces to the shared Radix Dialog wrapper, finished the Export modal's format-picker move to the shared Radix Radio Group wrapper, and removed the legacy focus-trap hook. This phase keeps the existing product behavior intact while deleting duplicated accessibility and scroll-management code from the modal shells.

### Added

- **`frontend/__tests__/findReplaceModal.ui.test.tsx`** — New focused regression coverage for the delayed ESC-close behavior in `FindReplaceModal`.
- **`frontend/__tests__/captureModal.ui.test.tsx`** — New focused interaction coverage for `CaptureModal` accessibility, idle dismissal, and upload-blocked dismissal behavior.

### Changed

- **`frontend/components/ExportModal.tsx`** — Replaced the custom dialog shell, focus trap, manual ESC handling, manual body scroll lock, and native radio controls with the shared `Dialog`, `DialogContent`, `DialogTitle`, `RadioGroup`, and `RadioGroupItem` wrappers. The modal still blocks dismissal while exporting and preserves the existing card-style format UI.
- **`frontend/components/FindReplaceModal.tsx`** — Replaced the custom dialog shell, focus trap, backdrop, and scroll lock with the shared Radix dialog wrapper while preserving the existing search-state-on-close behavior, match-navigation shortcuts, delayed ESC close flash, and the lighter `dark:bg-black/40` overlay treatment.
- **`frontend/components/CaptureModal/CaptureModal.tsx`** — Replaced the custom dialog shell, focus trap, manual ESC handling, and manual scroll lock with the shared Radix dialog wrapper while preserving the modal's higher screen position, existing child composition, and upload-in-progress dismissal guards.
- **`frontend/__tests__/exportModal.ui.test.tsx`** — Updated modal assertions to follow Radix focus behavior and removed checks tied to the deleted body `overflow` scroll-lock implementation.
- **`frontend/__tests__/editor.test.tsx`** — Removed Export modal scroll-lock assertions and added a regression test that verifies Find/Replace state is preserved when the dialog closes and reopens.

### Removed

- **`frontend/hooks/useFocusTrap.ts`** — Deleted after the last three modal consumers migrated to Radix-managed focus trapping.

### Tests

- **`frontend`** — `npm run typecheck`
- **`frontend`** — `npm run lint` (completed with the repo's existing pre-existing warnings; no new warnings introduced by the dialog migration)
- **`frontend`** — `npm test` (`28` suites / `299` tests passing)
- **`frontend`** — `npm run build` remains blocked in this environment only by `next/font` Google Fonts fetch failures (`Inter`, `Newsreader`, `IBM Plex Mono`), with no new code-level build errors introduced by the modal migration

## [2026-04-01] - Radix UI Foundation

Added the Phase 1 Radix UI foundation layer for the frontend by introducing shared wrapper primitives under `frontend/components/ui/`, a shared Tailwind class merge helper, and baseline animation keyframes for Radix-driven entrance and exit states. This branch is intentionally additive: the new UI primitives are available for follow-up migrations, but no existing feature surfaces have been switched over yet.

### Added

- **`frontend/components/ui/dialog.tsx`** — New Radix Dialog wrapper exports `Dialog`, `DialogTrigger`, `DialogPortal`, `DialogContent`, `DialogTitle`, `DialogDescription`, and `DialogClose` with Olivetti-styled defaults and an internally managed overlay.
- **`frontend/components/ui/popover.tsx`** — New Radix Popover wrapper exports `Popover`, `PopoverTrigger`, `PopoverAnchor`, `PopoverPortal`, and `PopoverContent` with default spacing, collision padding, and themed surface styling.
- **`frontend/components/ui/dropdown-menu.tsx`** — New Radix Dropdown Menu wrapper exports `DropdownMenu`, `DropdownMenuTrigger`, `DropdownMenuContent`, `DropdownMenuItem`, and `DropdownMenuSeparator`.
- **`frontend/components/ui/select.tsx`** — New Radix Select wrapper exports `Select`, `SelectTrigger`, `SelectValue`, `SelectContent`, `SelectItem`, `SelectGroup`, `SelectLabel`, and `SelectSeparator`, including a custom chevron icon and checkmark indicator.
- **`frontend/components/ui/radio-group.tsx`** — New Radix Radio Group wrapper exports `RadioGroup` and `RadioGroupItem` with default grid layout and themed focus styling.
- **`frontend/components/ui/switch.tsx`** — New Radix Switch wrapper export with themed checked and unchecked states.
- **`frontend/components/ui/toggle.tsx`** — New Radix Toggle wrapper export with shared pressed, hover, and focus styles.
- **`frontend/components/ui/label.tsx`** — New Radix Label wrapper export aligned to the app’s typography and disabled-state patterns.
- **`frontend/components/ui/separator.tsx`** — New Radix Separator wrapper export supporting horizontal and vertical layouts.
- **`frontend/components/ui/tooltip.tsx`** — New Radix Tooltip wrapper exports `TooltipProvider`, `Tooltip`, `TooltipTrigger`, and `TooltipContent`.
- **`frontend/lib/utils.ts`** — New shared `cn()` helper built from `clsx` and `tailwind-merge` for class composition across wrapper components.

### Changed

- **`frontend/package.json`** — Added Radix UI primitive packages plus `clsx` and `tailwind-merge`; the frontend Node engine floor is now intentionally `>=24.0.0`.
- **`frontend/package-lock.json`** — Lockfile refreshed for the new Radix, Floating UI, `clsx`, and `tailwind-merge` dependency graph.
- **`frontend/app/globals.css`** — Added shared `fadeIn`, `fadeOut`, `scaleIn`, `slideDown`, and `slideUp` keyframes for Radix wrapper animations.
- **`.docs/RADIX_UI_MIGRATION_PLAN.md`** — Expanded the Phase 1 plan with the exact wrapper surface, `cn()` utility, animation-keyframe setup, verification expectations, and the current migration guidance for existing modal/popover consumers.

### Tests

- **`frontend`** — `npm run typecheck`
- **`frontend`** — `npm run lint` (completed with the repo’s existing pre-existing warnings; no new wrapper-specific lint failures introduced)
- **`frontend`** — `npm test -- --runInBand` (`26` suites / `295` tests passing)
- **`frontend`** — `npm run build` remains blocked in this environment by `next/font` Google Fonts fetch failures (`Inter`, `Newsreader`, `IBM Plex Mono`), with no new code-level build errors observed before the external fetch step

## [2026-03-31] - Tech Stack Upgrade: Final Closure

Closed out the remaining tech-stack upgrade items by finishing the `@types/node` follow-up, making the local transcription verification script repeatable and Deepgram-ready, and updating the upgrade-status docs to reflect the verified final state.

### Changed

- **`@types/node`** 20.19.37 → 25.5.0
- **`frontend/package-lock.json`** — Lockfile refreshed for the Node type-definition upgrade.
- **`frontend/scripts/test-e2e-transcription.ts`** — The script now accepts a project id from CLI arg first, then `TEST_PROJECT_ID`, then the historical sample id fallback; it also uses `getMediaUrlForDeepgram()` so local Docker verification exercises the same publicly routable media URL path as the app.
- **`infra/start-local.sh`** — ngrok startup now uses a detached `nohup` launch and writes the current `DEEPGRAM_CALLBACK_URL` back into `infra/.env.docker` so local Docker verification stays aligned with the active tunnel.
- **`.docs/TECH_STACK_UPGRADE_PLAN.md`** — Rewritten from a “remaining work” snapshot into a final-status document: Inngest 4 and `@types/node` are marked complete, the completion checklist is closed, and the build acceptance rule now treats restricted-environment Google Fonts fetch failures as a documented external caveat rather than an app-code regression.

### Tests

- **`frontend`** — `npx tsc --noEmit`
- **`frontend`** — `npm test -- --runInBand` (`26` suites / `295` tests passing)
- **`frontend`** — `npm test -- --runInBand __tests__/deepgramWebhook.test.ts __tests__/inngestHandlers.test.ts` (`2` suites / `25` tests passing)
- **`frontend`** — `npm run build` remains blocked in this environment only by `next/font` Google Fonts fetch failures (`Inter`, `Newsreader`, `IBM Plex Mono`), with no new code-level build errors introduced by the final closure work
- **`frontend` / `infra`** — `./start-local.sh` plus `npx tsx --env-file=../infra/.env.docker scripts/test-e2e-transcription.ts 72d98ea6-f082-44d7-b4d3-ad4082f30292` completed successfully, producing `278` segments, `146` chunks, `5537` chunk words, and `13` speakers in `scripts/test-output-72d98ea6-f082-44d7-b4d3-ad4082f30292.json`

## [2026-03-31] - Tech Stack Upgrade: Phase 7 — Inngest 4

Upgraded the frontend Inngest integration from the v3 SDK line to Inngest 4.1.0, migrated function registration to the v4 trigger model, and tightened the failure-event contract so webhook and request failure paths still reach job or project error handling when no job ID can be resolved. This phase also refreshes local-development guidance so non-Docker work explicitly runs Inngest in dev mode.

### Added

- **`.docs/INNGEST_V4_PHASE_7_IMPLEMENTATION_PLAN.md`** — Implementation plan for the Inngest v4 migration, including trigger-model decisions, validation steps, and watch items.
- **`frontend/.env.example`** — New frontend local env template with `INNGEST_DEV=1` and Inngest key placeholders for non-Docker development.
- **`@inngest/test`** 1.0.0 added as a frontend dev dependency for v4-oriented function tests.
- **`frontend/.dockerignore`** — New Docker ignore file to keep local build contexts smaller and avoid copying local-only artifacts into the frontend image context.

### Changed

- **`inngest`** ^3.49.1 → ^4.1.0
- **`frontend/package-lock.json`** — Lockfile refreshed for the Inngest 4 dependency graph and new test helper package.
- **`frontend/infra/inngest/client.ts`** — Removed the v3 `EventSchemas().fromRecord(...)` client setup; added explicit dev-mode configuration and a typed `sendInngestEvent()` helper for app send sites.
- **`frontend/lib/inngest/events.ts`** — Reworked event definitions around v4 `eventType(...)` helpers with schema-backed trigger exports.
- **`frontend/contracts/events.ts`** — Updated `TranscriptionFailedDataSchema` so `jobId` can be omitted when webhook failure handling cannot resolve a job, matching real runtime behavior.
- **`frontend/lib/inngest/functions/*`** — Migrated all transcription handlers to the v4 `createFunction({ triggers }, handler)` shape while preserving retries, concurrency, and failure fallback behavior.
- **`frontend/core/transcription/start.ts`** and **`frontend/core/transcription/webhook.ts`** — Updated event send sites to use the new helper.
- **`frontend/__tests__/inngestHandlers.test.ts`** and **`frontend/__tests__/transcriptionTimeouts.test.ts`** — Reworked handler tests to use `InngestTestEngine` instead of reaching into function internals.
- **`frontend/__tests__/deepgramWebhook.test.ts`** and **`frontend/__tests__/startRouteIdempotency.test.ts`** — Updated mocks to follow the new `sendInngestEvent()` helper export.
- **`frontend/proxy.ts`** — Bypasses auth proxy handling for `/api/inngest` so dev-server sync and execution traffic is not redirected.
- **`frontend/package.json`** and **`infra/docker-compose.dev.yml`** — Updated local Inngest dev commands to use the current CLI invocation and explicit `--no-discovery` URL-based registration.
- **`infra/start-local.sh`**, **`README.md`**, and **`.gitignore`** — Refreshed local-dev docs and templates so `frontend/.env.example` is tracked and non-Docker development clearly documents `INNGEST_DEV=1`.

### Tests

- **`frontend`** — `npm test -- --runInBand __tests__/inngestHandlers.test.ts __tests__/transcriptionTimeouts.test.ts __tests__/deepgramWebhook.test.ts __tests__/startRouteIdempotency.test.ts`
- **`frontend`** — `npx tsc --noEmit`
- **`frontend`** — `npm run build` remains blocked in this environment by `next/font` Google Fonts fetch failures, with no remaining code-level Inngest migration errors observed before the external fetch step

## [2026-03-30] - Tech Stack Upgrade: Phase 6 — Zod 4

Upgraded Zod from 3.25.0 to 4.3.6 and adapted the schema layer to preserve the app's existing validation behavior under Zod 4. This branch introduces a shared UUID primitive to keep the project's legacy UUID-shape acceptance, updates `z.record()` usage for Zod 4 compatibility, and hardens first-error access at validation boundaries. No intended route-contract or domain-type changes.

### Added

- **`frontend/contracts/primitives.ts`** — New shared validation primitives module. Exports `UuidSchema` and `uuidString()` to preserve the project's existing UUID-shape validation semantics after Zod 4 tightened `z.string().uuid()`.

### Changed

- **`zod`** 3.25.0 → 4.3.6
- **`frontend/contracts/db.ts`** — Replaced direct `z.string().uuid()` usage with the shared UUID primitive across DB row and mutation schemas so existing project/job/speaker/segment identifiers continue to validate as before.
- **`frontend/contracts/webhook.ts`** — Switched webhook `project_id` and receipt `attempt_id` validation to the shared UUID primitive to keep Deepgram payload parsing behavior stable under Zod 4.
- **`frontend/contracts/events.ts`** — Updated event payload schemas to use the shared UUID primitive for `projectId`, `jobId`, and `userId`.
- **`frontend/contracts/state-machine.ts`** — Replaced `z.string().uuid('...')` with `uuidString('...')`; updated `z.record()` calls to the Zod 4-compatible two-argument form.
- **`frontend/app/api/projects/route.ts`** — Validation failure response now safely falls back to `'Invalid input'` if Zod returns no first issue message.
- **`frontend/app/api/webhooks/deepgram/route.ts`** — Partial `project_id` extraction now uses the shared UUID primitive; malformed-payload logging now safely falls back to `'Invalid input'`.
- **`frontend/core/transcription/transition.ts`** — Invalid transition input now safely falls back to `'Invalid input'` when no first Zod issue message is present.
- **`frontend/lib/inngest/functions/handle-transcription-webhook.ts`** — Stored Deepgram payload validation errors now safely fall back to `'Invalid input'` in the thrown error message.
- **`frontend/package-lock.json`** — Lockfile refreshed for Zod 4; `inngest` continues to resolve its own nested Zod 3 copy internally.

### Tests

- **`frontend`** — `npx tsc --noEmit`
- **`frontend`** — `npm test -- --runInBand` (`26` suites / `295` tests passing)
- **`frontend`** — `npm run build` remains blocked in this environment by `next/font` Google Fonts fetch failures, with no remaining code-level Zod or TypeScript errors

## [2026-03-30] - Tech Stack Upgrade: Phase 5 — Tailwind CSS 4

Upgraded Tailwind CSS from 3.4.7 to 4.2.2 and migrated the frontend styling setup from the legacy JS config model to Tailwind v4's CSS-first theme system. This branch updates design-token wiring, PostCSS integration, and renamed utility classes across the app UI. No intended product behavior changes; this is a styling/tooling migration.

### Added

- **`.docs/TAILWIND_V4_PHASE_5_UPGRADE_PLAN.md`** — Tailwind v4 migration plan documenting the upgrade steps, token migration targets, and post-upgrade verification checklist.
- **`@tailwindcss/postcss`** 4.2.2 added as a dev dependency for the Tailwind v4 PostCSS pipeline.

### Changed

- **`tailwindcss`** 3.4.7 → 4.2.2
- **`frontend/postcss.config.js`** — Replaced the legacy `tailwindcss` + `autoprefixer` plugin chain with the Tailwind v4 `@tailwindcss/postcss` plugin.
- **`frontend/app/globals.css`** — Replaced `@tailwind base/components/utilities` with `@import "tailwindcss"`; moved color, shadow, and font tokens into `@theme`; added the `@custom-variant dark` declaration and a base-layer border-color compatibility shim for the Tailwind v4 default border-color change.
- **`frontend/app/layout.tsx`** — Renamed Next font CSS variables to `--font-inter`, `--font-newsreader`, and `--font-ibm-plex-mono` to align with the new `@theme inline` token wiring.
- **Frontend UI components** — Updated Tailwind utility usage across auth, projects, editor, capture modal, library, sidebar, player, export, find/replace, and speaker popover surfaces to Tailwind v4-compatible class names and value syntax (for example `shadow-xs`, `rounded-xs`, `backdrop-blur-xs`, `bg-linear-to-*`, and `*(--var)` custom-property utilities).

### Removed

- **`autoprefixer`** — Removed from frontend dev dependencies because Tailwind v4 now bundles prefixing in the new pipeline.
- **`frontend/tailwind.config.ts`** — Deleted in favor of CSS-defined theme tokens in `frontend/app/globals.css`.

### Tests

- **`frontend`** — `npm run lint`

## [2026-03-29] - Tech Stack Upgrade: Phase 5 — TypeScript 6 + ES2025 Baseline

Upgraded TypeScript from 5.9.3 to 6.0.2 and modernized the compiler target from `es5` to `es2025`. Resolves the `Set` iteration build error introduced in Phase 4 and removes legacy ES5 workarounds. No runtime behavior changes.

### Changed

- **`typescript`** 5.9.3 → 6.0.2
- **`@types/node`** 20.11.30 → 20.19.37
- **`frontend/tsconfig.json`** — `target` changed from `es5` to `es2025`; removed redundant `baseUrl` option.
- **`frontend/infra/supabase/cookie.ts`** — `hasCookieWithNameOrChunks` now accepts `Iterable<string>` instead of `Set<string>`; unified equality and prefix check into a single loop.
- **`frontend/core/limits/rate-limit.ts`** — Replaced `Array.from()` ES5 workaround with direct `for...of` iteration on the Map.

### Fixed

- **Build failure from Phase 4**: `for...of` on a `Set` in `cookie.ts` no longer triggers TS2802 — the `es2025` target makes `Set` iteration native.

### Tests

- **`frontend/__tests__/deepgramWebhook.test.ts`** — Added explicit return types and parameter types to mock functions to satisfy TypeScript 6's stricter inference.
- **`frontend/__tests__/editor/useTranscriptMutations.test.ts`** — Removed unused `makeSeg` helper and `Seg` import.

---

## [2026-03-29] - Tech Stack Upgrade: Phase 4 — Next.js 16

Upgraded Next.js from 14.2.5 to 16.2.1, migrated to the ESLint flat-config format, hardened Supabase auth cookie resolution for chunked cookies and legacy cloud cookie names, and fixed spurious auth session warnings on the `/auth` page. No behavior changes to transcription or editor features.

### Added

- **`frontend/infra/supabase/cookie.ts`** — New shared cookie-resolution module. Exports `resolveSupabaseCookieName`, `getBrowserSupabaseCookieName`, and `getServerSupabaseCookieName`. Handles three cases in priority order: explicit `NEXT_PUBLIC_SUPABASE_COOKIE_NAME` env override → local `sb-local-auth-token` (with chunked-fragment detection) → legacy cloud `sb-{projectRef}-auth-token`.
- **`frontend/eslint.config.mjs`** — New ESLint flat config (Next.js 16 ships with ESLint 9 flat-config support; replaces the implicit `.eslintrc` approach).

### Changed

- **`next`** 14.2.5 → 16.2.1
- **`eslint-config-next`** → ^16.2.1 (version-aligned to Next.js)
- **`eslint`** ^9.39.4 added as a dev dependency (ESLint 9 flat-config era)
- **`engines.node`** set to `>=20.9.0` in `package.json` (Next.js 16 minimum)
- **`lint` script** `next lint` → `eslint .` (flat-config compatible invocation)
- **`frontend/next.config.mjs`** — Added `allowedDevOrigins` (Next.js 16 dev-server cross-origin restriction); auto-includes the `DEEPGRAM_CALLBACK_URL` host when set so webhook callbacks are not blocked in local Docker.
- **`frontend/middleware.ts` → `frontend/proxy.ts`** — Renamed file and exported function (`middleware` → `proxy`); integrated `getServerSupabaseCookieName()` for consistent cookie resolution across request, client, and server paths.
- **`frontend/infra/supabase/client.ts`** — Replaced hardcoded `NEXT_PUBLIC_SUPABASE_COOKIE_NAME || 'sb-local-auth-token'` fallback with `getBrowserSupabaseCookieName()`.
- **`frontend/infra/supabase/server.ts`** — Replaced hardcoded cookie-name fallback with `getServerSupabaseCookieName(supabaseUrl, cookieStore.getAll())`.
- **`frontend/components/ContextualHeader.tsx`** — Skips Supabase session fetch on auth routes to avoid spurious session-resolution warnings; `useEffect` dependency updated to `[isAuthRoute]`.
- **`frontend/components/Sidebar.tsx`** — Early-returns from the user-fetch `useEffect` when on an auth route; `useEffect` dependency updated to `[isAuthRoute]`.

### Fixed

- **Chunked auth cookies**: Long Supabase sessions split into browser cookie chunks (`sb-local-auth-token.0`, `.1`, …) are now detected correctly — auth is no longer lost after large sessions.
- **Auth session warning on `/auth`**: `ContextualHeader` and `Sidebar` no longer attempt to resolve a Supabase session on the auth page, eliminating spurious console warnings on first load.

### Tests

- **`frontend/__tests__/supabaseCookie.test.ts`** — New test file covering `resolveSupabaseCookieName`: explicit override, local cookie present, legacy cloud cookie, chunked-cookie detection, and default fallback.
- **`frontend/__tests__/contextualHeader.test.tsx`** — Added coverage for auth-route session-skip behavior.
- **`frontend/__tests__/editor.test.tsx`** — Updated to align with Next.js 16 / auth-flow changes.

---

## [2026-03-27] - Tech Stack Upgrade: Phase 3 — React 19

Upgraded the React ecosystem from 18.3.1 to 19.2.4, migrated all ref patterns to React 19 conventions, and aligned test infrastructure. No behavior changes.

### Changed

- **`react`** 18.3.1 → ^19.2.4
- **`react-dom`** 18.3.1 → ^19.2.4
- **`@types/react`** 18.2.66 → ^19.2.14
- **`@types/react-dom`** 18.2.22 → ^19.2.3
- **`@testing-library/react`** 14.3.1 → ^16.3.2 (React 19-compatible)
- **`@testing-library/dom`** ^10.4.1 added (now an explicit peer dep)
- **`package.json` overrides`** — added to force `@supabase/auth-ui-react` to resolve React 19 peers
- **`React.MutableRefObject` → `React.RefObject`** in `EditorHeader`, `TranscriptList`, `TranscriptSegmentCard`, `useEditorPlayback`, `useUserScrollDetection` — React 19 unifies both types
- **`__mocks__/react-virtuoso.tsx`** — `Virtuoso` converted from `forwardRef` wrapper to plain function with `ref` as a prop (React 19 refs-as-props model)
- **`frontend/components/AudioPlayer.tsx`** — converted from anonymous arrow function to named function inside `forwardRef`; removed now-redundant `displayName` assignment
- **`__mocks__/AudioPlayer.tsx`** — aligned to named function form for React 19 consistency

### Fixed

- **AudioPlayer callback-ref wiring** — imperative `AudioPlayerRef` handle is now delivered correctly to callback refs (used by the editor playback hook) under React 19's updated `forwardRef` semantics

### Tests

- **`frontend/__tests__/audioPlayer.test.tsx`** — updated ref types from `React.ElementRef<typeof AudioPlayer>` to the exported `AudioPlayerRef` type; added "exposes the imperative player handle to callback refs used by the editor" regression test

---

## [2026-03-26] - Tech Stack Upgrade: Phase 2 — Jest 30

Upgraded the test infrastructure from Jest 29 to Jest 30. Isolated to dev dependencies; no app code changes. All 25 suites / 288 tests remain green.

### Changed

- **`jest`** 29.7.0 → 30.3.0 (pinned exact)
- **`jest-environment-jsdom`** 29.7.0 → 30.3.0 (pinned exact)
- **`@types/jest`** 29.5.12 → 30.0.0 (pinned exact)
- **`frontend/__tests__/exportModal.ui.test.tsx`** — replaced removed `jest.SpyInstance` type with `ReturnType<typeof jest.spyOn>`
- **`frontend/__tests__/exports.test.ts`** — updated stale CLI flag comment `--testPathPattern` → `--testPathPatterns` (renamed in Jest 30)

---

## [2026-03-26] - CaptureModal Decomposition

Broke the 528-line monolithic `frontend/components/CaptureModal.tsx` into a folder-based component with focused sub-components, a shared constants/types module, and a dedicated form-state hook. No behavior changes; barrel export preserves all existing import paths.

### Added

- **`frontend/components/CaptureModal/`** — New folder-based component structure:
  - `CaptureModal.tsx` — Slim orchestration shell; composes sub-components and wires context/hooks.
  - `FileDropZone.tsx` — Drag-and-drop file target with MIME validation and visual feedback.
  - `CaptureDetails.tsx` — Language, diarization, and key-terms settings section.
  - `CaptureFooter.tsx` — Submit / Cancel footer with upload-state button text logic.
  - `KeyTermsInput.tsx` — Chip-based key-term input with add/remove controls and tag display.
  - `useCaptureForm.ts` — Form state hook encapsulating file selection, key-term management, and upload orchestration.
  - `shared.ts` — Shared constants and pure helpers (`MAX_KEY_TERMS`, `formatFileSize`).
  - `index.ts` — Barrel re-export so `@/components/CaptureModal` resolves identically to before.

### Removed

- **`frontend/components/CaptureModal.tsx`** — Monolithic 528-line file deleted; superseded by the folder structure above.

## [2026-03-25] - Clear Boundaries Architecture

Restructured `frontend/` into three explicit architectural layers — `contracts/`, `infra/`, and `core/` — and extracted business logic from the three fat route handlers into dedicated application services. No behavior changes; TypeScript import resolution confirms full coverage.

### Added

- **`frontend/contracts/`** — New Zod schema layer (rename of `lib/schemas/`). Single source of truth for all runtime-validated types and inferred TypeScript interfaces:
  - `contracts/db.ts` — DB row/insert/update shapes + status enums (absorbs `lib/supabase/types.ts` DB row re-exports)
  - `contracts/api.ts` — Request body schemas (`CreateProjectBodySchema`)
  - `contracts/events.ts` — Inngest event payload schemas
  - `contracts/webhook.ts` — Deepgram wire-format schemas
  - `contracts/editor.ts` — Editor pipeline data schemas
  - `contracts/state-machine.ts` — `TransitionJobInputSchema`
- **`frontend/infra/`** — New true-adapter layer for external service wrappers:
  - `infra/supabase/{admin,client,server,storage}.ts` — Supabase client factories
  - `infra/deepgram/index.ts` — Deepgram API client
  - `infra/inngest/client.ts` — Inngest client
- **`frontend/core/`** — New domain logic + application service layer:
  - `core/transcription/machine.ts` — State machine (moved from `lib/state-machine.ts`)
  - `core/transcription/transition.ts` — Job transition application service (moved from `lib/supabase/transition.ts`)
  - `core/transcription/start.ts` — Start-transcription application service (extracted from `POST /api/projects/[id]/start`)
  - `core/transcription/webhook.ts` — Deepgram webhook handler service (extracted from `POST /api/webhooks/deepgram`)
  - `core/transcript/consolidation.ts` — Consolidation algorithm (moved from `lib/consolidation.ts`)
  - `core/transcript/consolidation-service.ts` — Consolidation orchestration (moved from `lib/inngest/consolidation-service.ts`)
  - `core/exports/{index,data}.ts` — Export generation logic (moved from `lib/exports.ts` + `lib/exports/`)
  - `core/limits/rate-limit.ts` — Rate limiter (moved from `lib/rate-limit.ts`)
  - `core/projects/create.ts` — Create-project application service (extracted from `POST /api/projects`)
- **`.docs/V3_PHASE1_CLEAR_BOUNDARIES_PLAN.md`** — Architecture plan documenting the layer boundaries, current → target file mapping, and enforcement rules.

### Changed

- **Route handlers thinned** — `POST /api/projects`, `POST /api/projects/[id]/start`, and `POST /api/webhooks/deepgram` are now thin shells: auth → Zod parse → call `core/` service → return response. No `from()` calls or business logic in routes.
- **All consumers updated** — 65 files updated from `@/lib/schemas/` → `@/contracts/`, `@/lib/supabase/{admin,client,server,storage}` → `@/infra/supabase/`, `@/lib/deepgram` → `@/infra/deepgram`, `@/lib/inngest/client` → `@/infra/inngest/client`, and core module paths throughout tests, Inngest functions, components, and scripts.

### Removed

- **`frontend/lib/schemas/`** — All 6 files deleted; superseded by `contracts/`.
- **`frontend/lib/supabase/types.ts`** — DB row re-exports merged into `contracts/db.ts`; file deleted.
- **`frontend/lib/supabase/{admin,client,server,storage}.ts`** — Moved to `infra/supabase/`.
- **`frontend/lib/deepgram.ts`** — Moved to `infra/deepgram/index.ts`.
- **`frontend/lib/inngest/client.ts`** — Moved to `infra/inngest/client.ts`.
- **`frontend/lib/inngest/consolidation-service.ts`** — Moved to `core/transcript/consolidation-service.ts`.
- **`frontend/lib/state-machine.ts`** — Moved to `core/transcription/machine.ts`.
- **`frontend/lib/supabase/transition.ts`** — Moved to `core/transcription/transition.ts`.
- **`frontend/lib/consolidation.ts`** — Moved to `core/transcript/consolidation.ts`.
- **`frontend/lib/exports.ts`** + **`frontend/lib/exports/`** — Moved to `core/exports/`.
- **`frontend/lib/rate-limit.ts`** — Moved to `core/limits/rate-limit.ts`.

## [2026-03-23] - Zod Schema Layer

### Added

- **Central Zod schema directory**: Added `frontend/lib/schemas/` as the single source of truth for all runtime-validated types, replacing hand-written TypeScript interfaces scattered across the codebase.
  - `schemas/db.ts` — Zod schemas + inferred types for all DB row/insert/update shapes (`Project`, `Job`, `Speaker`, `Segment`, `Chunk`, `Word`, `ChunkWord`, `WatchlistTerm`) and status enums (`JobStatusSchema`, `ProjectStatusSchema`).
  - `schemas/webhook.ts` — Zod schemas for Deepgram wire types (`DeepgramWebhookPayloadSchema`, `DeepgramAsyncResponseSchema`, `DeepgramWordSchema`, `DeepgramUtteranceSchema`, `WebhookReceiptInsertSchema`).
  - `schemas/events.ts` — Zod schemas for all four Inngest event payloads (`TranscriptionRequestedData`, `TranscriptionWebhookData`, `TranscriptionCompletedData`, `TranscriptionFailedData`).
  - `schemas/state-machine.ts` — `TransitionJobInputSchema` for validating `transitionJob()` call-sites at runtime.
  - `schemas/editor.ts` — `EditorWordSchema`, `EditorChunkSchema`, `EditorSegmentSchema`, `EditorProjectSchema`, `EditorSpeakerSchema` for the editor data pipeline.
  - `schemas/api.ts` — `CreateProjectBodySchema` for the `POST /api/projects` request body.
- **Schema-level tests**: Added `frontend/__tests__/schemas.test.ts` covering `CreateProjectBodySchema`, `DeepgramWebhookPayloadSchema`, `DeepgramAsyncResponseSchema`, `TransitionJobInputSchema`, and `JobStatusSchema`/`ProjectStatusSchema` enum validation.
- **Project route unit tests**: Added `frontend/__tests__/createProject.test.ts` with request-level tests for the `POST /api/projects` handler (missing filename, empty filename, valid body, key-term passthrough).

### Changed

- **`frontend/lib/supabase/types.ts`**: Converted from a large hand-written type file to a thin re-export barrel. All types (`Project`, `Job`, `JobSummary`, `Speaker`, `Segment`, `Chunk`, etc.) now re-exported from `@/lib/schemas/db` and `@/lib/schemas/editor`. `Json` kept as a plain TypeScript type.
- **`frontend/lib/state-machine.ts`**: `JobStatus` and `ProjectStatus` are now `z.infer<>` derivations from `JobStatusSchema`/`ProjectStatusSchema` instead of manually maintained string unions.
- **`frontend/lib/supabase/transition.ts`**: `transitionJob()` now runs `TransitionJobInputSchema.safeParse()` at the entry point, returning `{ outcome: 'invalid' }` early on malformed input before touching the database.
- **`frontend/lib/deepgram.ts`**: Removed all locally defined interfaces (`DeepgramResponse`, `DeepgramWord`, `DeepgramUtterance`, `DeepgramAsyncResponse`); now re-exports from `@/lib/schemas/webhook` as the single source of truth.
- **`frontend/lib/inngest/events.ts`**: `TranscriptionEvents` data shapes now point to Zod-derived types from `@/lib/schemas/events` instead of inline object type literals.
- **`frontend/app/api/projects/route.ts`**: Request body now validated with `CreateProjectBodySchema.safeParse()`, returning `400` with a structured error on invalid input.
- **`frontend/app/api/webhooks/deepgram/route.ts`**: Webhook payload now validated with `DeepgramWebhookPayloadSchema.safeParse()`, returning `400` on structurally invalid payloads before any downstream processing.
- **`frontend/app/editor/[id]/hooks/useEditorData.ts`**: Added non-blocking `safeParse` validation for transcript items (`ChunkSchema`/`SegmentSchema`), speakers (`EditorSpeakerSchema`), and project (`EditorProjectSchema`), logging schema mismatches as warnings without breaking the UI.
- **`frontend/app/editor/[id]/types.ts`**: `Seg` type broadened from `Chunk & { words? }` to `(Chunk | Segment) & { words? }` to reflect that the editor can render both chunk and segment sources.
- **`frontend/package.json`**: Added `zod` as a production dependency.

## [2026-03-21] - Deepgram Webhook Idempotency

### Added

- **Webhook receipt tracking**: Added `infra/supabase/migrations/20260321000000_webhook_receipts.sql` to persist one receipt per Deepgram `request_id`, including attempt ownership, lease timing, processing status, and last-error metadata for webhook recovery.
- **Replay-path regression coverage**: Expanded `frontend/__tests__/deepgramWebhook.test.ts` with receipt-aware tests covering completed duplicates, fresh in-flight duplicates, stale takeovers, lost takeover races, downstream failure cleanup, and finalize-failure behavior.

### Changed

- **Webhook route idempotency flow**: `frontend/app/api/webhooks/deepgram/route.ts` now claims a receipt before persisting the payload, returns `200` for already completed duplicates, returns `503` for active in-flight duplicates and lost takeover races, reclaims stale/failed receipts, and marks failures against the owning `attempt_id`.
- **Replay guard in webhook handler**: `frontend/lib/inngest/functions/handle-transcription-webhook.ts` now checks the resolved job status before replaying a webhook event and skips transcript reprocessing when the job is already completed.

### Fixed

- **Duplicate callback handling**: Repeated Deepgram callbacks no longer re-enqueue the normal downstream flow once the webhook has already been durably accepted or is still being processed by another attempt.
- **Partial-failure recovery**: The webhook path now leaves enough receipt state behind to retry safely after transient database errors, stale attempts, or route-level failures without silently losing ownership.

## [2026-03-20] - Inngest Functions Modularization

### Refactored

- **Inngest functions split**: Broke the 856-line monolithic `frontend/lib/inngest/functions.ts` into a `functions/` directory with one file per handler, a shared helper module, and a barrel `index.ts`. No consumer changes required — `@/lib/inngest/functions` resolves identically via TypeScript directory index resolution.
  - `functions/_shared.ts` — `TranscriptionFailurePayload` type + `writeTranscriptionFailureFallback()` helper
  - `functions/handle-transcription-requested.ts` — Deepgram async API call + job status update
  - `functions/handle-transcription-webhook.ts` — Webhook parsing, segment/word storage, consolidation
  - `functions/handle-transcription-completed.ts` — Job completion + project duration update
  - `functions/handle-transcription-failed.ts` — Error classification + job/project error status
  - `functions/handle-transcription-timeouts.ts` — Cron-based stale job detection and timeout marking
  - `functions/index.ts` — Barrel re-exports for all 5 handlers

### Fixed

- **Fail-closed job lookup in failure handler**: `handle-transcription-failed.ts` now inspects the Supabase query error when looking up a job by project ID (fallback path when no `jobId` is provided). Previously the error was silently ignored, causing the handler to fall through to a project-only status update and leave the job stuck. Now throws on query error, triggering Inngest retry.

## [2026-03-19] - Transcription State Machine Rollout

### Added

- **State machine core**: Added `frontend/lib/state-machine.ts` as the shared source of truth for valid job statuses, transition validation, terminal-state checks, and derived project status rules.
- **Transition layer**: Added `frontend/lib/supabase/transition.ts` to centralize job status transitions through the `transition_job_status` RPC, including idempotent replay handling, conflict detection, and degraded-path `forceJobError()` support.
- **Database enforcement**: Added a new state-machine migration set under `infra/supabase/migrations/` to normalize legacy status/type values, enforce valid status constraints, derive `projects.status` from transcription jobs via triggers, audit job transitions in `job_events`, reconcile `failed_events`, backfill project status, and allow authoritative late completion recovery.
- **Regression coverage**: Added `frontend/__tests__/stateMachine.test.ts` and `frontend/__tests__/transitionJob.test.ts` plus expanded lifecycle tests for the start route, Deepgram webhook handling, Inngest completion/failure handlers, and timeout transitions.

### Changed

- **Derived project status model**: Transcription lifecycle code now treats `projects.status` as a database-derived value instead of manually mutating it from each application code path.
- **Start route behavior**: `frontend/app/api/projects/[id]/start/route.ts` now relies on job insert triggers to queue a project, handles the one-active-job unique index explicitly, and falls back through `forceJobError()` if the Inngest dispatch fails after job creation.
- **Inngest lifecycle transitions**: `frontend/lib/inngest/functions.ts` now moves jobs through `processing`, `completed`, and `error` via the transition layer, preserves payload metadata during timeout/completion updates, and leaves project status derivation to the database trigger.
- **Webhook failure handling**: `frontend/app/api/webhooks/deepgram/route.ts` now routes job failures through `forceJobError()` and records unresolved webhook failures in `failed_events` when a project can be identified but no active job can be resolved.
- **Status vocabulary cleanup**: Frontend status checks and Supabase types now use the canonical `queued` / `processing` / `completed` / `error` values only, removing legacy `failed` and `complete` handling from active code paths.
- **Operational scripts**: `frontend/scripts/run-consolidation.ts` and `frontend/scripts/test-e2e-transcription.ts` were updated to use the canonical `transcription` job type and state-machine-friendly completion flow.

### Fixed

- **Late success recovery**: Completion handling now supports Deepgram success arriving before the request flow marks a job `processing`, or after a local timeout/error path pessimistically marked the job as failed.
- **Project/job desynchronization risk**: Project state can no longer drift independently from job state across the start route, webhook path, timeout handler, and completion handler.
- **Idempotent replay resilience**: Duplicate lifecycle events now resolve as benign no-ops where possible instead of overwriting terminal states or surfacing false failures.

## [2026-03-15] - Editor Decomposition Refactor

### Added

- **Editor route decomposition plan**: Added `.docs/EDITOR_DECOMPOSITION_PLAN.md` to capture the approved extraction strategy, boundaries, and test targets for the editor refactor.
- **Editor orchestration layer**: Added `EditorScreen` as the client-side composition boundary for editor data loading, playback, transcript sync, search, speaker actions, and title editing.
- **Editor-local modules**: Added route-local `types.ts` and `utils.ts` to hold shared editor types, timing/search constants, formatting helpers, and word-timing utilities.
- **Focused editor hooks**: Added extracted hooks for data loading, playback, transcript sync, search, inline mutations, speaker assignment, keyboard shortcuts, title editing, and user-scroll detection.
- **Focused editor components**: Added extracted editor-local components for the header, transcript list, transcript segment card, mix-mode banner, and sync-to-audio button.
- **Hook-level regression coverage**: Added editor tests for playback fallback behavior, speaker assignment rollback, transcript mutations, transcript search, transcript sync, and shared editor utilities.

### Changed

- **Editor route wrapper**: `frontend/app/editor/[id]/page.tsx` is now a thin wrapper that renders `EditorScreen` instead of containing the full editor implementation inline.
- **Editor architecture**: The previous monolithic editor page was split into route-local hooks and components without changing the editor’s public route or feature set.
- **AudioPlayer test mapping**: Generalized the Jest `AudioPlayer` mapper to support extracted editor imports from multiple relative depths.
- **Speaker rollback flow**: Speaker reassignment rollback now uses the shared `reloadTranscript()` helper from the data hook instead of duplicating transcript reload logic inside the speaker hook.

### Fixed

- **Follow-mode recentering after scrubbing**: Restored the previous active-segment fallback after mini-scrub and player drag end, so transcript follow mode still recenters correctly when playback lands in gaps between transcript segments.
- **Decomposition cleanup**: Removed dead refs and dead cleanup code left behind in the extracted editor data hook.

## [2026-03-09] - Editor Load Performance & Edge Case Coverage

### Added

- **Parallelized data fetching in editor**: Audio source is set immediately while transcript data loads in parallel, improving perceived load time
- **Edge case test coverage**: 5 new tests covering transcript fetch failures, media URL failures, silent secondary data failures, and empty transcript data
- **Optimistic audio loading**: Audio can start buffering before transcript data resolves

### Changed

- **Editor data loading order**: `setAudioSrc` now happens before awaiting transcript resolution
- **Secondary data fetching**: Speakers and project metadata are fire-and-forget after transcript loads, with errors silently ignored
- **Test assertion**: Fixed scrollTo behavior assertion to match `'auto'` implementation

## [2026-03-09] - Scrubbing & Navigation UX Improvements

### Added

- **Scroll to Top Shortcut:** The project title in the header is now a clickable button that instantly scrolls the transcript back to the top.
- **Pause-on-Scrub Behavior:** Audio playback now automatically pauses while scrubbing (via dragging the scrubber or the audio progress bar) and resumes when released, ensuring a smoother user experience.

### Changed

- **Immediate Scrubbing:** Removed the double-click delay on the waveform scrubber, making click-to-seek and drag-to-scrub interactions instantly responsive.
- **Drag Visual Feedback:** Added real-time visual feedback to the scrubber bar while dragging, disabling CSS transitions temporarily to ensure the playhead perfectly tracks the mouse cursor.
- **Simplified Waveform Interaction:** Removed the "double-click to expand" functionality from the bottom mini-waveform to prioritize reliable, instant scrubbing.

## [2026-03-05] - Transcript Virtualization

### Added

- **`react-virtuoso` integration:** Replaced static DOM rendering of transcript segments with a virtualized list for massive performance gains on long transcripts (1hr+).
- **`customScrollParent` usage:** Kept the existing outer scroll container, preserving all existing scroll event listeners (waveform collapse, user scroll detection) without disruption.
- **Smart scrolling for Follow Mode:** Follow-mode now uses `smooth` scroll when playback advances to a nearby segment, but snaps `instant`ly when the user scrubs far away to prevent dizzying scroll animations.

### Changed

- **Sync to Audio button:** Now uses Virtuoso's `scrollToIndex` instead of direct DOM `scrollIntoView`.
- **Find/Replace navigation:** Jumping between search matches now uses `scrollToIndex` for instant navigation.
- **Sync direction detection:** `rangeChanged` callback now detects if the active segment is above or below the viewport, updating the ↑/↓ arrow on the sync button.

### Fixed

- **Scroll Container re-renders:** Wrapped the `scrollParent` ref callback in `useCallback` to prevent React from unnecessarily re-creating the function (and triggering double re-renders of the virtualizer) on every audio playback tick.
- **Stale Sync Direction:** Added a secondary effect to recompute the sync direction arrow when audio advances while the user isn't scrolling (since `rangeChanged` only fires on scroll).
- **Test Environment:** Created a `__mocks__/react-virtuoso.tsx` mock for JSDOM to ensure all 14 editor tests continue to pass without a real DOM renderer.
- **Smart Scroll Detection:** Added robust tracking for `SCROLL_INTENT_KEYS` (Arrows, Page Up/Down, Home, End) to reliably disable follow mode on keyboard scrolling, ignoring events within editable inputs.
- **Programmatic Scroll Tracking:** Differentiated programmatic scrolls (like returning to top) from user scrolls via strict timeouts, preventing the app from accidentally disengaging follow mode.
- **Dependencies:** Updated `baseline-browser-mapping` to resolve Next.js build warnings.

## [2026-02-15] - V2 Design Overhaul (Olivetti)

Complete UI overhaul of the transcription app, implementing the **Olivetti** design system across 8 phases plus extra polish. Also includes legacy code removal and doc updates.

### Added — Spec Lock (Phase 1)

- **Design system specification**: Confirmed Find/Replace modal behavior, placeholder approach for Recent Projects, and comprehensive design token documentation.
- **Architectural decisions**: Sidebar + contextual header layout, Library as landing page, Capture as modal, Tailwind `dark` class migration.
- **Component inventory**: Documented all UI components with phase assignments and implementation notes.
- **Accessibility planning**: Focus management, keyboard shortcuts, ARIA labels, color contrast verification, reduced motion support.

### Added — Design System Foundation (Phase 2)

- **Tailwind token palette:** `paper`, `ink`, `warm-highlight`, `trust-blue`, `ember-red`, `player-blue`, `night-*`, `studio-dark`.
- **Fonts via `next/font`:** Inter, Newsreader, IBM Plex Mono.
- **Paper noise texture**, custom scrollbar, glassmorphism modals (`/45` to `/90` opacity + `backdrop-blur`).
- **Theme migration** from `data-theme` to Tailwind `dark` class with `localStorage` persistence.

### Added — App Shell + Routing (Phase 3)

- **`Sidebar.tsx`**: Collapsible sidebar (`w-16` ↔ `w-64`), navigation, user section, integrated theme toggle.
- **`ContextualHeader.tsx`**: View-aware header with search, Capture, Export, and Find & Replace buttons.
- **`ModalContext.tsx`**: Global modal state context.
- **Layout restructured** to sidebar + contextual header shell.
- **`/` is now Library**; `/upload` redirects to Library and auto-opens Capture modal.

### Added — Library View (Phase 4)

- **`LibraryView.tsx`**: Real project data, duration formatting ("X mins" / "X hr Y mins"), status badges, delete with confirmation dialog.
- **Library requires authentication**; post-login redirect changed to `/` (Library).

### Added — Capture Modal (Phase 5)

- **`CaptureModal.tsx`**: Drag-and-drop upload, file type validation, key-term chips, Language/Diarization "Coming soon" fields.
- **`useCapture.ts` hook**: Upload → create project → set `source_object_key` → start transcription, with automatic rollback on failure.
- **Client-side MIME normalization** for browser alias handling (e.g., `audio/x-m4a` → `audio/mp4`).
- **Granular capture outcomes**: `started` vs `saved_needs_retry` states.

### Added — Editor Alignment (Phase 6)

- **`CollapsibleWaveform.tsx`**: Collapses on scroll >50px, interactive mini-bar scrubber (click-to-seek, drag-to-scrub, keyboard/ARIA).
- **`FloatingPlayerDeck.tsx`**: Glassmorphism floating player deck.
- **Speaker color palette**: trust-blue `#4F638C`, ember-red `#C73E1D`, yellow-600 `#CA8A04`, then brand-complementary.
- **Transcript card layout**: Inline timestamp + speaker name in header row, pencil icon for edit on hover.
- **Header/sidebar alignment**: Both use `h-[56px]` for pixel-perfect divider alignment.

### Added — Modals (Phase 7)

- **`FindReplaceModal.tsx`**: Glassmorphism modal with two-step Enter, debounce dirty state ("Searching..."), highlight persistence on close, cross-modal exclusion.
- **`useFocusTrap.ts`**: Lightweight focus trap hook (Tab/Shift+Tab trapping, focus save/restore).
- **`ExportModal.tsx` restyled**: Format cards (DOCX, VTT active; PDF "COMING SOON"), Olivetti glassmorphism.
- **`⌘F` / `Ctrl+F`** opens Find/Replace; **`⌘E` / `Ctrl+E`** opens Export.
- **Header→editor communication** via `CustomEvent` (`open-find-replace`, `open-export`).

### Added — QA + Cleanup (Phase 8)

- **`prefers-reduced-motion`** accessibility: disables all `transition` and `animation` globally.
- **Supabase migration** `20260211000000_expand_bucket_mime_types.sql`: Browser MIME aliases added to bucket allowlist (M4A upload fix).
- **`/import` fully removed**: Page file deleted + removed from `PROTECTED_ROUTES`.
- **Auth redirect** fixed: `/projects` → `/` (Library).
- **111/111 automated tests passing.**

### Added — Extra UI Tweaks

- **Overlay header**: `ContextualHeader` absolutely positioned (`z-40`) for content-under-header scroll pattern.
- **Interactive waveform scrubbing**: `seekToMs` skipLock parameter for high-frequency manual seeks.
- **Auth page brand mark**: Bar + dot icon above title, font-weight 400, letter-spacing `-0.02em`.
- **Body `antialiased`** for smoother font rendering globally.
- **Transcript text refinement**: `font-sans text-lg` with `ink/90` / `paper/80` opacity.
- **Mix-mode warning** collapses/expands in sync with waveform.
- **Waveform z-index**: `z-50` (collapsed) / `z-30` (expanded) for correct layering.
- **CaptureModal diarization toggle** default changed to ON (ember-red).

### Added — Tests

- **`collapsibleWaveform.test.tsx`**: Component tests for scrubbing and collapse behavior.
- **`exportModal.ui.test.tsx`**: UI interaction tests for Export modal.
- **Updated `editor.test.tsx`**: 12+ new tests (Find/Replace, Export, debounce, two-step Enter, cross-modal exclusion, auto-exit edit mode).

### Added — Documentation

- **UI overhaul documentation suite**: `UIREFACTOR_PLAN.md`, `UIREFACTOR_PHASE_STATUS.md`, `UIREFACTOR_README.md`, `UIREFACTOR_ONBOARDING.md`, `UIREFACTOR_GLOSSARY.md`, `DESIGN_TOKENS.md`.
- **`Olivetti.html`**: Interactive design reference prototype.
- **`CLAUDE.md`**: AI coding guidelines.
- **`segment-split-feature.md`**, **`KEY_TERM_RETRY_GAP_ANALYSIS.md`**.

### Changed

- **`editor/[id]/page.tsx`**: Major rewrite — contextual header integration, floating player, sidebar, waveform, Find/Replace and Export modal wiring.
- **`auth/page.tsx`**: Olivetti-themed with glassmorphism and brand mark.
- **`projects/page.tsx`**: Integrated `LibraryView` component with `Suspense` boundary.
- **`layout.tsx`**: Sidebar-based shell replaces top-nav.
- **`globals.css`**: Design system CSS variables, noise texture, component styles, theme transitions, `prefers-reduced-motion`.
- **`tailwind.config.ts`**: Olivetti token palette, custom utilities.
- **`AudioPlayer.tsx`**: Simplified API surface for deck integration.
- **`middleware.ts`**: Auth routing refinements, `PROTECTED_ROUTES` updated.
- **`PRD.md`**: Updated to reflect current Next.js + Supabase + Inngest stack.
- **`README.md`**: Simplified to modern stack only; legacy references removed.
- **`env.example`**: Cleaned up.
- **`.gitignore`**: Updated patterns.

### Removed

- **Entire `backend/` directory**: FastAPI app, Alembic migrations, models, routers, services, tests (30+ files).
- **Entire `worker/` directory**: Celery worker, Dockerfile, requirements.
- **`infra/docker-compose.yml`**: Replaced by Supabase CLI local stack.
- **Legacy frontend components**: `AuthStatus.tsx`, `ThemeToggle.tsx`, `EditKeyTermsModal.tsx`, `KeyTermsInput.tsx`.
- **Legacy pages**: `/upload`, `/import`, `/health`.
- **Deprecated libs**: `logger.ts`, `dead-letter-queue.ts`, `swr.ts`, `api.ts`.
- **Example files**: Large media binaries (MP4, DOCX, VTT).
- **Misc**: `wavesurfer.js` mock, `tsconfig.tsbuildinfo`, `mammoth.d.ts`, Jest `moduleNameMapper` entry.

### Fixed

- **Editor sync**: Prevent aggressive audio sync on first play and during search.
- **CollapsibleWaveform**: Defensive guards and clamped `audioProgress` to prevent invalid CSS widths.
- **Find/Replace**: Unicode word-boundary support for non-cased scripts.
- **Auth**: Root-route middleware conflict resolved; debug `console.log` removed.
- **Duration**: Sub-second durations labeled "< 1 sec" instead of "< 1 min".
- **Brand red**: Extracted to CSS variable for consistent theming.

## [2026-02-04] - Audio Player Robustness

### Added

- **Session Recovery**: Automatically recovers from expired audio URLs (403 Forbidden) without requiring a page refresh
  - New `useAudioSessionRecovery` hook intercepts playback errors
  - Fetches fresh signed URL from backend preserving playback position
  - Seamlessly updates audio source in `AudioPlayer`
  - Drastically improves user experience during long editing sessions

## [2026-01-30] - Production-Grade Pipeline Improvements

### Added

- **Idempotency Keys**: Prevents duplicate transcription jobs from client-side retries or double-clicks
  - Added `idempotency_key` column to jobs table with unique constraint
  - Start route checks for existing job with matching `x-idempotency-key` header before creating new one
  - Frontend generates unique key: `${projectId}-${timestamp}-${uuid}`
  - Race condition handling: Returns cached job if concurrent requests create duplicate
- **Rate Limiting**: Protects transcription endpoint from abuse
  - In-memory sliding window rate limiter (`lib/rate-limit.ts`)
  - Default limit: 10 transcriptions per hour per user
  - Returns `429 Too Many Requests` with `Retry-After` header when exceeded
  - Configurable via `RATE_LIMIT_MODE` env var (`memory`, `off`)
  - Disabled by default in production, enabled in development
- **Structured Logging**: Request tracing with correlation IDs
  - New `lib/logger.ts` utility with correlation ID support
  - Pretty logs in development, JSON output in production for log aggregation
  - Format: `[component] [correlation-id] message {data}`
  - Child logger support for request context propagation
- **Dead Letter Queue**: Disaster recovery for failed events
  - New `failed_events` table for storing events that exhausted all retries
  - Helper functions in `lib/dead-letter-queue.ts`
  - Indexes for quick lookup of unresolved failures
  - Resolution tracking with `resolved_at`, `resolved_by`, and `resolution_notes`
- **Health Check Endpoint**: Monitoring for webhook infrastructure
  - New `GET /api/webhooks/deepgram/health` endpoint
  - Checks Supabase connectivity with latency measurement
  - Validates environment configuration (Deepgram key, Inngest, callback URL)
  - Returns `healthy`, `degraded`, or `unhealthy` status
  - Optional token-based auth via `WEBHOOK_HEALTHCHECK_SECRET`
  - Hidden in production unless explicitly enabled

### Changed

- **Consolidation Failure Handling**: Transcription completes even if consolidation fails
  - Wrapped consolidation step in try-catch
  - On failure, marks `algoVersion: 'failed'` with error message
  - Stores `consolidation_warning` in job payload for debugging
  - Users can still access raw transcription segments
  - Added `consolidationError` to `transcription/completed` event type
  - Fixed: Merges consolidation warning with existing payload instead of overwriting
- **Timeout Detection**: Improved stale job detection for reliability
  - Now queries three separate categories: processing jobs, processing without start time, and queued jobs
  - Uses ISO timestamp cutoff for more efficient queries
  - Added concurrency limit to timeout handler to prevent concurrent executions
  - Fixed: Loads current payload before updating to preserve existing data
- **Health Endpoint Security**: Protected sensitive monitoring endpoint
  - Requires `x-health-token` header or `?token=` query param when `WEBHOOK_HEALTHCHECK_SECRET` is set
  - Returns 404 in production when secret is not configured
  - Open in development for easier local testing

### Fixed

- **Media Proxy Export**: Removed invalid `getProxySecret` export from Next.js route file

### Testing

- **Rate Limiting**: 10 unit tests covering all scenarios
- **Logger**: 9 unit tests for all log levels and correlation IDs
- **Rate Limit Context**: 5 additional transcription-specific tests
- **Total**: 92 tests passing (71 existing + 21 new)

### Configuration

- `RATE_LIMIT_MODE` - Rate limit mode (`memory` or `off`). Defaults to `off` in production, `memory` in development
- `WEBHOOK_HEALTHCHECK_SECRET` - Optional secret for health endpoint auth

### Documentation

- Created comprehensive walkthrough in `.docs/production_pipeline_improvements.md`

---

## [2026-01-27] - Webhook Robustness & Documentation

### Fixed

- **Large Payload Handling**: Updated client-side job fetching to exclude the potentially large `payload` column (Deepgram JSON). This prevents multi-MB payloads from being sent to browsers during job polling or realtime updates.
- **Error Display**: Implemented dedicated `fetchJobError` function to retrieve error details only when needed (for failed jobs), preserving error visibility without performance penalty.
- **Type Safety**: Introduced `JobSummary` type to enforce payload exclusion in frontend components.

### Documentation

- **Webhook Limitations**: Documented Vercel's 4.5 MB request body limit for the Deepgram webhook. Long recordings (3+ hours) may exceed this limit and require external hosting (e.g., AWS Lambda).
- **Code Comments**: Added detailed warnings in webhook handler and Supabase queries about payload size implications.

---

## [2026-01-23] - Major Stack Refactor Completion

### Added

- **Modern Tech Stack**: Migration to Next.js 14 (App Router), Supabase, and Inngest.
- **Supabase Integration**: Unified Database (Postgres), Authentication, Storage, and Realtime updates.
- **Inngest Background Jobs**: Event-driven architecture for transcription and consolidation pipelines.
- **Deepgram Async Pipeline**: Robust transcription handling with callback webhooks and automatic consolidation.
- **TypeScript Consolidation**: Ported the core consolidation algorithm from Python to TypeScript for a unified stack.
- **Local Dev Experience**: Integrated Supabase CLI and Docker Compose for a one-command local setup with ngrok support.
- **DOCX/VTT Exports**: Native Node.js implementation for transcript exports directly from the frontend.

### Changed

- **Architecture**: Moved from a fragmented FastAPI/Celery/Redis/MinIO stack to a streamlined serverless-ready architecture.
- **Realtime**: Replaced SWR polling with Supabase Realtime subscriptions and 5s polling fallback.
- **Auth**: Switched from token-based headers to cookie-based Supabase Auth (SSR compatible).
- **Legacy Components**: Marked `backend/` and `worker/` as legacy and archived.

### Benefits

- **Simplified Operations**: Reduced infrastructure complexity with managed services.
- **Improved DX**: Single language (TypeScript) across the entire stack.
- **Better Reliability**: Idempotent job handling and robust error classification.
- **Modern UI/UX**: Faster response times with Optimistic UI updates.

---

## [2026-01-12] - Transcript Export Feature

### Added

- **Export button in editor toolbar**: Blue "Export" button positioned on the right side of the search/replace controls
- **Export modal component**: Modal dialog for selecting export format (PDF, DOCX, VTT)
- **PDF export support**: New export format generating print-friendly PDF documents
- **Enhanced DOCX export**: Updated to include "Date of Transcription" and "Duration" metadata
- **Enhanced VTT export**: Updated with proper cue identifiers and speaker voice tags
- **Proper filename generation**: All exports use format `{title}_{FORMAT}_{YYYY-MM-DD}.ext`

### Changed

- **Export data source**: Switched from raw segments to consolidated chunks for all exports
- **DOCX structure**: Now matches PRD requirements with centered title, metadata block, and speaker turns
- **VTT format**: Now includes project-based cue IDs and proper speaker voice tags (`<v Speaker Name>`)
- **Export endpoints**: Updated to pass transcription date and duration metadata

### Technical

- **Backend**: Added `reportlab` dependency for PDF generation
- **Backend**: New `generate_pdf()` function in `services/exports.py`
- **Backend**: Updated `generate_docx()` and `generate_vtt()` with new parameters
- **Backend**: Added `format_duration()` helper for human-readable duration formatting
- **Backend**: New `/projects/{id}/export/pdf` endpoint
- **Frontend**: New `ExportModal.tsx` component with loading/success/error states
- **Frontend**: Export integration in editor with modal state management
- **Tests**: Comprehensive unit tests for all export functions (format_duration, DOCX, VTT, PDF)

### Benefits

- Users can now export transcripts in three formats (PDF, DOCX, VTT)
- All exports include proper metadata (Date of Transcription, Duration when available)
- Filenames are consistent and include dates for easy organization
- PDF format provides print-friendly option for sharing
- Export UI provides clear feedback during processing

---

## [2026-01-12] - Sync to Audio Feature

### Added

- **Floating "Sync to audio" button**: Replaces aggressive auto-follow checkbox with user-controlled sync
- **Directional arrows**: Button shows ↑ or ↓ arrow indicating scroll direction to active segment
- **Auto-follow mode**: After clicking sync, transcript automatically follows audio playback
- **Smart scroll detection**: Distinguishes user scroll (wheel/touch) from programmatic scroll
- **Edit mode awareness**: Button hidden while editing transcript cards
- **Speaker popover awareness**: Button hidden when speaker popover is open

### Changed

- **Removed "Follow playback" checkbox**: Replaced with more intuitive sync button UX
- **Transcript container restructured**: Outer container now has `relative` positioning for proper button placement

### UI/UX

- Button positioned at bottom center of transcript panel (not viewport)
- Purple pill-style button with white text and SVG arrow icons
- Smooth scroll animation when syncing to active segment
- Button appears immediately when user scrolls, regardless of active segment visibility

### Technical

- New state: `isFollowMode`, `isUserScrollingRef` for tracking follow behavior
- Event listeners for `wheel`, `touchstart` plus debounced `scroll` fallback to detect user-initiated scrolling reliably across browsers
- Auto-scroll effect triggered when `activeIds.segId` changes while in follow mode
- Removed unused `isOutOfSync` state (button visibility is controlled by `isFollowMode`)

---

## [2026-01-10] - Speaker Assignment Feature

### Added

- **SpeakerPopover component**: New `frontend/components/SpeakerPopover.tsx` for speaker management
- **Clickable speaker avatars**: Avatars in transcript segments are now interactive buttons
- **Global speaker rename**: Click current speaker → inline edit → Enter to rename across all segments
- **Create & reassign speaker**: Type new name → Tag to create speaker and reassign single segment
- **Reassign to existing speaker**: Click different speaker to move segment to that speaker
- **Untag/reset speaker**: "Reset to generic name" reverts custom names back to "Speaker X" format
- **Search/filter speakers**: Typing in the input filters the suggested speakers list
- **Keyboard support**: Escape closes popover, Enter submits rename/tag

### UI/UX

- Popover positioned below clicked avatar with fixed positioning
- Current speaker highlighted with "Click to rename" hint
- Optimistic UI updates with error rollback
- Hover ring effect on speaker avatar buttons

---

## [2025-01-05] - Project Cleanup

### Removed

- **Redundant files**: `create.json`, `projects.json`, `url.txt`, `pid.txt` (test output files)
- **Root `package-lock.json`**: Empty duplicate (actual lockfile is in `/frontend`)
- **`scripts/` directory**: Windows PowerShell test scripts (unused on macOS)
- **`worker/Dockerfile`**: Obsolete Dockerfile (replaced by `Dockerfile.unified`)

### Notes

- Removed 9 redundant files totaling ~15KB
- No functional changes - only cleanup of unused/obsolete files
- Empty `__init__.py` files preserved (required Python package markers)

## [Unreleased] - 2026-01-05

### Major Architectural Improvements

This release includes significant architectural refactoring to improve code quality, scalability, security, and maintainability.

### Frontend UX Improvements (UAT)

- **Upload:** Prevent repeated submissions by locking the upload action while in-flight, disabling inputs during upload, and redirecting to **Projects** after a successful upload.
- **Projects:** Renamed **Start** to **Transcribe** with clearer button states:
  - `Transcribe` (clickable)
  - `Transcribing...` (disabled while `queued`/`processing`)
  - `Transcribed` (disabled, blue) when `completed`
- **Tests:** Improved editor test `fetch` mocking to be robust to `Request` inputs and missing `method` (defaulting to `GET`).

---

## 🔧 1. Unified Database Access Layer

**Problem:** Worker used raw `psycopg2` SQL queries while backend used SQLAlchemy ORM, creating two sources of truth and risk of schema drift.

**Solution:** Worker now imports and uses the same SQLAlchemy models as the backend.

### Changes

- **New:** `worker/Dockerfile.unified` - Builds worker with backend code included
- **Modified:** `worker/app/worker.py` - Refactored to use SQLAlchemy ORM instead of raw SQL
- **Modified:** `worker/requirements.txt` - Added `SQLAlchemy==2.0.30`
- **Modified:** `infra/docker-compose.yml` - Updated worker build context

### Benefits

- Single source of truth for database schema
- Automatic timestamp handling via ORM
- Migration-safe (Alembic changes apply to both services)
- Proper relationship and cascade support
- Eliminated SQL injection risks

---

## 📊 2. Job Lifecycle Tracking & Observability

**Problem:** Jobs table only populated on errors, no tracking for successful transcriptions, no timing metrics.

**Solution:** Full job lifecycle tracking with status transitions and timing information.

### Changes

- **Modified:** `backend/app/models.py` - Added `celery_task_id`, `started_at`, `finished_at` to Job model
- **Modified:** `backend/app/schemas.py` - Extended `JobRead` with new fields
- **Modified:** `backend/app/routers/projects.py` - Creates Job record when `/start` is called
- **Modified:** `backend/app/services/tasks.py` - Pass `job_id` to worker task
- **Modified:** `worker/app/worker.py` - Track job status: `queued` → `processing` → `completed`/`error`
- **New:** `GET /projects/{id}/jobs` endpoint for querying job history

### Benefits

- Complete audit trail for all transcription attempts
- Timing metrics (`started_at`, `finished_at`) for performance monitoring
- Link between Celery task_id and database Job record
- Detailed error information in `payload` field
- Support for retry tracking (multiple jobs per project)

---

## 🔒 3. Authentication Enforcement

**Problem:** `SINGLE_USER_TOKEN` existed in config but was never enforced on API routes.

**Solution:** Token-based authentication via Bearer token or X-API-Key header.

### Changes

- **New:** `backend/app/core/auth.py` - Authentication dependency with token validation
- **Modified:** `backend/app/routers/projects.py` - Applied `require_auth` to all routes

### Benefits

- All `/projects/*` endpoints now require authentication
- Supports both `Authorization: Bearer <token>` and `X-API-Key: <token>` headers
- `/health` endpoint remains open for load balancer checks
- Returns proper 401 Unauthorized responses

### Usage

```bash
# Bearer token (standard)
curl -H "Authorization: Bearer devtoken" http://localhost:8000/projects

# X-API-Key header (simpler for scripts)
curl -H "X-API-Key: devtoken" http://localhost:8000/projects
```

---

## 🗄️ 4. Database Migrations with Alembic

**Problem:** Using `Base.metadata.create_all()` is fragile and can't handle schema evolution.

**Solution:** Proper migration management with Alembic.

### Changes

- **New:** `backend/alembic.ini` - Alembic configuration
- **New:** `backend/alembic/env.py` - Alembic environment with SQLAlchemy integration
- **New:** `backend/alembic/script.py.mako` - Migration template
- **New:** `backend/alembic/versions/20260105_000000_initial_schema.py` - Initial migration
- **Modified:** `backend/app/main.py` - Added `run_migrations()` function, runs on startup
- **Modified:** `backend/Dockerfile` - Copy alembic files into container

### Benefits

- Schema evolution support (add/remove columns, indexes, constraints)
- Version tracking via `alembic_version` table
- Rollback support for reverting schema changes
- Team collaboration with version-controlled migrations
- Production-safe, reviewable schema changes

### Migration Commands

```bash
# Check current revision
docker compose exec api alembic current

# Generate new migration
docker compose exec api alembic revision --autogenerate -m "Add new column"

# Apply migrations
docker compose exec api alembic upgrade head

# Rollback one migration
docker compose exec api alembic downgrade -1
```

---

## 💾 5. Memory-Efficient Media Handling

**Problem:** Worker downloaded entire media files into RAM before uploading to Deepgram (500MB file = 500MB RAM spike).

**Solution:** Deepgram URL fetch - Deepgram downloads directly from S3.

### Changes

- **Modified:** `worker/app/worker.py` - Added `_presign_get_url()`, `_can_use_url_fetch()` functions
- **Modified:** `worker/app/worker.py` - `transcribe_project()` uses URL fetch when S3 is publicly accessible

### Benefits

- **Zero memory pressure** on worker for large files
- **Faster processing** - eliminates double transfer (S3→Worker→Deepgram becomes S3→Deepgram)
- **Automatic fallback** - uses byte upload for local dev (when S3 is on localhost)
- **Production-ready** - controlled via `S3_PUBLIC_BASE_URL` environment variable

### Behavior

- **Local dev** (`S3_PUBLIC_BASE_URL=http://localhost:9000`): Uses byte upload fallback
- **Production** (`S3_PUBLIC_BASE_URL=https://storage.example.com`): Uses URL fetch

---

## ⚡ 6. Smart Data Fetching with SWR

**Problem:** Frontend used manual `fetch()` + unconditional 5-second polling, no caching, no error handling.

**Solution:** SWR (stale-while-revalidate) for intelligent data fetching.

### Changes

- **Modified:** `frontend/package.json` - Added `swr: 2.2.5`
- **New:** `frontend/lib/swr.ts` - SWR configuration, fetchers, and custom hooks
- **Modified:** `frontend/app/projects/page.tsx` - Refactored to use `useProjects()` hook

### Benefits

- **Smart polling** - Only polls when projects are in `processing`/`queued` state
- **Automatic caching** - Deduplicates requests, reduces network traffic
- **Built-in auth** - All requests include authentication headers
- **Error handling** - Automatic retry with exponential backoff
- **Optimistic updates** - Instant UI feedback for mutations
- **Focus revalidation** - Auto-refresh when user returns to tab

### New Hooks

```typescript
// Projects list with smart polling
const { projects, isLoading, mutate } = useProjects();

// Single project
const { project, isLoading } = useProject(projectId);

// Project jobs
const { jobs, isLoading } = useProjectJobs(projectId);

// Mutations
const { startProject, deleteProject } = useProjectActions();
```

### Code Reduction

- **Before:** 70+ lines with `useEffect`, manual polling, no caching
- **After:** ~35 lines with declarative hooks

---

## Database Schema Changes

### New Columns (Jobs Table)

- `celery_task_id` VARCHAR(64) - Links to Celery async task
- `started_at` TIMESTAMP - When job processing began
- `finished_at` TIMESTAMP - When job completed/failed

### Migration

For existing databases, the schema was updated via manual ALTER statements. For new deployments, Alembic migrations handle this automatically.

---

## Configuration Changes

### New Environment Variables

- `NEXT_PUBLIC_API_TOKEN` - Frontend API authentication token (defaults to `devtoken`)

### Updated Variables

- `S3_PUBLIC_BASE_URL` - Now used to determine URL fetch vs byte upload strategy

---

## Breaking Changes

### API Authentication

All `/projects/*` endpoints now require authentication. Clients must include either:

- `Authorization: Bearer <token>` header, or
- `X-API-Key: <token>` header

### Frontend

The frontend now requires `NEXT_PUBLIC_API_TOKEN` to be set (defaults to `devtoken` for local dev).

---

## Upgrade Guide

### For Existing Deployments

1. **Update database schema:**

   ```bash
   docker compose exec postgres psql -U app -d meeting -c "
   ALTER TABLE jobs ADD COLUMN IF NOT EXISTS celery_task_id VARCHAR(64);
   ALTER TABLE jobs ADD COLUMN IF NOT EXISTS started_at TIMESTAMP WITH TIME ZONE;
   ALTER TABLE jobs ADD COLUMN IF NOT EXISTS finished_at TIMESTAMP WITH TIME ZONE;
   CREATE INDEX IF NOT EXISTS ix_jobs_celery_task_id ON jobs(celery_task_id);
   "
   ```

2. **Stamp database with initial migration:**

   ```bash
   docker compose exec api alembic stamp 001_initial
   ```

3. **Rebuild containers:**

   ```bash
   docker compose build
   docker compose up -d
   ```

4. **Set authentication token:**
   Add to `.env`:
   ```
   SINGLE_USER_TOKEN=your-secure-token-here
   NEXT_PUBLIC_API_TOKEN=your-secure-token-here
   ```

### For New Deployments

Simply run:

```bash
docker compose up --build
```

Alembic will automatically create the database schema on first startup.

---

## Technical Debt Addressed

- ✅ Worker bypassing backend domain layer → **Fixed with shared ORM**
- ✅ Missing job lifecycle tracking → **Fixed with full job status tracking**
- ✅ No authentication enforcement → **Fixed with token-based auth**
- ✅ Using `create_all` instead of migrations → **Fixed with Alembic**
- ✅ Downloading full media into RAM → **Fixed with URL fetch**
- ✅ Manual fetch + polling in frontend → **Fixed with SWR**

---

## Contributors

- Architectural review and implementation: January 2026

---

## 🎯 7. Key Term Prompting & Retry [08-01-2026]

**Problem:** Users couldn't provide context-specific terms (names, acronyms) to improve transcription accuracy. Transcription failures due to invalid terms (e.g., too many) were unrecoverable, requiring re-upload.

**Solution:** Implemented key term support during upload, robust error handling for term limits, and a retry flow for correcting terms post-failure.

### Changes

- **Database:** Reused `Watchlist` table with unique constraint on `(project_id, canonical)`
- **API (New endpoints):**
  - `PATCH /projects/{id}/key-terms` - Update terms for existing project
  - `GET /projects/{id}` - Now returns `key_terms`
  - `POST /projects` - Accepts `key_terms` payload
- **Worker:**
  - Uses `keyterm` parameter for Deepgram (replacing legacy `keywords`)
  - Classifies errors (`keyterm_error` vs `transcription_error`)
  - Returns user-friendly error messages (e.g., "Too many key terms")
- **Frontend:**
  - `KeyTermsInput` component with scrollable chips and pasting support (normalizes newlines/tabs)
  - `EditKeyTermsModal` for fixing and retrying failed projects
  - Error banner on projects page with direct "Edit Key Terms" action

### Benefits

- **Higher Accuracy:** Domain-specific terms are correctly transcribed.
- **Recoverability:** Users can fix term-limit errors without re-uploading large files.
- **Better UX:**
  - Immediate visual feedback on term count/length
  - Easy pasting of lists from spreadsheets/docs
  - Clear explanations for failures
