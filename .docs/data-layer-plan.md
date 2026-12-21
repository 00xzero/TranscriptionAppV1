# Data layer: schema, access and guarantees

Status: agreed with the Claude reviewer after four rounds and with Codex
after its final amendments, 2026-12-20. PR 4 (realtime), added afterwards at
the owner's request, was agreed with the Claude reviewer after one round.
Not started. Nothing is implemented, branched or pushed. Source: the data-layer review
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
| PR 4: realtime by changed ids | `data-layer-pr4` | `data-layer` | after PR 3 merges |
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

1. **Words: the benchmark picks the fix.** On the heavy seed, for the same
   transcript as the library grows (3, 100, 300 transcripts), compare:
   - today's policy;
   - a targeted lookup (`EXISTS` on `s.id = words.segment_id` and the owner);
   - an owner column: `user_id` on segments and words with composite FKs that
     **replace** the single ones (`segments (transcript_id, user_id) →
     transcripts (id, user_id)`, `words (segment_id, user_id) → segments (id,
     user_id)` with a new `UNIQUE (id, user_id)` on segments; two FKs between
     the same tables would make PostgREST's embed ambiguous), equality
     policies, backfill, `NOT NULL`, and every writer setting it
     (`save_transcript_segments`, `split_segment`, `seed.sql`, six smoke
     scripts).
   Target: median ≤ 20 ms at 300 transcripts and within 5 ms of the light
   account, with buffer counts reported. Ship the smallest option that meets
   it. 2026-11-03 prototypes for reference: `EXISTS` 19 ms flat but ~19× the
   page reads; owner column 14 ms flat.
2. **Drop unused word columns** (own commit): `confidence`, `speaker`,
   `speaker_confidence`, `paragraph_index`, `sentence_end`, `created_at`,
   `updated_at`, and the `update_words_updated_at` trigger. The editor reads
   only `id, start_ms, end_ms, text, punctuated_text, order_index`; the raw
   result stays in `transcription-results`. `WordSchema` follows.
   `save_transcript_segments` stops inserting them but still accepts them
   (`jsonb_to_recordset` ignores extra keys), so the payload builder and the
   `deepgramPipelineBaseline` snapshot stay unchanged. The pipeline keeps
   sending the fields; changing what it sends is out of scope.
3. **Speakers with the segment snapshot** (own commit).
   `get_editor_segment_snapshot` changes from a bare array of segments to
   `{ segments, speakers }`, read in one statement. `fetchEditorSegmentSnapshot`
   and its schema follow, and the editor's refresh uses those speakers instead
   of a separate request. Fixes the rare "Unknown speaker" when another tab
   changes speakers between two reads.
4. **Indexes.** Drop `idx_segments_transcript_id` (a prefix of
   `idx_segments_transcript_order`). Keep `idx_segments_speaker_id`: three
   live functions look segments up by `speaker_id` alone. Drop
   `idx_transcripts_status` if hosted `pg_stat_user_indexes` shows no scans.
   Add `(user_id, created_at DESC, id)` on `transcripts` for the Library's sort
   (hygiene, not a measured win); keyset pagination is *gated* on the Library
   load exceeding 50 ms in OFFSET pages.
5. **People.** Add `AND p.user_id = v_user` to `person_count` in
   `people_directory` (results unchanged; stops scanning every account's
   people). Appearance totals are *gated*: only if `editor_people_context` or
   `people_directory` exceeds 50 ms, keep a per-(person, transcript) appearance
   row maintained by the speaker-write functions that already hold the account
   lock.
6. **Realtime publication.** Remove `jobs` and `speakers` from
   `supabase_realtime` (nothing subscribes) and narrow `TableName`
   (`lib/supabase/realtime/types.ts:7`); update `db-checks.sql`. The rest of
   realtime is PR 4.
7. **Measure, don't change:** `save_transcript_segments` on a 10-hour
   transcript (duration, body size; it holds the account's advisory lock for
   its whole transaction, `segment_save_guard.sql:48`), and the two delete
   RPCs as `authenticated` under the 8 s timeout. If deletes come near the
   limit, the PR reports it and a resumable batch-delete design goes to the
   owner as separate work: `delete_transcript` refuses inside a branch marked
   for deletion and `finish_project_delete` checks the remaining inventory, so
   batching changes both contracts.

### Reuse first

| Need | Existing piece | Change |
| --- | --- | --- |
| Heavy data | Baseline seed and measuring script | Reused for every gate |
| Owner keys (if chosen) | Composite `(id, user_id)` owner FKs across the schema | Same pattern |
| Snapshot read | `get_editor_segment_snapshot`, `fetchEditorSegmentSnapshot` | Returns speakers too |
| Totals | `person_appearances` view | Kept unless item 5's gate trips |

### Acceptance

- Words target met by the chosen option, with the comparison table and
  `EXPLAIN (ANALYZE, BUFFERS)` in the PR.
- If the owner column is chosen: backfill row counts and owners match, locally
  and in the rehearsal.
- Smoke, catalogue and Jest suites pass; `deepgramPipelineBaseline` unchanged.
- Editor in the browser (2-hour and 10-hour local transcripts): opens, plays,
  highlights words, splits and rejoins, and refreshes after another tab renames
  a speaker. Library and Projects: create, rename, move and delete in one tab;
  another tab follows.
- Every gate's measurement and outcome is in the PR.

## PR 4: realtime by changed ids

Goal: a change in one tab makes other tabs fetch only the rows that changed,
not the whole Library or Projects list, and most of the list-sync code goes.

Today each insert or update arriving over `postgres_changes` is applied in
place **and** schedules a coalesced refetch of the whole list
(`reconciliation.ts:354-371`); each connect refetches each list twice (its own
channel plus the delete-invalidation channel); polling refetches every 5 s
while a channel is down. Deletes already arrive as a private broadcast
(`broadcast_projects_v1_deletes`, `projects.sql:418-448`).

### Scope

Three commits: (a) SQL triggers, policy and `test:db`; (b) client channel,
fetch by id and the ordering rule; (c) removal of the old path and its tests.

1. **One private topic per person.** Statement-level `AFTER` triggers on
   `transcripts` and `projects`, generalising `broadcast_projects_v1_deletes`,
   send one message per affected person and statement to their private topic:
   `{ table, op, ids }`. One trigger per event per table (insert, update,
   delete), sharing one function: PostgreSQL allows transition tables only on
   a trigger for a single event.
   - `realtime.send` writes inside the transaction and Realtime broadcasts only
     after commit, so a note never arrives before its row is visible, and a
     rolled-back statement sends nothing.
   - **Only changes the lists show.** For `transcripts` updates, the trigger
     compares the old and new transition tables and names only rows where
     `project_id`, `title`, `status` or `duration_seconds` changed. Pipeline
     writes the Library never shows (the prepared-file swap, waveform status,
     engine model) send nothing; `UPDATE OF` can't do this, since it checks
     only the `SET` list. The row's `updated_at` shown in the Library may
     then lag after such a write until the next full refetch. `projects`
     needs no filter (its list reads every column).
   - **Dependency to keep.** `useProjectSpeakerSummaries` refetches speaker
     summaries when the newest `transcripts.updated_at` moves
     (`useProjectSpeakerSummaries.ts:31-48`). That still works because the
     pipeline saves segments and speakers before it flips `status`, and the
     status change is sent. Don't drop `status` from this filter, or
     `updated_at` from the summary columns, without replacing that cue.
   - **Large statements.** Over 200 rows (a branch delete, a batch move,
     `finish_project_delete`), the trigger sends `ids: null`, meaning "refetch
     this list". Messages stay small (~40 bytes per id), so none is split.
   - **Topic and policy.** If the topic is renamed (`projects-v1:` to e.g.
     `lists-v2:`), the `realtime.messages` SELECT policy (already
     `current_user_id()`, `workos_auth.sql:1856-1860`) and the client change
     together. `test:db` checks the policy admits only the owner's topic and
     that `realtime.messages` has no INSERT policy for `authenticated`, so a
     browser can't send to any topic.
2. **Clients fetch by id.** The Library and Projects lists subscribe to that one
   topic. For `INSERT`/`UPDATE` they fetch only the named ids, in chunks of
   ~100, through the same queries and RLS they use today; `DELETE` removes the
   ids; `ids: null` refetches the list. Fetches go through `createClient()`,
   which already refuses after an account change, and the topic is bound to
   the page's account for its lifetime.
3. **Ordering rule.** Notes arrive in commit order, but their fetches can
   answer late. Each id keeps a counter, bumped by every note and every local
   optimistic change naming it. A fetch result for an id is applied only if
   its counter hasn't moved since the fetch started; an id that was asked for
   but is missing from the answer is removed (deleted, or no longer visible).
   Notes that arrive during a (re)connect full refetch are queued and replayed
   after it. This extends today's superseded-fetch rule
   (`reconciliation.ts:354-371`) and `renameVersionsRef` (`hooks.ts:460`) to
   single ids.
4. **Full refetch only where it's needed:** on first load, on (re)connect, for
   `ids: null`, and by polling while the channel is down. Polling stays: these
   lists have no focus refresh to fall back on. Every full refetch, whatever
   started it, follows the same stale-answer rule as item 3: a list answer
   that started before a newer note or local change is not applied over it.
   A fetch by id that fails while the channel stays connected is retried, and
   falls back to a full refetch of that list if the retry fails too.
5. **What stays and what goes.** Stays: the optimistic overlay
   (`mutateOptimistically`), the scope epoch that stops the page after an
   account change, and the superseded-fetch rule, extended to ids (item 3).
   Goes: the `postgres_changes` subscriptions and their payload handling, the
   coalesced full-list refetch after every event, the separate delete channel
   and the double refetch on connect, and `transcripts` and `projects` in
   `supabase_realtime` (nothing else reads the publication, so it may end up
   empty). The tests for what goes are removed with it
   (`supabaseRealtime.test.tsx`, parts of `supabaseHooks.test.tsx`); new tests
   cover fetch by id and the ordering rule.
6. **Unchanged, out of scope:** tags have no realtime today (`TagsProvider`),
   so tag changes still don't cross tabs.

### Reuse first

| Need | Existing piece | Change |
| --- | --- | --- |
| Server messages | `broadcast_projects_v1_deletes` and its private-topic policy | Widened to insert/update, filtered, payload carries ids |
| Client channel | The private delete-invalidation channel in `hooks.ts` | Becomes the only channel |
| Fetching rows | The Library and Projects list queries | Same queries, filtered to ids, chunked |
| Ordering | Superseded-fetch rule, `renameVersionsRef` | Per-id counter |
| Recovery | Polling fallback, scope epoch, `createClient()` account check | Unchanged |

### Acceptance

- In the browser, with two tabs: create, rename, move, process (status
  changes from the pipeline) and delete transcripts and projects; the other
  tab follows, fetching only the changed rows (request count shown in the PR).
  A pipeline write the Library doesn't show sends nothing.
- A branch delete or batch move over 200 rows makes the other tab refetch the
  list once.
- Ordering tests: an update fetch answering after a delete, a rename or a move
  doesn't bring back or overwrite the row; the same for a full refetch started
  by a large batch, a reconnect or polling.
- A fetch by id that fails while the channel stays connected recovers (retry,
  then full refetch) and the list ends correct.
- Disconnect and reconnect a tab: it catches up with one full refetch per list.
- Another account's changes never reach the tab (policy test in `test:db`).
- Net lines removed in `lib/supabase/realtime/` and `hooks.ts` reported in the
  PR.

## Hosted rollout (final integration)

There is no Vercel deployment: hosted is `./dev.sh` plus hosted Supabase. Each
step runs only on the owner's word.

1. **Rehearse on an isolated copy, from an unlinked workdir.** The copy is
   either a new Supabase project restored from a recent backup (owner decides
   the cost) or, if that isn't available, a disposable local stack loaded from
   a read-only dump of hosted. On it, run the whole rollout: history repair,
   `db push`, backfills, the PR 1 comparisons and a Library/editor smoke check.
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
   and can no longer link media once the schema changes. Confirm no job is
   `queued` or `processing` and no callback is pending.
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
   and two real transcripts; `VACUUM ANALYZE public.words` as its own
   statement if words were backfilled.

**Recovery.** Each migration file applies atomically. If the repair succeeds
and a later migration fails, hosted is on the baseline plus the migrations
before the failure, with no partial file: fix forward with a corrected
migration, rehearsed on the copy first. The history repair alone changes no
schema and can be reversed with `migration repair`. The daily backup is the
last resort.

## Final integration into `main`

- `git diff --stat main...data-layer`: app and SQL changes outweigh docs; no
  evidence files; no personal details.
- `CHANGELOG.md` entry; `CLAUDE.md` updated in place (one baseline migration,
  `test:db`, typed clients, the chosen words fix, key terms on transcripts,
  the link RPC and upload policy, realtime by changed ids, history-repair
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
- **Batch deletes.** Designed separately if PR 3's timing calls for it.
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
- **Backfills on real data.** Only if PR 3 chooses the owner column; rehearsed
  on the copy, which gives the time and the size headroom.
- **Typed clients surface many errors.** PR 1 keeps behaviour unchanged; any
  real bug it finds is reported, not fixed silently.
