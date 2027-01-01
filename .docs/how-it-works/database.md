# Database, storage and deletion

Who may write what, how files belong to transcripts, and how deletes work. The rules to follow are in `AGENTS.md`.

## Supabase clients

Three separate Supabase client factories — use the correct one for the context:

- `infra/supabase/client.ts` — browser-side (Client Components); one shared client signed with the WorkOS access token from `infra/workos/access-token.ts`, which `AuthProvider` fills from AuthKit
- `infra/supabase/server.ts` — server-side (RSC, API routes, Server Actions); signed with the token from AuthKit's `withAuth()`. The proxy renews a token with under 30 s left, which is enough for short routes and for exports (10 hours of transcript took 5 s at most). Only the two delete routes pass `refreshSession: true` to renew it as they run, since they may wait 55 s for a save
- `infra/supabase/admin.ts` — service-role client for Inngest functions (bypasses RLS)

All three are typed from `database.types.ts`, so a renamed column or a wrong RPC argument fails `typecheck`. Browser queries live by area in `lib/supabase/queries/`; database functions are called through its one `callRpc(name, args, schema)`. What a failed call means is read from its code in `core/db-errors.ts`; the words a person sees stay with each area (`lib/people/errors.ts`, `lib/supabase/project-errors.ts`).

Also in `infra/supabase/`: `storage.ts` (media links and file removal, server only) and `storage-files.ts` (bucket names, limits and paths, safe in the browser). With `accessToken` set, `supabase.auth` is unavailable: never call it.

## Browser vs. server writes

The server client runs as the same `authenticated` role as the browser, so a route only guards what that role cannot do itself. The browser talks to Supabase directly for reads and for single-step writes the database fully guards (RLS, column grants, triggers, or `SECURITY DEFINER` RPCs). Anything that needs a secret, touches Storage and the database together, or starts background work goes through a route. Guarantees belong in the database functions, not the route, because those functions are callable from the browser too. Pipeline state (`jobs`, including `result_object_key` and the `error_*` columns, transcript `status`/`duration_seconds`, waveform fields) is written only by the admin client. Segment and word rows are written by the admin client, except that the editor splits a segment and undoes the split through the guarded `split_segment` / `rejoin_segments` RPCs: they create and remove segment rows and move words between segments, but never change a word's text or timing. The browser's only segment text write is `set_segment_texts_guarded`, guarded by `revision` and the text it replaces, its only title write after the create is `update_transcript_title_guarded`, and its only meeting date write is `set_transcript_meeting_date`. It has no UPDATE grant on segment text, titles or `source_object_key`; the only transcript column it updates directly is `project_id`.

## Transcript files and deletion

A transcript owns every object under `{user_id}/{transcript_id}/` in the `media`, `waveforms` and `transcription-results` buckets, linked or not; CHECK constraints keep its keys inside that folder, and the browser links `source_object_key` only through `link_transcript_source`, once the file is stored: a resend of its own link succeeds without writing, any other key is refused, and a recovered title replaces only the title read before the upload. The `media` upload policies let the browser upload only into a transcript of its own that has no media linked yet; Storage checks them when an upload starts and again at each piece of a resumable one, so a piece already under way can still finish. `delete_transcript`, `delete_project_transcripts` and `finish_project_delete` refuse while a folder still holds a file, so both delete routes go through `lib/transcripts/delete.server.ts`: sweep the folder inventory (`transcript_delete_inventory`), delete the rows, sweep once more, up to 3 tries when a file landed in between. `transcription-results` has no user policies at all, so the routes remove those files with the admin client, using the user's own inventory. The folder check is point-in-time: an upload that commits after it is removed by its writer's compensation or the post-delete sweep. `scripts/cleanup-orphaned-media.mjs` lists files nothing links to, and never deletes: one can be the only copy of a recording, or a result a retry will use. For the same reason capture checks what is stored before it sends a file again, and never uploads over a longer copy.

When the database gives the delete route no answer, the route says so (`unconfirmed`), since the transcript may be gone. Before it refuses for a reason that doesn't show the transcript is still there, such as a folder it couldn't read, it looks: if the row is gone, an earlier request whose answer was lost may have deleted it, and the next try sweeps what is left. The browser never reports it as failed (`deleteRefusal`), and asks again.

