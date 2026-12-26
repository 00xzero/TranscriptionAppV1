-- Catalogue checks: what the schema must keep true, whichever migration last
-- touched it. Read-only; reports every broken rule at once, then fails.
-- Run by scripts/test-db.sh. When a change adds a browser RPC, a trigger
-- function or a realtime policy on purpose, update the expected list here in
-- the same change.
BEGIN;

CREATE TEMP TABLE broken (rule text, item text) ON COMMIT DROP;

-- 1. Every SECURITY DEFINER function in public pins search_path.
INSERT INTO broken
SELECT 'definer function without search_path', p.oid::regprocedure::text
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.prosecdef
  AND NOT EXISTS (
    SELECT 1 FROM unnest(coalesce(p.proconfig, '{}')) AS c WHERE c LIKE 'search_path=%'
  );

-- 2. Callable functions (not triggers): anon may call none.
INSERT INTO broken
SELECT 'callable by anon', p.oid::regprocedure::text
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.prorettype <> 'trigger'::regtype
  AND has_function_privilege('anon', p.oid, 'EXECUTE');

-- 3. Callable functions: authenticated may call exactly the browser RPCs.
--    Helpers that take a caller-supplied user (p_user, p_user_id) must never
--    appear here.
CREATE TEMP TABLE browser_rpcs (signature text PRIMARY KEY) ON COMMIT DROP;
INSERT INTO browser_rpcs VALUES
  ('add_transcript_tag(uuid,uuid)'),
  ('begin_project_delete(uuid)'),
  ('correct_segments_to_person(uuid,jsonb,uuid,text,uuid)'),
  ('create_local_speaker(uuid,text,jsonb,uuid)'),
  ('create_person(text,uuid)'),
  ('create_transcript_tag(uuid,uuid,text,text)'),
  ('current_user_id()'),
  ('delete_organisation(uuid)'),
  ('delete_person(uuid)'),
  ('delete_project_transcripts(uuid,uuid[])'),
  ('delete_tag(uuid)'),
  ('delete_transcript(uuid)'),
  ('editor_people_context(uuid)'),
  ('finish_project_delete(uuid,uuid[])'),
  ('get_editor_segment_snapshot(uuid)'),
  ('key_terms_valid(text[])'),  -- not an RPC: the transcripts CHECK calls it as the writing role
  ('link_transcript_source(uuid,text,text,text)'),
  ('list_person_appearances(uuid)'),
  ('merge_people(uuid,uuid[],jsonb)'),
  ('merge_people_preview(uuid,uuid[])'),
  ('merge_tags(uuid,uuid)'),
  ('move_transcripts(uuid[],uuid)'),
  ('people_directory()'),
  ('project_branch_transcript_count(uuid)'),
  ('project_people(uuid)'),
  ('project_speaker_summaries(uuid[],boolean,integer)'),
  ('reassign_segments(uuid,jsonb)'),
  ('rejoin_segments(uuid,integer,uuid,integer,uuid,text,text,text,uuid,uuid)'),
  ('remove_person_from_transcript(uuid,uuid)'),
  ('remove_transcript_tag(uuid,uuid)'),
  ('rename_organisation(uuid,text,text)'),
  ('rename_person_guarded(uuid,text,text)'),
  ('rename_tag(uuid,text,text)'),
  ('restore_created_person(uuid,uuid,text,text,uuid,jsonb)'),
  ('return_transcripts_to_project(uuid[],uuid,uuid)'),
  ('search_meeting_days(jsonb,text)'),
  ('search_transcripts(jsonb,jsonb,text,boolean,integer,uuid,integer)'),
  ('set_person_color(uuid,text,text)'),
  ('set_person_hidden(uuid,boolean)'),
  ('set_person_organisation(uuid,uuid,uuid,text)'),
  ('set_segment_texts_guarded(jsonb)'),
  ('set_speaker_custom_label(uuid,text,text)'),
  ('set_tag_color(uuid,text,text)'),
  ('set_transcript_meeting_date(uuid,date,date)'),
  ('transcript_opening(uuid)'),
  ('split_segment(uuid,integer,uuid,text,text,uuid,text,uuid)'),
  ('tags_snapshot()'),
  ('transcript_delete_inventory(uuid[])'),
  ('undo_created_person_action(uuid,uuid,text,text,uuid,jsonb)'),
  ('undo_created_tag(uuid,uuid)'),
  ('update_transcript_title_guarded(uuid,text,text)');

WITH callable AS (
  SELECT p.oid::regprocedure::text AS signature
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.prorettype <> 'trigger'::regtype
    AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
)
INSERT INTO broken
SELECT 'callable by authenticated but not a listed browser RPC', signature
FROM callable WHERE signature NOT IN (SELECT signature FROM browser_rpcs)
UNION ALL
SELECT 'listed browser RPC that authenticated cannot call', signature
FROM browser_rpcs WHERE signature NOT IN (SELECT signature FROM callable);

