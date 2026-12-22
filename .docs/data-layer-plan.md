# Data layer: schema, access and guarantees

Status: agreed with the Claude reviewer after four rounds and with Codex
after its final amendments, 2026-12-20. PR 4 (live updates), added afterwards
at the owner's request, was simplified on 2026-12-22: a signal and a reload,
instead of fetching rows by id. Source: the data-layer review
(schema, RLS, RPCs, storage, queries, realtime) and its verification on `main`
at `85ced41`.

A baseline on the integration branch, then four PRs into it, then one PR into
`main`.

## Branch structure

| Step | Branch | Into | Starts from |
| --- | --- | --- | --- |
| Baseline | `data-layer` (direct commits) | — | `main` |
| PR 1: schema and types | `data-layer-pr1` | `data-layer` | after the baseline |
| PR 2: write guarantees | `data-layer-pr2` | `data-layer` | after PR 1 merges |
| PR 3: reads at scale | `data-layer-pr3` | `data-layer` | after PR 2 merges |
| PR 4: live updates by signal | `data-layer-pr4` | `data-layer` | after PR 3 merges |
| Final | `data-layer` | `main` | after PR 4 merges |

The baseline and each PR are reviewed (plan, then implementation) before they
merge. Create each PR branch only
when the one before it has merged.

**Migration freeze.** While `data-layer` is open, no new migration lands on
`main`. One that must land is carried into the baseline migration before the
final PR.

## Working rules

- **Hosted data is kept.** Hosted Supabase holds the owner's real library.
  Every migration preserves existing rows and backfills new columns. Hosted is
  only read until the rollout, and every hosted step runs only on the owner's
  word (see "Hosted rollout").
- **Local stack only.** Run everything through the Docker stack
  (`infra/start-local.sh`, `infra/.env.docker`). Host `next dev` reads
  `frontend/.env.local`, which points at hosted.
- **No repo bloat, no personal details.** No committed logs, result files,
  screenshots or reports; measurements go in the PR description. Scripts that
  stay are reusable tools in `frontend/scripts/`, like the smoke scripts.
  Repo files never name the owner or carry absolute home paths.
- **Fewer tests where possible.** Database behaviour is tested against a real
  database (SQL checks), not by matching migration text. The suite shrinks
  overall: PR 1 deletes ~1,100 lines of text tests.
- **Measure before choosing.** Items marked *gated* ship only if their
  measurement says so; otherwise the PR records the number and skips them.
  Measurements run as `authenticated` on the baseline's heavy-account seed,
  median of 10 runs, with buffer counts where a query plan is compared.
- **`deepgramPipelineBaseline` is not updated to make a change pass.** No PR
  here changes what the payload builder produces (see PR 3).
- **Reuse first.** Each PR's plan carries a reuse table. New helpers only where
  the table says why the existing one can't do it.
- **Separately reviewable.** Within a PR, each scope item is its own commit
  with its own evidence in the PR description.
- `CHANGELOG.md` and the `CLAUDE.md` updates are written once, at the end of
  the integration branch. This plan is deleted before the final PR into `main`.

## Baseline (integration branch)

Goal: database tests and measurements exist before anything changes, against
today's 47 migrations. These commits stand on their own: if the squash in PR 1
is delayed by hosted drift, the tests still hold.

1. **This plan.**
2. **`npm run test:db`.** One runner over every `scripts/smoke-test-*.sql`
   (10 files, each ending in `ROLLBACK`), `smoke-test-projects-concurrency.ts`
   (refuses non-local URLs), both `concurrency-test-*.sh` (each deletes its own
   account on exit), and a new read-only `scripts/db-checks.sql`:
   - every `SECURITY DEFINER` function sets `search_path`;
   - callable functions (not returning `trigger`): `anon` can execute none in
     `public`, and `authenticated` only those on an explicit allowlist of
     browser RPCs, starting as today's grants;
   - trigger functions are checked apart: a trigger function can't be called
     directly, so some still inherit `PUBLIC` execute today; the check lists
     each one's ACL explicitly against an expected list, rather than failing
     the callable-function rule;
   - every policy calls `current_user_id()` only inside `(SELECT …)`;
   - nothing uses `auth.uid()`;
   - the global default privilege `REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC`
     (`explicit_data_api_grants.sql:20-22`) is present;
   - `supabase_realtime` publishes exactly today's tables (`transcripts`,
     `projects`, `jobs`, `speakers`).
   Locally it runs against the running stack with no reset, so the local test
   user is never touched; `seed.sql` is not part of it. The runner takes the
   database container and URL from the environment (`SUPABASE_DB_CONTAINER`,
   `SUPABASE_DB_URL`, which the scripts already read) instead of assuming the
   default stack. Later PRs edit the allowlist and the publication list with
   the change they make.