## Deleting a project

This takes as many requests as it needs. The route marks the branch (`begin_project_delete`; nothing can enter or leave a marked one, so what is left only shrinks), deletes its transcripts with their files 4 at a time (`delete_project_transcripts`, which refuses more: change `PROJECT_DELETE_BATCH` with it; a 10-hour transcript takes about 2 s uncached), then the emptied project (`finish_project_delete` with no transcripts). Before that, or before stopping for time, it sweeps the folders of every batch it deleted once more, since an upload may have finished during a later one. It starts no batch after 180 s, since one may wait 55 s for a save, and answers `{ done: false, remaining_transcripts }`; `deleteProjectRequest` calls again until done, and gives up only when that number hasn't fallen since its previous call. Every step can be repeated, so a request cut off anywhere is finished by the next, and two tabs may delete the same project. A delete that fails partway has already removed some transcripts or files: no message may say that nothing was deleted. The project stays marked, with Retry Delete. `deleteProject` in `ProjectsProvider` takes the rows out of both lists on success and reads both again either way.

## Deleting an account

`POST /api/account/delete` only sets `app_users.deleting_at` and starts the `delete-accounts` job. From then on `current_user_id()` is NULL for that person, so every policy and function refuses them, on every device. A playback link already handed out works on for up to an hour, or until its file is removed. The job, which also runs every hour for whatever is left, then removes three things that don't wait for each other: the person at WorkOS, the rows (`delete_account_rows`, 4 transcripts a call) and the files (`account_files_to_delete`). Both functions are server only and refuse an account that isn't marked.

- **Rows go before files**, the other way round from deleting a transcript. There the transcript's row is what says files are left; here the account's row is, and it goes last.
- **The account's row stays for a day**, and until all three have gone through in the same run, to catch a file that lands late: the address of a resumable upload can work for 24 hours. It holds two ids, no name or email.
- `failed_events` are deleted with their transcripts here, since afterwards nothing says whose they were.
- Logs, errors and what the job's steps return never hold a file's name, which can be an upload's title.

## Moving transcripts

`move_transcripts` moves any number to a project or to Unfiled (NULL) in one statement and sorts every id asked for into `moved` (with the project each came from), `already_there` and `missing`. Only `missing` ones may leave a list. It locks the rows before reading where they are, so an Undo built from `moved` sends each to the project it really left. `return_transcripts_to_project` is that Undo, one call for each project: it takes back only those still where the move put them, and `returned` also counts those already back, so it can be sent again. Both answer with one JSON value, because the API cuts rows off at 1,000.

## Data model

Every table is protected by RLS, and `anon` can reach none of them; `scripts/db-checks.sql` fails on a table or grant that breaks either. Owner columns reference `app_users(id)`, not `auth.users`.

**Migrations** (`infra/supabase/migrations/`) start from one baseline, `20261108000000_baseline.sql`, which replaced the first 47 files, itself keeping the last one's version. A machine whose local database still has those 47 keeps its data by repairing its history, never by a reset: from `infra/`, `supabase migration repair --local --status reverted` with the 46 other versions (`git ls-tree --name-only 85ced41 supabase/migrations/`), the same with `--status applied 20261108000000`, then `supabase migration up --local`. On hosted, `postgres` is not a member of `supabase_realtime_admin`, as it is locally: a migration may create and drop policies on `realtime.messages` there, but not rename one.

## The meeting date

`transcripts.meeting_date` is the day the meeting took place, a plain calendar day. NULL means the day the row was added in the reader's own time zone, which the database can't know, so nothing was backfilled. `core/transcripts/meeting-date.ts` alone says which day to show. A recording keeps the day it started, by the device's calendar at that moment (`startedOn`), so one saved days later or after a flight keeps its day; a file sends none. A CHECK allows one day past UTC's today (UTC+14 is ahead) and nothing before 1900. The create route leaves out a day the CHECK would refuse, so a device with a wrong clock can still save its recording. The Library's lists stay in `created_at` order.

