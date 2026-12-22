# Library, projects, people and tags: fixes, speed and simplification

Status: settled 2026-12-22 after reviews by Claude and Codex. The last round cut
the speaker-face change and the orphaned-folder sweep. Written against `main` at
`987b846`.
Source: a review of this area, each finding rechecked on that commit.

Two PRs into the integration branch `library-cleanup`, which goes into `main`
once both are in. Every finding is taken unless it is high risk for little gain,
or would undo behaviour that was chosen on purpose (see "Not in this plan").

| PR | Branch | Contents | Starts from |
| --- | --- | --- | --- |
| 1 | `library-cleanup-pr1` | Everything that needs no migration: fixes, speed, shared pieces | `library-cleanup` |
| 2 | `library-cleanup-pr2` | What needs the database: project deletes in batches, bulk add, tags in one read | `library-cleanup`, after PR 1 merges |

This plan and the baseline measurements are committed on `library-cleanup`
itself; each PR's changes are made on its own branch and merge back into it.
PR 1 is complete on its own and works with hosted as it is. PR 2 is separate
because its migration has to reach hosted before its code runs there.

## Working rules

- One commit per numbered item, so each can be reviewed or reverted alone. In a
  refactor, code moves in one commit and changes in another.
- Existing tests pass unchanged for items marked *no behaviour change*, apart
  from import paths and mocks of a function that moved.
- Local Docker stack only. Host `next dev` and a plain `next build` read
  `frontend/.env.local`, which points at hosted.
- No logs, screenshots or one-off scripts committed. The baseline is recorded in
  this plan; the numbers after go in the PR description. No personal details.
- Before each merge: `typecheck`, `lint`, `test:ci`, a production build and the
  browser checks named below; PR 2 adds `test:db` and `test:db:clean`.
- This plan is deleted before `library-cleanup` goes into `main`. `CHANGELOG.md`
  gets one entry, in PR 2, for both. `CLAUDE.md` is edited in the PR that
  changes what it describes.

## PR 1: app

Build order: the list baseline (item 9), on `main`'s code before anything
changes; fixes 1, 4, 5 and 3; clock 6 with greeting 2; simplification 10 to
14; then 7, 8 and 9. Item 9 changes the row components that 11 and 12 produce,
so it comes last and is measured last.

### Fixes

1. **Error details on `/transcripts`.** The effect at `transcripts/page.tsx:120`
   depends on the map it fills, so each answer re-requests every one still out:
   measured 17, 75 and 349 requests for 5, 10 and 20 failed transcripts whose
   answers arrive one by one. `fetchJobError` also returns null for a failed
   query, so the page's own "Failed to load error details" never shows for one,
   and a transcript with no stored message is asked for again on every reload.
   - Replace it with `fetchJobErrors(ids)`: `transcripts` with its failed
     `jobs` embedded, newest first, limit 1 each, so old failures can't fill the
     API's 1,000-row cap. One query per 100 ids (they travel in the address). It
     throws on a query error.
   - A `useTranscriptErrors(transcripts)` hook asks once per revision, keyed by
     id and `updated_at`, so a transcript that fails again, here or in another
     tab, is read again (so is one that was only moved, which is harmless).
     Answers and failures are stored under the key they were asked for, so a late
     one can't replace a newer attempt's or clear its Retry. "No message" is an answer and is remembered. A failed
     read shows today's message with its Retry, and is not retried by itself.
2. **Library greeting.** `/` is prerendered, so the greeting is fixed at build
   time; at another time of day hydration fails and React redraws the page.
   Show the heading's words only after hydration, as `ProjectArchivePanel.tsx:37`
   does, with its line height kept so nothing moves. The hour comes from the
   clock in item 6.
   `suppressHydrationWarning` is not an option: measured, it leaves the wrong
   greeting on screen.
3. **Transcript delete errors.** `TranscriptActionDialogs` replaces the route's
   reason with one generic line. Show the route's text for 409, 500 and 502. A
   400 or 401, a lost connection or an unreadable answer keeps the generic line.
4. **A removed appearance can flash back in People.** A focus reload under way
   while "Remove from this transcript" is being saved puts the row back until
   the answer comes. `PersonDialog` keeps the transcript ids being removed and
   leaves them out of what it shows; once answered, it updates the data, drops
   the id and reloads in one step. `useReloadingQuery` doesn't change.
5. **The project page loses its delete dialog partway through.** Once the
   project is marked, the page returns a different tree
   (`projects/[projectId]/page.tsx:153`), so the dialog mounts afresh:
   "Deleting…" becomes an enabled "Delete Project". Keep `ProjectActionDialogs`
   in one place for both states. PR 2 makes that wait longer, so this comes
   first.

### Speed

