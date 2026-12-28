# Live updates, lists and navigation

How open tabs follow changes, and how long lists stay quick. The rules to follow are in `AGENTS.md`.

Other tabs follow transcripts and projects by signal and reload. Statement triggers on both tables call `broadcast_list_change()`, which sends each owner touched one private broadcast, `changed` with `{ table }` and no row data, on `projects-v1:<user id>`. It goes out with the write's own transaction, so never for a change rolled back. The only policy on `realtime.messages` lets a person receive their own topic and nobody send (`authenticated` holds the INSERT grant there, so adding a send policy would open it; `test:db` checks). `supabase_realtime` publishes no table: don't subscribe to row changes.

`lib/supabase/realtime/` keeps one channel per page (`useListSignals`), which reads both lists on connecting and on returning to the tab, and polls every 5 s while there is no connection. A list stays due until a read that started later succeeds (`requestReload`); failed reads are retried, one that never answers is given up after 30 s, and one overlapping the tab's own unsaved change is discarded. Known limits: while a tab's own move or rename, or the editor's delete, waits for an answer that never comes, it stops following other changes; two windows side by side can miss a lost signal until the next change or reconnect; tags don't cross tabs.

## Prefetching

Navigation uses links (`GuardedLink`), not buttons with a router push, so Next has the page before the click. A route with an `[id]` is not prefetched usefully unless the link says `prefetch`; a person's row does once the pointer or keyboard focus reaches it, not for every row on screen, since its page is all client code. Editor links don't: that would read the database ahead of the click and could open with an old title.

## When a list can't be read

A first read that fails leaves the list empty with an error, which is not the same as having nothing: the Library, All Transcripts, Unfiled and Projects pages show an error with Try again, never the empty state. A list that has loaded once keeps its rows through later failures. On the Library, whose cards count transcripts, a failed transcript list is a full-page error, even while the projects are still loading. If only the projects fail, just their section says so and the transcripts stay.

A Try again hands its button the read's promise (`useBusyAction`, through `ErrorFallback` or `components/ui/try-again.tsx`): the button spins until that settles, takes no second press meanwhile, and works again if the read failed. People and the project people dialog do the same.

## Long lists

Lists are drawn whole, not virtualised, and stay quick at thousands of rows because an unchanged row is never drawn again. A reload keeps every unchanged row's object, and the whole array when nothing changed (`core/keep-unchanged.ts`, flat rows only; used for transcripts, projects, tags and the people directory). `TranscriptTableRow`, `ProjectTableRow`, `PersonTableRow` and `PersonRow` are memoised, so a list must hand them stable props: no inline callbacks or fresh arrays (`__tests__/rowRenders.test.tsx` counts the draws). Off-screen rows skip layout with the `skip-offscreen` utility, only at widths where rows don't wrap, and a taller row sets `--row-content`; one whose height can't be known (several tags, an error message) opts out with `--row-visibility`.

Text that depends on the time or the reader's time zone (row ages, the Library greeting, the editor's date) goes through `useClockText` (`lib/clock.ts`): one timer for the page, and a stand-in until the prerendered page has hydrated. Never read the clock while rendering.

## Tables

All Transcripts, Unfiled and a project's Transcripts are a `TranscriptList`: a search by title, filters, the Columns menu, and `TranscriptTable`. Given a `heading`, as on the project page, the list shows its count there and not beside the search. The Library's five most recently added are a `TranscriptTable` with `sortable` off. shadcn's Data Table pattern with two differences:

- **Rows are grids of `div`s with table roles** (`components/ui/table.tsx`), because `skip-offscreen` does nothing on a real table row. The heading row sticks under the page's header, so no box around a table may scroll or clip it.
- **TanStack Table holds the headings, not the rows' cells.** It keeps the sorting chosen, and which columns show and in what order. `TranscriptTableRow` takes the transcript itself, since TanStack's row objects are new whenever any row changes, and would draw every row again.