-- 4. Trigger functions can't be called directly, so their grants don't expose
--    anything; some still carry the old PUBLIC grant. Listed exactly so a new
--    or changed one is seen; compared as sets, since the order of grants
--    changes nothing.
CREATE TEMP TABLE trigger_acls (signature text PRIMARY KEY, acl text) ON COMMIT DROP;
INSERT INTO trigger_acls VALUES
  ('broadcast_list_change()', '{postgres=X/postgres}'),
  ('derive_transcript_status()', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
  ('log_job_insert()', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
  ('projects_before_delete()', '{postgres=X/postgres}'),
  ('projects_before_insert()', '{postgres=X/postgres}'),
  ('projects_before_update()', '{postgres=X/postgres}'),
  ('protect_transcript_server_columns()', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
  ('queue_engine_copies_of_transcript()', '{postgres=X/postgres}'),
  ('refuse_completed_transcript_restart()', '{postgres=X/postgres}'),
  ('transcripts_project_guard()', '{postgres=X/postgres}'),
  ('update_updated_at_column()', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}');

WITH actual AS (
  SELECT p.oid::regprocedure::text AS signature, p.proacl AS acl
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.prorettype = 'trigger'::regtype
)
INSERT INTO broken
SELECT 'trigger function grants differ from the expected list',
       coalesce(a.signature, e.signature) || ': '
       || CASE WHEN a.signature IS NULL THEN '(missing)' ELSE coalesce(a.acl::text, '(default)') END
       || ' (expected ' || coalesce(e.acl, '(not listed)') || ')'
FROM actual a
FULL JOIN trigger_acls e ON e.signature = a.signature
WHERE a.signature IS NULL OR e.signature IS NULL  -- missing, or not listed
   OR (SELECT array_agg(x::text ORDER BY x::text) FROM unnest(a.acl) x)
      IS DISTINCT FROM (SELECT array_agg(x::text ORDER BY x::text) FROM unnest(e.acl::aclitem[]) x);

-- 5. Policies call current_user_id() only as (SELECT current_user_id()), which
--    Postgres evaluates once per statement instead of once per row.
INSERT INTO broken
SELECT 'policy calls current_user_id() outside (SELECT ...)',
       schemaname || '.' || tablename || ': ' || policyname
FROM pg_policies
WHERE schemaname IN ('public', 'storage', 'realtime')
  AND regexp_replace(
        coalesce(qual, '') || ' ' || coalesce(with_check, ''),
        '\(\s*SELECT\s+(public\.)?current_user_id\(\)(\s+AS\s+\w+)?\s*\)', '', 'g'
      ) LIKE '%current_user_id()%';

-- 6. Nothing reads auth.uid(): under WorkOS it is NULL for everyone, so a
--    leftover would quietly deny.
INSERT INTO broken
SELECT 'policy uses auth.uid()', schemaname || '.' || tablename || ': ' || policyname
FROM pg_policies
WHERE schemaname IN ('public', 'storage', 'realtime')
  AND coalesce(qual, '') || coalesce(with_check, '') ILIKE '%auth.uid()%'
UNION ALL
SELECT 'function uses auth.uid()', p.oid::regprocedure::text
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.prosrc ILIKE '%auth.uid()%';

-- 7. New functions are not executable by PUBLIC by default: the global
--    default privilege for postgres's functions has no PUBLIC entry. Without
--    it every new function would be callable by anyone until revoked.
INSERT INTO broken
SELECT 'global default privilege lets PUBLIC execute new functions', 'pg_default_acl'
WHERE NOT EXISTS (
  SELECT 1
  FROM pg_default_acl d
  WHERE d.defaclrole = 'postgres'::regrole
    AND d.defaclnamespace = 0
    AND d.defaclobjtype = 'f'
    AND NOT EXISTS (SELECT 1 FROM unnest(d.defaclacl) AS a WHERE a::text LIKE '=%')
);

-- 8. No table's row changes are published: tabs follow private signals instead
--    (broadcast_list_change).
INSERT INTO broken
SELECT 'published to realtime', schemaname || '.' || tablename
FROM pg_publication_tables WHERE pubname = 'supabase_realtime';

-- 9. Signals are receive-only. authenticated holds the INSERT grant on
--    realtime.messages, so any policy added there could let a browser send.
INSERT INTO broken
SELECT 'unexpected policy on realtime.messages', policyname || ' (' || cmd || ')'
FROM pg_policies
WHERE schemaname = 'realtime' AND tablename = 'messages'
  AND (policyname, cmd) <> ('Users can receive own list change signals', 'SELECT')
UNION ALL
SELECT 'missing policy on realtime.messages', 'Users can receive own list change signals'
WHERE NOT EXISTS (
  SELECT 1 FROM pg_policies
  WHERE schemaname = 'realtime' AND tablename = 'messages' AND cmd = 'SELECT'
    AND policyname = 'Users can receive own list change signals'
    AND roles = '{authenticated}'
)
UNION ALL
SELECT 'row security is off', 'realtime.messages'
WHERE NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'realtime.messages'::regclass);

-- 10. Every table has row security on, and anon reaches no table, view or
--     single column. A table that forgot either would be readable by others
--     as soon as a migration grants on it.
INSERT INTO broken
SELECT 'row security is off', c.oid::regclass::text
FROM pg_class c
WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity
UNION ALL
SELECT 'anon has a privilege', c.oid::regclass::text
FROM pg_class c
WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
  AND (EXISTS (SELECT 1 FROM aclexplode(c.relacl) AS g
      WHERE g.grantee = 0 OR pg_has_role('anon', g.grantee, 'USAGE'))  -- 0 is PUBLIC
    OR has_any_column_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, REFERENCES'));

DO $$
DECLARE
  v_report text;
BEGIN
  SELECT string_agg(rule || ': ' || item, E'\n' ORDER BY rule, item) INTO v_report FROM broken;
  IF v_report IS NOT NULL THEN
    RAISE EXCEPTION E'Catalogue checks failed:\n%', v_report;
  END IF;
END;
$$;

ROLLBACK;