3. **`scripts/test-db-clean.sh`.** Builds a clean, disposable stack from the
   migrations and runs `test:db` against it: copies `infra/supabase` to a temp
   folder, leaving out `.temp` (it holds the hosted link: `project-ref`,
   `pooler-url`, `linked-project.json`), with its own `project_id` and shifted
   ports, and with `[auth.third_party.workos]` switched off in the copy's
   `config.toml`. The checked-in config expects `WORKOS_ISSUER_URL`; the SQL
   tests set fixture JWT claims themselves, so the clean stack needs no
   WorkOS settings and no secrets of any kind, runs `supabase start -x`
   for unused services, passes that stack's container and URL to the runner,
   optionally writes the catalogue dumps PR 1 compares, then `supabase stop
   --no-backup`. It never touches the developer's own stack. There is no CI:
   `test-db-clean.sh`, `typecheck`, `lint` and `test:ci` are run by hand
   before each merge.
   The throwaway stack runs hosted's Postgres build (17.6.1.063, pinned in the
   script; the developer's own stack is on 15 per `config.toml`). The newer
   17.6.1.106 image crashes whenever a role calls a function it may not
   execute (its `supautils`); hosted's build doesn't. `scripts/db-catalogue.sql`
   compares a build with hosted, run the same way on both.
4. **Missing smoke coverage.** `split_segment`, `rejoin_segments` and
   `update_transcript_title_guarded`: replay, refused stale revision, other
   account refused. (`set_segment_texts_guarded` is already covered.)
5. **Heavy-account seed and measuring scripts.** `scripts/seed-scale-account.sql`
   (local only, incremental: 300 transcripts × 250 segments, ~100 linked
   people, some 10-hour transcripts, one large project, plus a light account)
   and `scripts/measure-data-layer.sql` (the editor's words query as PostgREST
   sends it, `editor_people_context`, `people_directory`, the Library list,
   and `delete_transcript` / `finish_project_delete` inside a rolled-back
   transaction). Baseline numbers are recorded in the baseline's review, not
   committed. 2026-11-03 reference: words query 15 ms at 3 transcripts,
   120–130 ms at 300.
6. **Read-only hosted checks.** `supabase migration list --linked` (all 47
   applied); read-only `supabase db dump --linked` and catalogue queries for
   drift against the 47-file build; row counts; database size and headroom.
   Nothing on hosted is locked or written.

### Acceptance

- `test:db` passes on the running local stack and on a clean 47-file build
  from `test-db-clean.sh` (proving the migrations apply from zero), and fails
  when a check is broken on purpose (one deliberate break per check type, shown in review, not
  committed).
- Baseline measurements and hosted check results are recorded in review.

## PR 1: schema and types

Goal: the schema can be read in one file, and a renamed column or misspelled
RPC argument fails to compile. No behaviour change.

### Scope