`sortTranscripts` (`core/transcripts/sort.ts`) does the sorting: what is empty comes last either way round, and equal rows go by meeting day, then when they were added. `fitColumns` gives titles the room first: Tags shrinks to one tag, then goes, then Date added, Duration, Project and Date. In a compact row (a phone) the status and the date are written under the title; a finished one has its project and duration there too, and where all three don't fit the duration goes first, then the project (`CompactLine`'s `dropLast`), so a name is never squeezed to nothing. Tags are not shown. While the column sorted by has no room, the list goes by date. `useColumnFit` measures the table before it is first painted and answers with a new object only when a column changes, so dragging a window doesn't draw the rows at every pixel.

**Filters.** `core/transcripts/filter.ts` holds the rules: within a kind any choice is enough, a second kind narrows further, a project takes in those inside it, and the ready-made dates are Search's. `components/FilterMenu.tsx` draws the button, its menu and the labels for whatever kinds it is given, and knows nothing of transcripts. A page without a Project column has no Project filter. The choice belongs to the page and goes with it. A filter on a tag that is merged follows it to the other (`survivor` in the tag store), wherever the merge was made, and goes back if the merge fails. The search and the filters are deferred, and new columns are fitted in a transition, so a tick shows at once while a long table catches up.

**Manage tags** is one dialog for the whole app (`ManageTagsProvider`, opened with `useManageTags`), because a change in it can take away the row or the label it was opened from. Open it once the menu or box before it has closed and given its focus back, and say where focus goes afterwards.

**Columns.** A page names the columns that belong there; `useTranscriptColumns` gives those the person shows, in their order (`transcriptColumns` in the preferences). While a column is dragged only CSS moves the items: moving one in the page would end the drag under a finger. The table changes once, on letting go. Hiding the column sorted by goes back to the newest first.

**Ticking.** `useTranscriptSelection` belongs to the page, not the list, because a move that empties the list and then fails has to bring the ticks back with the rows. A search, a filter or a change from another tab never alters what is ticked. One out of view is still ticked and counted in the bar ("1 not shown", which shows only those ticked), so the list stays while anything is ticked, even with nothing left in it. One that no longer exists drops out by being left out of the count, not unticked. The selection goes to the rows as plain booleans, and the box is drawn apart from the row's other cells, so ticking thousands at once draws only their boxes. Neither fades: thousands of transitions at once held up Safari for seconds. The bar goes into a holder that is always at the foot of `<main>` (`data-page-foot`), because adding a child to `<main>` itself makes Safari restyle every row. On a touch screen it appears without sliding in, because an iPhone drops a tap made while something is appearing, such as the second of two quick ticks. `SelectionBar` is drawn over the page and its buttons are `BarAction`s; on a phone they are only icons, and there is no room for a fourth.

**Moving.** Every move goes through `useMoveTranscripts`, from the row menu and the bar alike. The dialog settles what it will move as it opens, names all of it and says which aren't in view, as Delete's does. On a touch screen it doesn't open in its search field, whose keyboard would cover the projects. Undo is built only from the `moved` that `move_transcripts` answers with, never from what the page showed, and goes back one project at a time (`core/transcripts/move.ts`). `return_transcripts_to_project` leaves alone whatever has been moved again since, so it can be sent twice. An answer that never comes is given up after 20 s and may still have gone through, so the message says it couldn't be confirmed and the list is read again (`requestReload('write')`). Changing account closes a toast that offers Undo.

**Exporting.** The bar and the row menu open the editor's export dialog (`editor.md`, "Exports"). Once the files have arrived only those that failed stay ticked; closing the dialog before that changes no ticks. One being deleted from this tab when its turn comes is skipped and named, like one that isn't finished.

**Deleting.** `lib/transcripts/deleteQueue.ts` deletes transcripts one at a time, for as long as the page lives and whichever screen is open. The dialog settles its list as it opens, names all of it and closes on confirming; the queue takes over. The editor's own Delete has its own dialog, which waits.