6. **One clock for relative times.** "5m ago" and the greeting are worked out
   while drawing, and today it is the needless redraws that keep them right. A
   small shared store ticks each minute and on return to the tab; one
   relative-time component (`ListRow`, `RecentProjectCard`,
   `ProjectHeaderCard`) and the greeting read it, so only that text redraws.
   Comes before items 8 and 9, which stop those redraws.
7. **Tag counts.** `countFor` scans every link for each tag. Build the
   transcripts of each tag once per snapshot and count only those; memoise the
   id list `transcripts/page.tsx:300` rebuilds on every render.
8. **An unchanged reload changes nothing.** Returning to the tab reads both
   lists and the tags, and each read replaces every object even when nothing
   changed. One helper keeps the previous row object when all its fields are
   equal, and the previous array when every row and the order are. Used where
   `reconciliation.ts` puts a read in state (revisions, waiters and retries stay
   as they are), for the tags snapshot, and for the People directory only:
   `ProjectPeopleDialog` relies on each of its loads being a new object, so
   `useReloadingQuery` takes this as an option. The tags store also keeps a
   transcript's tag array when its tags are unchanged; today tagging one
   transcript replaces every other's.
9. **Long lists.** Memoise the rows of `/transcripts`, `TranscriptRow` and
    `PersonRow`. For that to hold, a row gets its data, its tags and stable
    callbacks that take the transcript or person, and draws its own menu and
    figures; today `actions` and `stats` are new elements on every render, and
    `startTranscript` is a new function after every start. Give rows
    `content-visibility: auto` with an intrinsic size, so the browser skips
    layout and paint for rows off screen. Check that focus rings and the first
    and last rows are not clipped.
    - This saves layout and paint only. React still builds every row, and the
      whole list is still fetched.
    - *Gated:* measured in Chrome on a production build at 1,000 and 5,000 rows,
      a third of them tagged, before the refactors and after: (a) opening
      `/transcripts` with the data already loaded, the longest main-thread task
      until the rows are drawn; (b) the same for one row's change; (c) the same
      for a return to the tab with nothing changed. Median of 5. Use
      `react-virtuoso` (already in the app, `customScrollParent` as in the
      editor) only if at 1,000 rows (a) is over 300 ms, or (b) or (c) over
      50 ms. It is not the default because rows that aren't in the page can't be
      found with the browser's Find, and these lists have no search of their own.

### Simplification

10. **Drop the unused `'all'` scope** (`core/projects/activity.ts`,
    `LibraryView.tsx`), with what only it needed: `rankProjectsByActivity`,
    `activeDescendantCount`, `parentPath` and `countsAreBranchTotals` with their
    branches in `RecentProjectCard`, and their tests.
11. **Split `/transcripts`.** Its start logic moves to `useStartTranscript`, its
    row to its own component, its errors to item 1's hook. *No behaviour
    change*: the row keeps its own look, which is not `TranscriptRow`'s.
12. **One transcript section.** The project page and Unfiled share one
    component: heading, tag filter, "No transcripts match", rows and menus. The
    filter with its "no match" state is a smaller piece that `/transcripts` uses
    too. Unfiled gains the tag filter this way (new, and hidden as elsewhere
    while none of its transcripts has a tag).
13. **One name dialog.** The form in `PersonNameDialog` becomes a neutral
    `NameDialog` that is given its check and its error text; the project,
    person, organisation and tag dialogs use it and keep their own rules and
    wording. One difference: saving a project name unchanged closes the dialog
    without writing, as the others do. The project wrapper still closes silently
    when the account's scope changes.
14. **One set of database error helpers.** `errorCode` and
    `getProjectErrorCode` are the same function, and `core/transcripts/create.ts`
    imports from `lib/`, against the layering. The code readers (`errorCode`,
    `isConflict`, `isGone`, `isNotReady`, `isUncertainOutcome`, `changedSince`)
    and the project classifiers move to `core/db-errors.ts`. Wording stays with
    its area. *No behaviour change.*

### Reuse first

| Need | Existing piece | Change |
| --- | --- | --- |
| Once-only error reads | `fetchJobError`, the page's message and Retry | Many ids; throws |
| Greeting after load | `ProjectArchivePanel`'s hydration check | Shared |
| Times that stay right | `formatRelativeTime` | Read through one clock |
| Stable lists | `reconciliation.ts`, the tags store's memo, `useReloadingQuery` | Compare before setting |
| Shared section | `ProjectList`, `ListSectionHeading`, `TagFilter`, `TranscriptRow` | Composed once |
| Name dialog | `PersonNameDialog` | Check and error text passed in |
| Virtual list, if the gate says so | `react-virtuoso` | None |

### Acceptance