When a person was last seen goes by the same rule. `people_directory` answers with their newest `meeting_date` and the newest `created_at` among their transcripts without one, and `lastSeenDay` (`core/people/directory.ts`) takes the later day in the reader's time zone. Write it with `dates.calendarDay`, never `dates.day`, which is the day before west of UTC. Their transcripts are listed by meeting day, sorted in the browser for the same reason. After a merge the app works the day out from the transcripts it has listed; if one of them isn't there, it says "Last seen unavailable" until the directory is read again. The editor's speaker picker and `project_people` still go by the day added.

`transcripts.capture_source` says whether the audio was a `recording` made in the app or a `file`. It is set with the row and never changes. It is NULL on rows made before it was kept, since nothing stored told the two apart for certain. Nothing in the app reads it yet.

## Owners on segments and words

Both carry `user_id`, tied to their parent's by composite foreign keys, so their read policies compare it directly instead of joining to the transcript: words reads stay fast however many transcripts an account has. Whatever inserts them must set it. `words` keeps only what the app reads; the rest of what an engine returned is in `transcription-results`.

`segments.revision` counts shape changes (split, rejoin). Every write to a segment names the revision it was made against, text saves and speaker changes alike, so text typed against an old shape is refused rather than written into the new one, where it would duplicate the moved text, and a speaker change chosen while a segment was whole is refused rather than applied to its first half only.

## Saving a transcript

`save_transcript_segments` may run for 45 s and locks only its own transcript's row. It doesn't take the account's speaker lock (`lock_speaker_identity_writes`), which splits, speaker changes and merges take, so the person's other transcripts stay editable meanwhile. That is safe because everything holding the account lock works on completed transcripts or on speakers linked to a person, and a save has neither. It reads its job without a row lock: completion locks the job first, then the transcript. A speaker call aimed at the transcript being saved still takes the account lock before it waits for the row, so it can hold up the others for as long as the API waits for a lock (8 s); the editor offers none until the transcript is completed.

## People and organisations

The browser picks a new person's id, so `create_person` sent again after a lost answer returns the person already made, as they are by then. If they were deleted in between, it makes them again. The New person dialog keeps one id per name while it is open. `rename_person_guarded`, `set_person_color`, `set_person_organisation` and `rename_organisation` succeed when the value is already the one asked for, and refuse any other unexpected value.

## Jobs

`jobs.engine_request_id` is the engine's own id for the job, unique across all engines, because an error from Deepgram names nothing else. `jobs.engine_failure_id` is a second one, only from ElevenLabs, whose callback about a failure names that instead. Every job is a transcription. `failed_events` rows outlive their transcript, so a daily job deletes them after 30 days. A job that runs on an earlier attempt's result has `reused:<jobId>` as its `engine_request_id`. `engine_copies_to_delete` (server only) lists what is still to be deleted at the engines; a trigger fills it whenever a transcript is deleted, however that happens (see `transcription-pipeline.md`).

## The Library's order

The Library reads newest first in pages of 1,000 (OFFSET), with no index matching that order. This was measured and is fast enough: the first page takes about 0.1 ms. Measure again (`scripts/measure-data-layer.sql`) before adding one.

## Tags

`tags` (name unique per person ignoring case, colour from `speaker_palette()`) and `transcript_tags` link them to transcripts; both cascade with their owners. The browser reads them all in one call, `tags_snapshot`, whose fixed order lets an unchanged answer be recognised; every write is a `SECURITY DEFINER` function (`add_transcript_tag`, `remove_transcript_tag`, `create_transcript_tag`, `undo_created_tag`, `rename_tag`, `set_tag_color`, `delete_tag`, `merge_tags`) that recognises its own earlier success, so a resend after a lost answer is safe. The client picks a new tag's id; `create_transcript_tag` answers `own` (that id exists: a resend), `adopted` (another tag has the name, and is used instead) or `created`. Undoing a create deletes the tag unless another transcript uses it by then (`kept`). `lib/tags/TagsProvider.tsx` holds every tag and link for the app, with pending edits on top, and drops a reload that started before a write was answered; the editor's tag changes are steps of its history (`useTranscriptTags`), and rename, recolour, delete and merge are not. `scripts/smoke-test-tags.sql` and `scripts/concurrency-test-tags.sh` (local only) test the functions.

Storage buckets: `media`, `waveforms` and `transcription-results` (server-only; each engine's result as it returned it). Job failures are recorded in `jobs.error_message`, `error_type` and `error_detail`; `transition_job_status` refuses fields it does not know.