- **It keeps its state apart from the lists**, which go on following other tabs. A row stays, faded and out of use, until the server confirms; the ids confirmed are then left out of every read, so an older answer can't bring one back.
- **Anything new that acts on transcripts asks `isBeingDeleted` as it acts**, not only as it is drawn. Moving, exporting, starting, opening (`GuardedLink`), adding to a project and deleting a project that holds one already do. The browser's own Back can still open one; it then behaves as if another tab had deleted it.
- **No answer is not a failure.** The same delete is asked for again after 1 and 3 seconds, which is safe, then the queue pauses as "not confirmed" with Try again and Stop. It never goes on without knowing, so at most one is in doubt. An answer is waited for longer (90 s) than a delete may wait for a save (55 s).
- **Stop lets go of those not started.** The one under way may still be deleted, so its answer is waited for.
- **Closing the tab asks first, and signing out in this tab is held.** Signing out in another tab isn't: the queue closes with the account's part of the page, and what wasn't started is kept.
- `DeleteNotices` draws it on every page, in the toasts' place but not as toasts (`components/ui/notice.tsx`): time and Escape leave them alone, they never take an Escape meant for a dialog, and they are out of the way while one is open.

A popover or menu over the rows is modal: otherwise a tap that closes it on a phone also opens the row under the finger.

`ProjectTable` is the same pattern for projects, on `/projects` and for a project's sub-projects. Its counts and latest meeting day come from `branchTotals`, so they include every sub-project but one being deleted. `/projects` lists the top level, and a search looks at every project and says where each one is. The tables share their headings and row parts (`components/ui/table.tsx`) and how they are measured (`lib/hooks/useFit.ts`).

Every table but the transcripts' is a `SortedTable`: headings that sort, over rows the caller has put in order.

**People.** The People table, and `AppearanceTable` for the transcripts in a person's dialog, on the People page and in a project's people dialog. `core/people/directory.ts` sorts both. In a dialog the headings stick to the top of its own scroller (its own `--header-height`). `AppearanceTable` measures the box around the table, which is there while the rows load: they are then drawn as they arrive, so a dialog can put its scroll back. `lastSeenDay` gives the day of a person's latest meeting. A count above 0 with no day means it isn't known, and says so.

The filter's menu also has Show hidden people (`toggle`) and leads to **Manage organisations**, the same idea as Manage tags. A write there goes into the directory at once, before the list is read again. A field in a dialog that can sit low on a phone uses `useAboveKeyboard`, so the dialog ends above the keyboard.

Starting a transcript lives in `ProjectsProvider` (`useTranscriptStarts`), so a start under way, and the key of one whose answer was lost, survive going to another page. It counts as under way until the list has been read again. A failed start is a toast. The Failed box reads its reason each time it opens. The Move, Export and Delete dialogs belong to the page, not the list, which goes with its last transcript while the request may still fail.

## Chosen, not missing

Weighed in the December 2026 clean-up and left as they are on purpose:

- **The whole transcript index is read**, in pages of up to 1,000 rows, because project counts, filters and moves all use it.
- **The Library's speaker faces are read again** when the recent projects, the number of transcripts or the newest `updated_at` change, and on focus. It was measured and is fast enough.
- **Tags, projects and people each handle a pending edit their own way.** One shared store would rewrite three working, tested paths and fix no bug.
- **The project people dialog follows Back and Forward and returns to the same place.** That was asked for, and it is why the dialog has its own small router (`usePeopleDialogRoute`).

And in the Library redesign:

- **Dates are changed only in the editor**, and transcripts are opened, not edited, from a table. The Library's five have no ticks or sorting, and only Sub-projects folds away on a project's page.
- **Add Transcripts offers no Undo**: they can be ticked and moved back.
- **The tables use today's colours.** Lighter links and a softer red in the dark theme were drawn and turned down (#198).
- **Small limits, left as they are.** Deleting thousands at once makes Safari scroll unevenly. With 5,000 rows a change of the window's width can pause for up to about 0.2 s. A tag merged in another tab goes from this one's filter. In the filter, a project named "Unfiled" looks like the built-in one.
- **Not part of it:** deleting a project as a background job (#109), reaching Undo in a person's dialog by keyboard (#115), and getting deleted transcripts back (#146).