- Tests: one read per failure whatever order answers arrive in, and none on an
  unchanged reload; a failed read shows Retry; a late answer, or a late failure,
  for an old revision changes nothing; a server greeting from another
  hour hydrates without an error and ends on the right one; a row left open for
  hours, with unchanged reloads, shows the right age; a removed appearance stays
  away through a focus reload started before or during the write; the project is
  marked mid-delete and the dialog stays "Deleting…"; an unchanged reload keeps
  the same array and renders no row again, and one changed row, or one tagged
  transcript, renders alone.
- The embedded job query against local PostgREST: several failed jobs on one
  transcript give the newest, and none gives an empty answer, not an error.
- Production build in the browser: no hydration error on `/`, `/transcripts`,
  `/projects` and `/people`.
- Browser, local stack: rename, move, delete and tag from each list; the filter
  on Unfiled; every name dialog, including a taken name; a failed transcript;
  keyboard focus after each menu and dialog closes; light and dark.

## PR 2: database

One migration file.

### Scope

1. **Project deletes in batches.** Today `finish_project_delete` deletes every
   transcript in one statement with a 55 s limit, and can wait behind several
   saves in a row; the files are already gone if it times out.
   - New `delete_project_transcripts(p_id, p_transcript_ids)`, `SECURITY
     DEFINER` with `finish_project_delete`'s checks and limits. It refuses more
     ids than the measured maximum before it locks anything. Then: the branch
     exists (`PJ001`) and is the caller's and marked for deletion (`PJ003`), the
     rows are locked in id order, and none of their folders still holds a file
     (`PJ005`). It deletes those of the given transcripts that are in the branch
     and returns how many. Ids already gone are skipped, so a resend is safe.
     Nothing can enter a marked branch (`transcripts_project_guard`), so the work
     only shrinks.
   - `begin_project_delete` and `finish_project_delete` stay as they are. The
     route ignores the file keys the first returns, and calls the second with no
     transcripts: it already refuses while any remain (`PJ004`).
   - The route: mark the branch; for each batch, sweep, delete and sweep again,
     as the transcript route does; then finish. The second sweep is best effort,
     as today. If a request dies between a batch's delete and that sweep, a file
     that landed in that moment is left to `scripts/cleanup-orphaned-media.mjs`,
     the backstop it already has.
   - **Time.** No batch, and no retry within one, starts once 180 s have passed;
     `maxDuration` is 300. The finish always runs in the request that
     removed the last batch. A Storage call has no limit of its own,
     so a request can still be cut off; every step can be repeated, so that is
     safe at any point, and the dialog offers Retry.
   - **Answer.** `{ done: true }`, or `{ done: false, remaining_transcripts }`
     with at least 1 remaining, since a request with none left finishes. The old
     totals go; nothing reads them. `deleteProjectRequest` calls again until done
     and stops with an error only when the number remaining hasn't fallen since
     its previous call. A call that removed nothing itself is fine: another tab
     may be deleting the same project. `PJ001` at any step means the project is
     gone, which the browser already takes as done. Every call carries the
     account that started the delete, through `accountBoundFetch`.
   - Batch size is measured on the scale seed: the largest that deletes that
     many 10-hour transcripts in under 10 s. The function's maximum is that
     same number.
   - `begin_project_delete` lists every file in the branch on each call. Time it
     on the throwaway stack with 5,000 small transcripts and their file rows. If
     it takes over 2 s, the route gets a function that lists only transcript ids;
     otherwise it stays.
   - **What changes for the person:** a delete that fails partway has already
     removed some transcripts, so "nothing was deleted from your library" is no
     longer true. The message says how many remain, and the dialog reads its
     transcript count again after a failure (today it loads once). The project
     stays marked, with Retry Delete, as today.
2. **One server module for deletes**, `lib/transcripts/delete.server.ts`: sweep,
   delete, up to 3 tries when a file landed in between. Both routes use it and
   keep only sign-in, the account check and their HTTP answers. The project route
   gains the retry that only the transcript route has; the transcript route keeps
   its sweep after the delete, which a retry already repeats (`TR001`).
3. **`deleteProject` in the provider.** `DeleteProjectDialog` edits two lists
   itself; it calls the provider, which removes the rows at once on success, as
   today, and reloads both lists after success and failure alike.
4. **Bulk add.** `addTranscriptsToProject` puts every id in the address: 7.9 KB
   at 200, 15.7 KB at 400, which a gateway may refuse. New
   `move_transcripts_to_project(p_ids, p_project_id)` returning the ids it
   moved as one `uuid[]` (as rows, the API would cut them at 1,000 and the app
   would drop the rest from the list as deleted), `SECURITY INVOKER`, so the
   same row policy, column grant and triggers apply, still in one statement. The
   result and its missing ids are unchanged.