1. **Baseline migration.** Replace the 47 migrations with one, generated by
   `supabase migration squash` against a local build (its default `--local`,
   or `--db-url` to the clean stack; never `--linked`, which would rewrite
   hosted's history long before the rollout) and completed by hand with what it leaves out
   (the `storage.buckets` rows). Locally, `config.toml`'s `[storage.buckets.*]`
   overwrite the migrations' bucket settings on every start (the `media`
   types become `audio/*`, `video/*` instead of hosted's explicit list); make
   the config match hosted or drop those sections, so local and hosted agree.
   Arranged by section: tables and constraints,
   indexes, functions (one definition each), triggers, grants and default
   privileges, policies, storage, realtime. Comments carry only the reasons the
   code doesn't show.
2. **Proof of equivalence.** `test-db-clean.sh` builds both: once from the 47
   files (on the commit before the squash) and once from the baseline, and
   `test:db` passes unchanged on both. The two builds and hosted (read-only)
   agree on: the
   `public` schema dump, `pg_policies` for `public`/`storage`/`realtime`,
   `storage.buckets`, `pg_publication_tables`, `pg_default_acl`. If hosted
   differs from the 47-file build, stop and report.
3. **Local history.** `supabase migration repair --local` marks the 47 old
   versions reverted and the baseline applied (no reset); the steps go in the
   PR description for other machines.
4. **Tests and files that read old migrations.** Delete the 11
   `__tests__/*Migration.test.ts` and `__tests__/realtimePublication.test.ts`
   (covered by `db-checks.sql`). Point `__tests__/speakers/palette.test.ts` at
   the baseline. Sweep the 26 files whose comments cite old migration names.
5. **Delete finished one-offs:** `scripts/move-job-payloads-to-storage.ts` and
   `scripts/view-results.ts` (hard-coded id, reads hosted `.env.local` with the
   service role).
6. **Generated types.** `frontend/infra/supabase/database.types.ts` from
   `supabase gen types typescript --local`, `npm run db:types`, and a `test:db`
   check that the committed file matches a fresh generation.
7. **Typed clients and one RPC helper.** Client factories return
   `SupabaseClient<Database>` (`infra/supabase/{client,server,admin}.ts`,
   including `createClientForUser`). Split `lib/supabase/queries.ts` (1,078
   lines) by area into `lib/supabase/queries/{transcripts,projects,segments,speakers,people,tags}.ts`,
   re-exported so imports don't change, around one `callRpc(name, args,
   schema)` typed from `Database['public']['Functions']`. Remove casts the
   typed client makes unnecessary (`queries.ts:484`, `export-data.ts:129`);
   the generic `paginateRows<T>` cast may stay with a one-line reason.
8. **Row schemas.** A type-level test that each row schema in
   `contracts/db.ts` has the same keys as its `Tables<'…'>`; fix the stale
   source comment at line 17. `WordSchema` is fixed in PR 3. No schemas for
   tables the app never reads.

### Reuse first

| Need | Existing piece | Change |
| --- | --- | --- |
| Squash | `supabase migration squash` | Plus bucket rows by hand |
| Equivalence | The baseline's `test:db` and `db-checks.sql` | Run on both builds |
| Row shapes | Zod schemas in `contracts/db.ts` | Stay the runtime source; checked against generated types |
| RPC calls | ~35 call/throw/parse blocks | One `callRpc` |

### Acceptance

- Item 2's comparisons are empty for both local builds and hosted.
- `typecheck`, `lint`, `test:ci`, `test:db` pass; existing tests pass without
  edits other than imports and the deletions above.
- Renaming a column in a scratch migration makes `typecheck` fail (shown in
  review, not committed).

## PR 2: write guarantees

Goal: the database itself enforces what today holds only by convention.

### Scope

1. **Capture links media through a guarded RPC.** Today capture links the
   media and, for a recovered recording, sets the recovered title in one
   direct update (`lib/capture/upload.ts:411-415`). Replace it with one
   `SECURITY DEFINER` function, e.g. `link_transcript_source(p_id, p_key,
   p_title)`, that keeps that single atomic write: sets `source_object_key`
   and the recovered title (when given) in one `UPDATE … WHERE
   source_object_key IS NULL`, and only on that first link (the existing
   folder CHECKs still apply). If the row is already linked to `p_key`, it
   returns success without writing anything, so a retry after a lost answer
   never rewrites the title. A different key is refused. As the function owner
   it skips `protect_transcript_server_columns` (which returns early for
   `postgres`), so its own `WHERE` is the only "linked once" guard; the
   refused second key test covers it. The trigger's browser branch for
   `source_object_key` becomes unreachable once the grant is revoked and is
   removed with it. Capture's existing
   rejection classification (`classifyProjectLinkWriteRejection`) maps its
   errors. Tests cover a first link, a retried link after a lost answer, a
   link with and without a recovered title, a refused second key, and the
   regression case: the link succeeds, its answer is lost, another tab renames
   the transcript, and the retry succeeds and keeps the newer title.
2. **Guarded editor writes.** Make `set_segment_texts_guarded` and
   `update_transcript_title_guarded` `SECURITY DEFINER` with
   `search_path = ''` (both already filter by owner explicitly). Then revoke
   `UPDATE (text, is_edited)` on `segments` and drop its UPDATE policy, and
   revoke `UPDATE (title, source_object_key)` on `transcripts`; `UPDATE
   (project_id)` stays for project moves. Delete the unused `updateTranscript`
   and `TranscriptUpdateSchema`, with the case that uses it in
   `__tests__/transcriptTitleCap.test.tsx`.
3. **Uploads only into an unlinked transcript of one's own.** Capture uploads
   with `upsert: true`, so a same-key retry or a TUS finish over an existing
   object goes through the `media` UPDATE policy, not INSERT. Both the INSERT
   and UPDATE policies require `(storage.foldername(name))[2] = t.id::text`
   for one of the caller's transcripts with `source_object_key IS NULL` (text
   comparison, no uuid cast); the UPDATE policy checks it in both `USING` (the
   existing object) and `WITH CHECK` (the new one). Storage checks policies
   when an upload starts and finalises as superuser, so once media is linked no
   new upload into its folder can start from the browser; one already under way
   can still finish (capture never does this: it links only after its own
   upload). Media preparation's replacement uses the admin client and is
   unaffected. Check on the local stack: small single PUT, a same-key retry
   of it, TUS over 6 MiB with a same-page resume, recording save, recovery
   save, and an overwrite attempt after linking (refused).
4. **Key terms on the transcript.** Add `transcripts.key_terms text[] NOT NULL
   DEFAULT '{}'`. The limits stay the ones the route already applies
   (`KeyTermSchema`: ≤ 100 terms, ≤ 100 characters counted as code points,
   ≤ 6 words split as JavaScript's `\s` splits); the database repeats them in
   a validated CHECK, through `key_terms_valid(text[])`, which both writing
   roles may run. Not `NOT VALID`: Postgres would still check every later
   update of an old row, so an over-limit term would freeze its transcript.
   Existing terms are copied over exactly, duplicates kept; an existing term
   over the limits fails the migration as a whole, leaving `watchlist` as it
   was. `GRANT INSERT (key_terms)` to `authenticated`. Backfill from
   `watchlist` ordered by `created_at`, then `ctid` (no order was ever
   promised, and terms saved together share `created_at`), with
   `updated_at` left as it was. Then drop
   `watchlist`, its policies, grants and contract types. `createTranscript`
   writes them in the row insert (a failure fails the create instead of being
   logged); `startTranscription` reads them from the row it already loads.

### Reuse first

| Need | Existing piece | Change |
| --- | --- | --- |
| Definer pattern | Definer functions with explicit owner filters (e.g. `set_speaker_custom_label`) | Three more |
| Self-recognising writes | `update_transcript_title_guarded`'s "already holds the new value" rule | Same rule for the link |
| Link rejection handling | `classifyProjectLinkWriteRejection`, capture's retained-submission Retry | Unchanged; fed by the RPC's errors |
| Key term limits | `KeyTermSchema`, `MAX_KEY_TERMS` in `contracts/api.ts` | Mirrored in the CHECK |

### Acceptance

- Direct `UPDATE` of segment text, a title or `source_object_key` as
  `authenticated` is refused. In the browser: editor text, title, split and
  undo; file upload; recording save; recovery save with a recovered title;
  Retry after a link whose answer was lost.
- Every upload path in item 3 works; an upload into a folder with no
  transcript, or one started after the media is linked, is refused.
- A create with key terms over any limit is refused by the database as well as
  the route; every existing key term is copied over unchanged.
- One full transcription completes on the local stack with key terms.

## PR 3: reads at scale

Goal: reads that grow with the account stay cheap, and each fix is the
smallest one that meets its target.

### Scope

1. **Segments and words carry their owner.** `user_id` on both, with composite
   FKs that **replace** the single ones (`segments (transcript_id, user_id) →
   transcripts (id, user_id)`, `words (segment_id, user_id) → segments (id,
   user_id)`; two FKs between the same tables would make PostgREST's embed
   ambiguous). Both read policies become `user_id = (SELECT
   current_user_id())`. `save_transcript_segments` and `split_segment` set it.
   Target: the editor's real words request at most 20 ms (median) at 300
   transcripts and within 5 ms of a 3-transcript account.
2. **Unused word columns dropped**, in the same migration: `confidence`,
   `speaker`, `speaker_confidence`, `paragraph_index`, `sentence_end`,
   `created_at`, `updated_at`, and the `update_words_updated_at` trigger. The
   raw result stays in `transcription-results`. The pipeline still sends the
   fields and `save_transcript_segments` ignores them, so the payload builder
   and the `deepgramPipelineBaseline` snapshot stay unchanged.
3. **A longer limit for saving a transcript.** `save_transcript_segments` sets
   its own `statement_timeout` of 45 s. Under the API's 8 s, a 10-hour
   transcript could be transcribed and then fail to save. While a save runs, a
   speaker change or split in the same account waits, and past 8 s fails with
   Retry; text edits don't wait. `delete_transcript` and
   `finish_project_delete` get 55 s, for the statement and for waiting on a
   lock: their routes remove the files first, so they must outlast a save
   rather than leave a transcript without its audio. All stay under the 60 s
   an API request may take.
4. **Speakers with the segment snapshot.** `get_editor_segment_snapshot`
   returns `{ segments, speakers }` from one statement, and every reload in the
   editor puts both in place together. People are read after them; if a reload
   brings a speaker linked to a person the editor doesn't hold, they are read
   once more. Retry after speakers failed to load is the same queued refresh as
   returning to the tab. The first load still reads the two separately, so
   the rare "Unknown speaker" remains possible there until the next return.
5. **People.** The `person_appearances` view stops counting segments (nothing
   read the count) and stops at the first one; `person_count` in
   `people_directory` looks only at the caller's people. No stored totals.
6. **Indexes.** `idx_segments_transcript_id` (a prefix of
   `idx_segments_transcript_order`) and `idx_transcripts_status` (nothing
   filters transcripts by status alone) are dropped. `idx_segments_speaker_id`
   stays: three functions look segments up by speaker alone. No index is added
   for the Library's sort, and it keeps its OFFSET pages: both are fast enough.
7. **Realtime publication.** `jobs` and `speakers` leave `supabase_realtime`
   (nothing subscribes). The rest of realtime is PR 4.

### Reuse first

| Need | Existing piece | Change |
| --- | --- | --- |
| Heavy data | Baseline seed and measuring script | Also organisations, and saving a 10-hour transcript |
| Owner keys | Composite `(id, user_id)` owner FKs across the schema | Same pattern |
| Snapshot read | `get_editor_segment_snapshot`, `fetchEditorSegmentSnapshot` | Returns speakers too |
| Who speaks where | `person_appearances` view | No count |

### Acceptance

- Words target met on the statement PostgREST really runs, before and after in
  the PR.
- Backfill: every kept column of every row unchanged by id, and every owner
  its transcript's, locally and in the rollout rehearsal.
- Smoke, catalogue and Jest suites pass; `deepgramPipelineBaseline` unchanged.
- Editor in the browser (2-hour and 10-hour local transcripts): opens, plays,
  highlights words, splits and rejoins, and refreshes after another tab adds
  a speaker. Library and Projects: create, rename, move and delete in one tab;
  another tab follows.
- Saves and deletes of 10-hour transcripts are no slower.

## PR 4: live updates by signal

Goal: other tabs follow a change through one private channel and one way of
updating, with much less code. It does not reduce reloading: a change still
reloads the whole list, whose read is cheap.

### Scope

1. **One signal per owner and statement.** Statement-level `AFTER` triggers on
   `transcripts` and `projects`, one per event because Postgres allows
   transition tables only on single-event triggers, share
   `broadcast_list_change()`. It sends `changed` with `{ table }`, never row
   data, to the owner's private topic (`projects-v1:<user id>`, as deletes
   already did). An update signals the owners before and after it.
   - `realtime.send` writes in the same transaction: nothing is sent before the
     change is visible, or for one rolled back. It turns its own failure into a
     warning, so it can't fail the write.
   - Pipeline writes the lists don't show are not filtered out: each one moves
     `updated_at`, which the lists show and sort by, and which tells
     `useProjectSpeakerSummaries` to read again.
   - The `realtime.messages` policy stays receive-only, for one's own topic.
     `authenticated` holds the INSERT grant there, so `test:db` checks that no
     other policy exists.
   - `supabase_realtime` publishes no table. Signals use Realtime's own
     publication.
2. **One channel per page** (`useListSignals`). Connected: both lists are read
   once more. An outage, which includes the wait for the first connection, polls
   every 5 s until connected; the status turns red at the first poll. Coming
   back to the tab reads both lists, as it does tags, in case a signal was lost
   while connected. The library rejoins after an error or timeout;
   a channel the server closed, or one that couldn't be set up or removed, is
   reopened after 1, 2, 5, then every 10 s.
3. **A list stays due until a read that started later succeeds**
   (`requestReload`). A signal's read waits for one's own unsaved change, and
   runs after 250 ms of quiet, 2 s at most; connecting reads at once. A failed
   read is tried again after 250, 500 and 1,000 ms, then every 5 s; new signals
   don't bring that try forward or put it off.
   - A read is given up and aborted after 30 s, and counts as failed: only one
     runs at a time, so one that never answers would block every other.
   - A read already under way when a signal or a connection comes is still
     shown, and the next one follows. Reads run one at a time, so it is newer
     than the list on screen, though it may miss that last change for a moment.
     Discarding it froze the list while changes came faster than reads finished.
   - A read overlapping one's own change is discarded, as before.
   - Known limit: reads wait for one's own unsaved change, so if its answer
     never comes, the list stops following until the page is reloaded. A time
     limit would have to outlast a delete, which may take 55 s.
4. **Unchanged, out of scope:** tags have no realtime (`TagsProvider`), so tag
   changes still don't cross tabs.

### Reuse first

| Need | Existing piece | Change |
| --- | --- | --- |
| Server signal | The deletes-only broadcast, its topic and policy | All events, both tables |
| Client channel | The delete channel's one-at-a-time open and removal | The only channel; recovers by itself |
| Reloading | The combined reload and superseded-read rule | Entered by signals and connects; retried |
| Recovery | 5 s polling, scope epoch, `createClient()` account check | Unchanged |

### Acceptance

- In the browser, two tabs: create, rename, move, each status and delete, for
  transcripts and projects, including a project with sub-projects. The other tab
  follows, reading only the list that changed.
- Realtime stopped with the database up: polling carries changes; back up, each
  list is read once, polling stops and signals resume. The same after the
  sign-in token has expired.
- A person receives only their own signals and a browser can't send any
  (`test:db`, and tried from a signed-in page).

## Hosted rollout (final integration)

There is no Vercel deployment: hosted is `./dev.sh` plus hosted Supabase. Each
step runs only on the owner's word.

1. **Rehearse on an isolated copy, from an unlinked workdir.** The copy is
   either a new Supabase project restored from a recent backup (owner decides
   the cost) or, if that isn't available, a disposable local stack loaded from
   a read-only dump of hosted. On it, run the whole rollout: history repair,
   `db push`, backfills, the PR 1 comparisons and a Library/editor smoke check.
   Record how long `segments` and `words` stay locked, their sizes and the
   database's before and after, and the WAL written: the backfill rewrites
   both tables. The CLI's "SET LOCAL can only be used in transaction blocks"
   warning there is expected.
   - Every rehearsal command runs from a temp copy of `infra/supabase` without
     `.temp` (as in `test-db-clean.sh`), so the CLI has no linked project
     there, and names the copy with an explicit `--db-url`. A command that
     omits the target then fails instead of reaching hosted
     (`migration repair` defaults to `--linked`).
   - A local copy's dump is the owner's real library: it lives in a temp
     folder outside the repo and is deleted, with the stack (`supabase stop
     --no-backup`), when the rehearsal ends.
   - A restored or cloned project carries Storage metadata, not the files, so
     the playback check uses a disposable fixture transcript with its own
     media, not a real one.
   Fallback only if neither copy can be made: one rolled-back transaction on
   hosted with the app stopped, accepting that it takes DDL locks and runs the
   backfill on the real library before rolling back. Hosted itself is
   otherwise only read.
2. Confirm today's backup: `supabase backups list`.
3. Stop the hosted app (`./dev.sh` and its Inngest) so no old code runs against
   the new schema. Close every app tab first, with no upload or recording in
   progress: an open tab keeps the old code, which talks to Supabase directly
   and can no longer link media once the schema changes; it would also still say
   "Live" while following nothing. Confirm no job is `queued` or `processing`
   and no callback is pending.
4. Before this step and the next, print the linked project ref
   (`infra/supabase/.temp/project-ref`) and confirm it is hosted's, not the
   copy's. Right before the repair, check hosted is still the old schema and
   history: its catalogue equals a clean build of the PR 1 baseline
   (`DB_CATALOGUE=… npm run test:db:clean` at PR 1's merge), apart from the
   local image's own `pg_graphql` and `pg_net`, and `migration list --linked`
   shows the 47 old versions. Mark history: `supabase migration
   repair --status reverted` for the 46 old versions the baseline replaced,
   then `--status applied` for `20261108000000`, the version the baseline kept,
   so its history row takes the baseline's name and SQL. Check that row's name
   is `baseline` and its statements are the baseline file's.
5. `supabase db push --dry-run`: only the migrations from PRs 2–4 are pending.
   Then `supabase db push`.
6. Start the new code. Check: hosted's catalogue equals a clean build of the
   final integration branch (`DB_CATALOGUE=… npm run test:db:clean`), apart
   from the local image's `pg_graphql` and `pg_net`; the Library
   and two real transcripts; with two tabs open, a transcript moved into a
   project and back, the other tab following; then `VACUUM ANALYZE public.segments` and
   `VACUUM ANALYZE public.words`, each as its own statement.

**Recovery.** Each migration file applies atomically. If the repair succeeds
and a later migration fails, hosted is on the baseline plus the migrations
before the failure, with no partial file: fix forward with a corrected
migration, rehearsed on the copy first. The history repair alone changes no
schema and can be reversed with `migration repair`. Going back to the old code
would need a migration restoring the delete triggers and the publication. The
daily backup is the last resort.

## Final integration into `main`

- `git diff --stat main...data-layer`: app and SQL changes outweigh docs; no
  evidence files; no personal details.
- `CHANGELOG.md` entry; `CLAUDE.md` updated in place (one baseline migration,
  `test:db`, typed clients, the owner on segments and words, key terms on transcripts,
  the link RPC and upload policy, live updates by signal, history-repair
  steps for other machines).
  This plan deleted.

## Not in this plan

- **Pipeline: `jobs.type` and request-id uniqueness.** Dropping `jobs.type`
  touches plpgsql readers that fail only at runtime
  (`refuse_completed_transcript_restart`, `derive_transcript_status`) and the
  reaper; a unique request id must be scoped by engine, as webhook receipts
  already are (`provider, request_id`). Both belong to a focused pipeline change.
- **Receipts and failed events.** They stay `ON DELETE SET NULL`: a cascade
  would race the callback hand-off (`confirmReceiptCompleted` returns false
  when the row is gone).
- **Batch deletes.** Deleting a project with many very long transcripts can
  reach the 8 s limit. A resumable design is separate work for the owner:
  `delete_transcript` refuses inside a branch marked for deletion and
  `finish_project_delete` checks the remaining inventory, so batching changes
  both.
- **Automated orphan sweep.** PR 2's upload policy removes the main source of
  orphans; `cleanup-orphaned-media.mjs` stays the manual backstop.
- **Pipeline domain:** `core/` calling Supabase directly, the two writers of
  `transcripts.status`, the size of the `save_transcript_segments` body.

## Risks

- **Baseline drift from hosted.** The baseline's read-only hosted checks find
  it early; PR 1 stops if hosted differs; the rollout repairs history only
  after the copy rehearsal.
- **Capture regressions from the link RPC and upload policy.** Every upload,
  recording and recovery path, including retries after a lost answer, is in
  PR 2's acceptance and checked on the local stack.
- **Backfills on real data.** PR 3 fills the owner of every segment and word;
  rehearsed on the copy, which gives the time and the size headroom.
- **Typed clients surface many errors.** PR 1 keeps behaviour unchanged; any
  real bug it finds is reported, not fixed silently.