5. **Tags in one read.** New `tags_snapshot()`, `SECURITY INVOKER`: every tag,
   and the transcripts of each, from one statement and in a fixed order, so
   PR 1's item 8 can tell an unchanged answer. It replaces `fetchTags`,
   `fetchTranscriptTags` and their pages (31 requests at 30,000 links), and with
   them the loop in `TagsProvider` that reads again when the two disagree. The
   client turns it into today's `TagsSnapshot`, so edits and writes don't
   change. It saves requests, not data: the whole set is still read each time.
   Reading on focus stays: tags have no live updates, so that is how changes from
   other tabs arrive.
6. **Speaker faces, measured only.** Add `project_speaker_summaries` to
   `measure-data-layer.sql`. The seed's 300 normal transcripts are in no
   project, so the script first moves them into one, inside the transaction it
   rolls back. If its median passes 100 ms there, report it for a decision; no
   schema change here.

### Reuse first

| Need | Existing piece | Change |
| --- | --- | --- |
| Batch delete | `finish_project_delete`'s checks, `transcript_delete_inventory` | One batch at a time |
| Files | `sweepTranscriptFolders`, `transcript_folder_objects` | None |
| Retry | The transcript route's loop | Moved, shared |
| RPC calls | `callRpc` | None |
| Tests | `smoke-test-projects.sql`, `smoke-test-projects-concurrency.ts`, `smoke-test-tags.sql`, the scale seed | New cases |

### Acceptance

- Tests that change on purpose: the project delete tests that expect totals.
- `test:db` and `test:db:clean`, with the three functions on `db-checks.sql`'s
  list: another account refused, an unmarked branch refused, a file left behind
  refused, too many ids refused, a resend safe, a save or an upload running at
  the same time.
- Route tests: several batches; a failure in the second, then a retry that
  finishes; the time budget reached before a batch and before a retry, and
  continued; a file landing mid-batch; two overlapping requests; the project gone
  between calls; an answer lost after a batch commits, and after the finish; the
  account changed between calls; the route stopped right after a batch commits,
  then a retry that finishes the project.
- The scale seed runs only on a throwaway stack (as `test-db-clean.sh` builds),
  for the batch size and the measurements.
- In the browser, on the usual local stack: a throwaway script gives the test
  account one project of 10-hour transcripts with small files in their folders.
  It is deleted through the app with a second tab following. No account is
  swapped, and deleting the project is the clean-up.
- 1,200 ids moved in one call (SQL), and 500 through the app; tags read, edited,
  undone and merged as before, in two tabs.

### Hosted rollout

Each step runs only on the owner's word. The migration only adds functions: it
changes no row and nothing that exists, so today's code keeps working against the
new database, and going back to it needs no database change.

1. Rehearse on hosted in one transaction that rolls back.
2. Confirm today's backup.
3. `supabase db push --dry-run` shows this one file, then `supabase db push`.
4. Merge `library-cleanup` into `main` and start the new code, never before
   step 3. Check the tags, a bulk
   add, and deleting a small test project.

## Baseline measurements

Item 9's three measures on `main` at `987b846`, taken 2026-12-22 before any
change: a production build on the local stack, headless Chrome 159 on an Apple M2
Pro, no throttling, a third of the transcripts tagged with one or two of eight
tags. Each figure is the longest main-thread task in ms, the median of 5 runs
(lowest to highest), after one warm-up run. "Changed" is a title changed in the
database and followed by the tab.

| Transcripts | (a) Opening `/transcripts` | (b) One row changed | (c) Return, nothing changed |
| --- | --- | --- | --- |
| 1,000 | 114 (108–116) | 98 (91–100) | 74 (72–79) |
| 5,000 | 566 (529–759) | 381 (366–476) | 324 (306–377) |
| 5,000, repeated | 596 (584–809) | 407 (375–502) | 332 (317–376) |

At 1,000, (a) is already within the gate's 300 ms; (b) and (c) are over its 50 ms.

## Not in this plan

- **Fewer reloads of the speaker faces.** It saves a few background requests; PR
  2 measures whether they are slow at all.
- **Recovering a late file automatically** when the request also dies at that
  moment. Too rare for its own function; the clean-up script covers it.
- **One shared store for pending edits** across tags, people and projects. It
  rewrites three working, well-tested paths and fixes no bug.
- **A simpler project people dialog.** Back, Forward and coming back to the same
  place were asked for.
- **Reading tags at most every 30 seconds.** Changes from other tabs would show
  late.
- **Loading transcripts in smaller pieces.** Project counts, filters and moves
  all use the whole list, and it is one request per 1,000 transcripts.
- **Live updates for tags.** A feature, not a fix.
- **Storing each speaker's first position** to speed up the faces, unless PR 2's
  measurement calls for it.
