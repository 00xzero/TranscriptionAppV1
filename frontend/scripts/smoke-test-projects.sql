-- Run against the local Supabase database:
-- psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f frontend/scripts/smoke-test-projects.sql

BEGIN;

CREATE OR REPLACE FUNCTION pg_temp.assert_true(value boolean, message text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF value IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'assertion failed: %', message;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION pg_temp.assert_sqlstate(statement text, expected text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE statement;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE = expected THEN
      RETURN;
    END IF;
    RAISE EXCEPTION 'expected SQLSTATE %, got %: %', expected, SQLSTATE, SQLERRM;
  END;
  RAISE EXCEPTION 'expected SQLSTATE %, statement succeeded: %', expected, statement;
END;
$$;

GRANT EXECUTE ON FUNCTION pg_temp.assert_true(boolean, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION pg_temp.assert_sqlstate(text, text) TO authenticated, service_role;

INSERT INTO public.app_users (id, workos_user_id) VALUES
  ('10000000-0000-0000-0000-000000000001', 'user_10000000000000000000000000000001'),
  ('10000000-0000-0000-0000-000000000002', 'user_10000000000000000000000000000002');

SET LOCAL request.jwt.claims = '{"sub":"user_10000000000000000000000000000001","role":"authenticated"}';
SET LOCAL ROLE authenticated;

INSERT INTO public.projects (id, user_id, parent_id, name) VALUES
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', null, 'Work'),
  ('20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'Client'),
  ('20000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', 'Calls'),
  ('20000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000001', null, 'Personal'),
  ('20000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000004', 'Client');

SELECT pg_temp.assert_sqlstate(
  $sql$INSERT INTO public.projects (user_id, parent_id, name)
       VALUES ('10000000-0000-0000-0000-000000000001', null, 'work')$sql$,
  '23505'
);
SELECT pg_temp.assert_sqlstate(
  $sql$UPDATE public.projects SET parent_id = '20000000-0000-0000-0000-000000000004'
       WHERE id = '20000000-0000-0000-0000-000000000002'$sql$,
  '23514'
);
SELECT pg_temp.assert_sqlstate(
  $sql$INSERT INTO public.projects (id, user_id, parent_id, name)
       VALUES ('20000000-0000-0000-0000-000000000006', '10000000-0000-0000-0000-000000000001',
               '20000000-0000-0000-0000-000000000006', 'Self')$sql$,
  '23514'
);
SELECT pg_temp.assert_sqlstate(
  $sql$INSERT INTO public.projects (id, user_id, parent_id, name) VALUES
       ('20000000-0000-0000-0000-000000000006', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000007', 'Cycle A'),
       ('20000000-0000-0000-0000-000000000007', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000006', 'Cycle B')$sql$,
  'PJ001'
);
SELECT pg_temp.assert_sqlstate(
  $sql$INSERT INTO public.projects (user_id, parent_id, name)
       VALUES ('10000000-0000-0000-0000-000000000001', '29999999-0000-0000-0000-000000000099', 'Missing')$sql$,
  'PJ001'
);

RESET ROLE;
INSERT INTO public.projects (id, user_id, name)
VALUES ('20000000-0000-0000-0000-000000000020', '10000000-0000-0000-0000-000000000002', 'Other user');
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_sqlstate(
  $sql$INSERT INTO public.projects (user_id, parent_id, name)
       VALUES ('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000020', 'Cross user')$sql$,
  'PJ001'
);

-- Pipeline-owned columns are seeded as the owner. Transcript 2 has an upload in
-- its folder that was never linked: the inventory still has to find it.
RESET ROLE;
INSERT INTO public.transcripts (
  id, user_id, project_id, title, status, source_object_key, waveform_object_key
) VALUES
  ('30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'Root transcript', 'created', '10000000-0000-0000-0000-000000000001/30000000-0000-0000-0000-000000000001/root.mp3', null),
  ('30000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', 'Nested transcript', 'created', null, null),
  ('30000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000003', 'Deep transcript', 'created', '10000000-0000-0000-0000-000000000001/30000000-0000-0000-0000-000000000003/deep.mp3', null);
INSERT INTO storage.objects (bucket_id, name) VALUES
  ('media', '10000000-0000-0000-0000-000000000001/30000000-0000-0000-0000-000000000001/root.mp3'),
  ('media', '10000000-0000-0000-0000-000000000001/30000000-0000-0000-0000-000000000002/nested.mp3'),
  ('media', '10000000-0000-0000-0000-000000000001/30000000-0000-0000-0000-000000000003/deep.mp3');
SET LOCAL ROLE authenticated;

SELECT pg_temp.assert_sqlstate(
  $sql$INSERT INTO public.transcripts (user_id, project_id, title)
       VALUES ('10000000-0000-0000-0000-000000000001', '29999999-0000-0000-0000-000000000099', 'Missing project')$sql$,
  'PJ001'
);
SELECT pg_temp.assert_sqlstate(
  $sql$INSERT INTO public.transcripts (user_id, project_id, title)
       VALUES ('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000020', 'Cross-user project')$sql$,
  'PJ001'
);

SELECT pg_temp.assert_sqlstate(
  $sql$DELETE FROM public.projects WHERE id = '20000000-0000-0000-0000-000000000001'$sql$,
  '23503'
);

INSERT INTO public.projects (id, user_id, name)
VALUES ('20000000-0000-0000-0000-000000000008', '10000000-0000-0000-0000-000000000001', 'Disposable');
-- A fixed id is a fixture concern; browsers cannot choose one.
RESET ROLE;
INSERT INTO public.transcripts (id, user_id, project_id, title)
VALUES ('30000000-0000-0000-0000-000000000008', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000008', 'Preserved');
SET LOCAL ROLE authenticated;
DELETE FROM public.projects WHERE id = '20000000-0000-0000-0000-000000000008';
SELECT pg_temp.assert_true(
  (SELECT project_id IS NULL AND user_id = '10000000-0000-0000-0000-000000000001'
   FROM public.transcripts WHERE id = '30000000-0000-0000-0000-000000000008'),
  'leaf deletion must null only project_id'
);

SELECT pg_temp.assert_true(
  public.project_branch_transcript_count('20000000-0000-0000-0000-000000000001') = 3,
  'branch count must include descendants'
);

DO $$
DECLARE inventory record;
BEGIN
  SELECT * INTO inventory
  FROM public.begin_project_delete('20000000-0000-0000-0000-000000000001');
  PERFORM pg_temp.assert_true(cardinality(inventory.project_ids) = 3, 'begin project inventory');
  PERFORM pg_temp.assert_true(cardinality(inventory.transcript_ids) = 3, 'begin transcript inventory');
  PERFORM pg_temp.assert_true(cardinality(inventory.media_keys) = 3, 'begin media inventory');
  PERFORM pg_temp.assert_true(cardinality(inventory.waveform_keys) = 0, 'begin waveform inventory');

  PERFORM pg_temp.assert_true(
    (SELECT project_ids = inventory.project_ids
     FROM public.begin_project_delete('20000000-0000-0000-0000-000000000001')),
    'begin retry must be stable'
  );
END;
$$;

SELECT pg_temp.assert_sqlstate(
  $sql$UPDATE public.transcripts SET project_id = '20000000-0000-0000-0000-000000000001'
       WHERE id = '30000000-0000-0000-0000-000000000008'$sql$,
  'PJ002'
);
SELECT pg_temp.assert_sqlstate(
  $sql$UPDATE public.transcripts SET project_id = null
       WHERE id = '30000000-0000-0000-0000-000000000001'$sql$,
  'PJ002'
);
SELECT pg_temp.assert_sqlstate(
  $sql$INSERT INTO public.transcripts (user_id, project_id, title)
       VALUES ('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'Late')$sql$,
  'PJ002'
);
SELECT pg_temp.assert_sqlstate(
  $sql$INSERT INTO public.projects (user_id, parent_id, name)
       VALUES ('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', 'Late child')$sql$,
  'PJ002'
);
SELECT pg_temp.assert_sqlstate(
  $sql$UPDATE public.projects SET name = 'Renamed'
       WHERE id = '20000000-0000-0000-0000-000000000002'$sql$,
  'PJ002'
);
SELECT pg_temp.assert_sqlstate(
  $sql$SELECT public.link_transcript_source('30000000-0000-0000-0000-000000000002',
       '10000000-0000-0000-0000-000000000001/30000000-0000-0000-0000-000000000002/nested.mp3')$sql$,
  'PJ002'
);
SELECT pg_temp.assert_sqlstate(
  $sql$UPDATE public.projects SET deleting_at = null
       WHERE id = '20000000-0000-0000-0000-000000000003'$sql$,
  '42501'
);
SELECT pg_temp.assert_sqlstate(
  $sql$UPDATE public.projects SET deleting_at = now()
       WHERE id = '20000000-0000-0000-0000-000000000004'$sql$,
  '42501'
);
SELECT pg_temp.assert_sqlstate(
  $sql$SELECT public.delete_transcript('30000000-0000-0000-0000-000000000003')$sql$,
  'PJ002'
);
SELECT pg_temp.assert_sqlstate(
  $sql$DELETE FROM public.projects
       WHERE id = '20000000-0000-0000-0000-000000000003'$sql$,
  'PJ002'
);

RESET ROLE;
SET LOCAL ROLE service_role;
SELECT pg_temp.assert_sqlstate(
  $sql$UPDATE public.transcripts
       SET waveform_object_key = '10000000-0000-0000-0000-000000000001/30000000-0000-0000-0000-000000000002/waveform.json'
       WHERE id = '30000000-0000-0000-0000-000000000002'$sql$,
  'PJ002'
);
SELECT pg_temp.assert_sqlstate(
  $sql$DELETE FROM public.transcripts
       WHERE id = '30000000-0000-0000-0000-000000000002'$sql$,
  'PJ002'
);
SELECT pg_temp.assert_sqlstate(
  $sql$DELETE FROM public.projects
       WHERE id = '20000000-0000-0000-0000-000000000003'$sql$,
  'PJ002'
);

RESET ROLE;
UPDATE public.projects SET deleting_at = null
WHERE id = '20000000-0000-0000-0000-000000000003';
UPDATE public.projects SET deleting_at = now()
WHERE id = '20000000-0000-0000-0000-000000000003';

SET LOCAL request.jwt.claims = '{"sub":"user_10000000000000000000000000000002","role":"authenticated"}';
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_true(
  NOT EXISTS (SELECT 1 FROM public.projects WHERE id = '20000000-0000-0000-0000-000000000001'),
  'user B must not see user A projects'
);
WITH changed AS (
  UPDATE public.projects SET name = 'Not allowed'
  WHERE id = '20000000-0000-0000-0000-000000000004'
  RETURNING 1
)
SELECT pg_temp.assert_true((SELECT count(*) FROM changed) = 0, 'user B must not rename user A projects');
WITH removed AS (
  DELETE FROM public.projects
  WHERE id = '20000000-0000-0000-0000-000000000005'
  RETURNING 1
)
SELECT pg_temp.assert_true((SELECT count(*) FROM removed) = 0, 'user B must not delete user A projects');
SELECT pg_temp.assert_sqlstate(
  $sql$SELECT * FROM public.begin_project_delete('20000000-0000-0000-0000-000000000001')$sql$,
  'PJ001'
);
SELECT pg_temp.assert_sqlstate(
  $sql$SELECT * FROM public.finish_project_delete(
       '20000000-0000-0000-0000-000000000001', '{}'::uuid[])$sql$,
  'PJ001'
);

SET LOCAL request.jwt.claims = '{"sub":"user_10000000000000000000000000000001","role":"authenticated"}';
SELECT pg_temp.assert_sqlstate(
  $sql$SELECT * FROM public.finish_project_delete(
       '20000000-0000-0000-0000-000000000004', '{}'::uuid[])$sql$,
  'PJ003'
);

DO $$
DECLARE inventory record;
DECLARE result record;
BEGIN
  SELECT * INTO inventory
  FROM public.begin_project_delete('20000000-0000-0000-0000-000000000001');

  BEGIN
    PERFORM * FROM public.finish_project_delete(
      '20000000-0000-0000-0000-000000000001',
      inventory.transcript_ids[1:2]
    );
    RAISE EXCEPTION 'stale transcript inventory unexpectedly succeeded';
  EXCEPTION WHEN SQLSTATE 'PJ004' THEN
    NULL;
  END;

  -- Calling finish straight after begin skips file removal: refused.
  BEGIN
    PERFORM * FROM public.finish_project_delete(
      '20000000-0000-0000-0000-000000000001',
      inventory.transcript_ids
    );
    RAISE EXCEPTION 'finish with files still present unexpectedly succeeded';
  EXCEPTION WHEN SQLSTATE 'PJ005' THEN
    NULL;
  END;

  -- What the Storage API does when the route removes the inventory.
  SET LOCAL storage.allow_delete_query = 'true';
  DELETE FROM storage.objects
  WHERE bucket_id = 'media' AND name = ANY(inventory.media_keys);

  SELECT * INTO result FROM public.finish_project_delete(
    '20000000-0000-0000-0000-000000000001',
    inventory.transcript_ids
  );
  PERFORM pg_temp.assert_true(result.deleted_projects = 3, 'finish project count');
  PERFORM pg_temp.assert_true(result.deleted_transcripts = 3, 'finish transcript count');
END;
$$;

INSERT INTO public.projects (id, user_id, name)
VALUES ('20000000-0000-0000-0000-000000000030', '10000000-0000-0000-0000-000000000001', 'Bulk');
INSERT INTO public.transcripts (user_id, project_id, title)
SELECT '10000000-0000-0000-0000-000000000001',
       '20000000-0000-0000-0000-000000000030',
       'Bulk ' || n
FROM generate_series(1, 1001) AS n;
SELECT pg_temp.assert_true(
  (SELECT cardinality(transcript_ids) = 1001
   FROM public.begin_project_delete('20000000-0000-0000-0000-000000000030')),
  'branch inventory must not be capped at 1000 rows'
);

-- Deleting a marked project a batch at a time. The branch is a project and one
-- nested in it, with three transcripts; 63 sits outside it and 62 has a file.
INSERT INTO public.projects (id, user_id, parent_id, name) VALUES
  ('20000000-0000-0000-0000-000000000060', '10000000-0000-0000-0000-000000000001', null, 'Batches'),
  ('20000000-0000-0000-0000-000000000061', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000060', 'Nested');
RESET ROLE;
INSERT INTO public.transcripts (id, user_id, project_id, title) VALUES
  ('30000000-0000-0000-0000-000000000060', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000060', 'Batch 1'),
  ('30000000-0000-0000-0000-000000000061', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000061', 'Batch 2'),
  ('30000000-0000-0000-0000-000000000062', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000061', 'Batch 3'),
  ('30000000-0000-0000-0000-000000000063', '10000000-0000-0000-0000-000000000001', null, 'Outside the branch');
INSERT INTO storage.objects (bucket_id, name) VALUES
  ('transcription-results', '10000000-0000-0000-0000-000000000001/30000000-0000-0000-0000-000000000062/job.json.gz');
SET LOCAL ROLE authenticated;

SELECT pg_temp.assert_sqlstate(
  $sql$SELECT public.delete_project_transcripts('20000000-0000-0000-0000-000000000060',
       ARRAY['30000000-0000-0000-0000-000000000060']::uuid[])$sql$,
  'PJ003'
);
-- Refused for its size alone, before the project is even looked at.
SELECT pg_temp.assert_sqlstate(
  $sql$SELECT public.delete_project_transcripts('29999999-0000-0000-0000-000000000099',
       ARRAY(SELECT gen_random_uuid() FROM generate_series(1, 5)))$sql$,
  'SP003'
);
SELECT count(*) FROM public.begin_project_delete('20000000-0000-0000-0000-000000000060') \g /dev/null

SET LOCAL request.jwt.claims = '{"sub":"user_10000000000000000000000000000002","role":"authenticated"}';
SELECT pg_temp.assert_sqlstate(
  $sql$SELECT public.delete_project_transcripts('20000000-0000-0000-0000-000000000060',
       ARRAY['30000000-0000-0000-0000-000000000060']::uuid[])$sql$,
  'PJ001'
);
SET LOCAL request.jwt.claims = '{"role":"authenticated"}';
SELECT pg_temp.assert_sqlstate(
  $sql$SELECT public.delete_project_transcripts('20000000-0000-0000-0000-000000000060',
       ARRAY['30000000-0000-0000-0000-000000000060']::uuid[])$sql$,
  '42501'
);
SET LOCAL request.jwt.claims = '{"sub":"user_10000000000000000000000000000001","role":"authenticated"}';

-- One transcript's file refuses the whole batch.
SELECT pg_temp.assert_sqlstate(
  $sql$SELECT public.delete_project_transcripts('20000000-0000-0000-0000-000000000060',
       ARRAY['30000000-0000-0000-0000-000000000060', '30000000-0000-0000-0000-000000000062']::uuid[])$sql$,
  'PJ005'
);
SELECT pg_temp.assert_true(
  public.delete_project_transcripts('20000000-0000-0000-0000-000000000060',
    ARRAY['30000000-0000-0000-0000-000000000060', '30000000-0000-0000-0000-000000000061',
          '30000000-0000-0000-0000-000000000063', '39999999-0000-0000-0000-000000000099']::uuid[]) = 2,
  'a batch deletes its transcripts anywhere in the branch and skips every other id'
);
SELECT pg_temp.assert_true(
  (SELECT array_agg(id ORDER BY id) = ARRAY['30000000-0000-0000-0000-000000000062', '30000000-0000-0000-0000-000000000063']::uuid[]
   FROM public.transcripts WHERE title LIKE 'Batch _' OR title = 'Outside the branch'),
  'a transcript with a file, or outside the branch, stays'
);
SELECT pg_temp.assert_true(
  public.delete_project_transcripts('20000000-0000-0000-0000-000000000060',
    ARRAY['30000000-0000-0000-0000-000000000060', '30000000-0000-0000-0000-000000000061']::uuid[]) = 0,
  'sending a batch again deletes nothing and is not an error'
);
SELECT pg_temp.assert_true(
  public.delete_project_transcripts('20000000-0000-0000-0000-000000000060', '{}'::uuid[]) = 0,
  'an empty batch deletes nothing'
);
SELECT pg_temp.assert_sqlstate(
  $sql$SELECT * FROM public.finish_project_delete('20000000-0000-0000-0000-000000000060', '{}'::uuid[])$sql$,
  'PJ004'
);
SET LOCAL storage.allow_delete_query = 'true';
RESET ROLE;
DELETE FROM storage.objects WHERE name LIKE '10000000-0000-0000-0000-000000000001/30000000-0000-0000-0000-000000000062/%';
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_true(
  public.delete_project_transcripts('20000000-0000-0000-0000-000000000060',
    ARRAY['30000000-0000-0000-0000-000000000062']::uuid[]) = 1,
  'the last batch goes once its files have'
);
SELECT pg_temp.assert_true(
  (SELECT deleted_projects = 2 AND deleted_transcripts = 0
   FROM public.finish_project_delete('20000000-0000-0000-0000-000000000060', '{}'::uuid[])),
  'finish deletes the emptied branch'
);
SELECT pg_temp.assert_sqlstate(
  $sql$SELECT public.delete_project_transcripts('20000000-0000-0000-0000-000000000060', '{}'::uuid[])$sql$,
  'PJ001'
);

-- Bulk move: 1,200 transcripts in one call, whatever the API's row cap. One in
-- three starts in another project.
INSERT INTO public.projects (id, user_id, name) VALUES
  ('20000000-0000-0000-0000-000000000070', '10000000-0000-0000-0000-000000000001', 'Bulk move'),
  ('20000000-0000-0000-0000-000000000071', '10000000-0000-0000-0000-000000000001', 'Came from'),
  ('20000000-0000-0000-0000-000000000072', '10000000-0000-0000-0000-000000000001', 'Moved on to');
INSERT INTO public.transcripts (user_id, project_id, title)
SELECT '10000000-0000-0000-0000-000000000001',
  CASE WHEN n % 3 = 0 THEN '20000000-0000-0000-0000-000000000071'::uuid END, 'Added ' || n
FROM generate_series(1, 1200) AS n;
RESET ROLE;
INSERT INTO public.transcripts (id, user_id, title)
VALUES ('30000000-0000-0000-0000-000000000070', '10000000-0000-0000-0000-000000000002', 'Not yours');
CREATE TEMP TABLE to_move AS
SELECT array_agg(id) AS ids,
  (array_agg(id ORDER BY id) FILTER (WHERE project_id IS NULL))[1] AS unfiled,
  array_agg(id) FILTER (WHERE project_id IS NULL) AS from_unfiled,
  array_agg(id) FILTER (WHERE project_id IS NOT NULL) AS from_project
FROM public.transcripts WHERE title LIKE 'Added %';
GRANT SELECT ON to_move TO authenticated;
-- An answer's list as a sorted array, to compare with the ids expected.
CREATE FUNCTION pg_temp.ids_in(answer jsonb, list text) RETURNS uuid[] LANGUAGE sql AS $$
  SELECT coalesce(array_agg(id ORDER BY id), '{}') FROM (
    SELECT coalesce(e ->> 'id', e #>> '{}')::uuid AS id FROM jsonb_array_elements(answer -> list) AS e) AS listed
$$;
CREATE FUNCTION pg_temp.sorted(ids uuid[]) RETURNS uuid[] LANGUAGE sql AS $$
  SELECT coalesce(array_agg(id ORDER BY id), '{}') FROM unnest(ids) AS id
$$;
GRANT EXECUTE ON FUNCTION pg_temp.ids_in(jsonb, text), pg_temp.sorted(uuid[]) TO authenticated;
SET LOCAL ROLE authenticated;

-- One is there already, as when another tab moved it first.
UPDATE public.transcripts SET project_id = '20000000-0000-0000-0000-000000000070'
WHERE id = (SELECT unfiled FROM to_move);
SELECT pg_temp.assert_true(
  (SELECT pg_temp.ids_in(answer, 'moved') = pg_temp.sorted(array_remove(ids, unfiled))
     AND pg_temp.ids_in(answer, 'already_there') = ARRAY[unfiled]
     AND pg_temp.ids_in(answer, 'missing')
       = ARRAY['30000000-0000-0000-0000-000000000070', '39999999-0000-0000-0000-000000000099']::uuid[]
     AND (SELECT bool_and(e ? 'from_project_id' AND (e ->> 'from_project_id')::uuid IS NOT DISTINCT FROM
            CASE WHEN (e ->> 'id')::uuid = ANY(from_project) THEN '20000000-0000-0000-0000-000000000071'::uuid END)
          FROM jsonb_array_elements(answer -> 'moved') AS e)
   FROM to_move, public.move_transcripts(
     ids || ARRAY[ids[1], NULL, '30000000-0000-0000-0000-000000000070', '39999999-0000-0000-0000-000000000099']::uuid[],
     '20000000-0000-0000-0000-000000000070') AS answer),
  'a move says where each came from, which were there already, and which are gone or another person''s'
);
SELECT pg_temp.assert_true(
  (SELECT count(*) = 1200 FROM public.transcripts WHERE project_id = '20000000-0000-0000-0000-000000000070'),
  'all 1,200 are in the project'
);
SELECT pg_temp.assert_true(
  public.move_transcripts('{}'::uuid[], '20000000-0000-0000-0000-000000000070')
    = '{"moved": [], "already_there": [], "missing": []}'
  AND public.return_transcripts_to_project('{}'::uuid[], NULL, '20000000-0000-0000-0000-000000000070')
    = '{"returned": [], "elsewhere": [], "missing": []}',
  'moving nothing answers with empty lists, not null'
);
SELECT pg_temp.assert_sqlstate(
  $sql$SELECT public.move_transcripts((SELECT ids FROM to_move), '20000000-0000-0000-0000-000000000030')$sql$,
  'PJ002'
);
SELECT pg_temp.assert_sqlstate(
  $sql$SELECT public.move_transcripts((SELECT ids FROM to_move), '20000000-0000-0000-0000-000000000020')$sql$,
  'PJ001'
);
SELECT pg_temp.assert_true(
  (SELECT count(*) = 1200 FROM public.transcripts WHERE project_id = '20000000-0000-0000-0000-000000000070'),
  'a refused move moves none of them'
);

-- Undo, one call for each project they came from. One has been moved on since.
UPDATE public.transcripts SET project_id = '20000000-0000-0000-0000-000000000072'
WHERE id = (SELECT from_project[1] FROM to_move);
SELECT pg_temp.assert_sqlstate(
  $sql$SELECT public.return_transcripts_to_project(
    (SELECT from_project FROM to_move), '20000000-0000-0000-0000-000000000070', '20000000-0000-0000-0000-000000000020')$sql$,
  'PJ001'
);
SELECT pg_temp.assert_true(
  (SELECT bool_and(pg_temp.ids_in(answer, 'returned') = pg_temp.sorted(from_project[2:])
     AND pg_temp.ids_in(answer, 'elsewhere') = from_project[1:1]
     AND pg_temp.ids_in(answer, 'missing') = ARRAY['30000000-0000-0000-0000-000000000070']::uuid[])
   -- The second time is a call sent again after its answer was lost.
   FROM to_move, generate_series(1, 2) AS sent, LATERAL (SELECT public.return_transcripts_to_project(
     from_project || ARRAY['30000000-0000-0000-0000-000000000070']::uuid[],
     '20000000-0000-0000-0000-000000000070', '20000000-0000-0000-0000-000000000071') AS answer
     WHERE sent > 0) AS answered),
  'an Undo returns those still where the move put them, says which are elsewhere, and answers the same when sent again'
);
SELECT pg_temp.assert_true(
  (SELECT pg_temp.ids_in(answer, 'returned') = pg_temp.sorted(from_unfiled) AND answer -> 'elsewhere' = '[]'
   FROM to_move, public.return_transcripts_to_project(from_unfiled, '20000000-0000-0000-0000-000000000070', NULL) AS answer),
  'an Undo can return them to Unfiled'
);
SELECT pg_temp.assert_true(
  (SELECT bool_and(project_id IS NOT DISTINCT FROM CASE
     WHEN t.id = from_project[1] THEN '20000000-0000-0000-0000-000000000072'::uuid
     WHEN t.id = ANY(from_project) THEN '20000000-0000-0000-0000-000000000071'::uuid END)
   FROM to_move, public.transcripts AS t WHERE t.id = ANY(ids)),
  'each is back where it came from, and the one moved on since was left alone'
);
SELECT public.move_transcripts(from_project[2:], NULL) FROM to_move;
SELECT pg_temp.assert_true(
  (SELECT bool_and(t.project_id IS NULL) FROM to_move, public.transcripts AS t WHERE t.id = ANY(from_project[2:])),
  'a move to Unfiled'
);
SELECT public.return_transcripts_to_project(from_project[2:], NULL, '20000000-0000-0000-0000-000000000071') FROM to_move;
SELECT pg_temp.assert_true(
  (SELECT bool_and(t.project_id IS NOT DISTINCT FROM '20000000-0000-0000-0000-000000000071')
   FROM to_move, public.transcripts AS t WHERE t.id = ANY(from_project[2:])),
  'and its Undo'
);
SET LOCAL request.jwt.claims = '{"role":"authenticated"}';
SELECT pg_temp.assert_sqlstate(
  $sql$SELECT public.move_transcripts((SELECT ids FROM to_move), NULL)$sql$, '42501');
SELECT pg_temp.assert_sqlstate(
  $sql$SELECT public.return_transcripts_to_project((SELECT ids FROM to_move), NULL, NULL)$sql$, '42501');
SET LOCAL request.jwt.claims = '{"sub":"user_10000000000000000000000000000001","role":"authenticated"}';

RESET ROLE;
SELECT pg_temp.assert_true(
  (SELECT project_id IS NULL FROM public.transcripts WHERE id = '30000000-0000-0000-0000-000000000070'),
  'another person''s transcript was not moved'
);

-- List change signals. new_signals() runs a statement and says which signals
-- it sent, as "<last digit of the owner's id> <table>" per signal, in order.
CREATE FUNCTION pg_temp.new_signals(statement text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  v_before uuid[] := ARRAY(SELECT id FROM realtime.messages);
BEGIN
  EXECUTE statement;
  PERFORM pg_temp.assert_true(
    NOT EXISTS (
      SELECT 1 FROM realtime.messages
      WHERE id <> ALL (v_before)
        AND (NOT private OR extension <> 'broadcast' OR event <> 'changed'
             OR topic !~ '^projects-v1:10000000-0000-0000-0000-00000000000[12]$'
             OR payload - 'id' - 'table' <> '{}'::jsonb OR payload ->> 'id' <> id::text)
    ),
    'a signal is private, on its owner''s topic, and carries only the table: ' || statement
  );
  RETURN coalesce((
    SELECT string_agg(right(topic, 1) || ' ' || (payload ->> 'table'), ', '
                      ORDER BY topic, payload ->> 'table')
    FROM realtime.messages WHERE id <> ALL (v_before)
  ), '');
END;
$$;

CREATE FUNCTION pg_temp.assert_signals(statement text, expected text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  v_sent text := pg_temp.new_signals(statement);
BEGIN
  PERFORM pg_temp.assert_true(v_sent = expected,
    format('expected signals [%s], got [%s]: %s', expected, v_sent, statement));
END;
$$;

-- One signal per owner per statement, however many rows it changed.
SELECT pg_temp.assert_signals($sql$
  INSERT INTO public.projects (id, user_id, name) VALUES
    ('20000000-0000-0000-0000-000000000040', '10000000-0000-0000-0000-000000000001', 'Signal A'),
    ('20000000-0000-0000-0000-000000000041', '10000000-0000-0000-0000-000000000001', 'Signal B'),
    ('20000000-0000-0000-0000-000000000042', '10000000-0000-0000-0000-000000000002', 'Signal C')
$sql$, '1 projects, 2 projects');
SELECT pg_temp.assert_signals($sql$
  INSERT INTO public.transcripts (id, user_id, title, status) VALUES
    ('30000000-0000-0000-0000-000000000040', '10000000-0000-0000-0000-000000000001', 'Signal A', 'created'),
    ('30000000-0000-0000-0000-000000000041', '10000000-0000-0000-0000-000000000001', 'Signal B', 'created'),
    ('30000000-0000-0000-0000-000000000042', '10000000-0000-0000-0000-000000000002', 'Signal C', 'created')
$sql$, '1 transcripts, 2 transcripts');
SELECT pg_temp.assert_signals($sql$
  UPDATE public.projects SET name = name || ' renamed'
  WHERE id IN ('20000000-0000-0000-0000-000000000040', '20000000-0000-0000-0000-000000000041')
$sql$, '1 projects');
SELECT pg_temp.assert_signals($sql$
  UPDATE public.transcripts SET title = title || ' renamed' WHERE title LIKE 'Signal _'
$sql$, '1 transcripts, 2 transcripts');
SELECT pg_temp.assert_signals($sql$
  SELECT public.move_transcripts(
    ARRAY['30000000-0000-0000-0000-000000000040']::uuid[], '20000000-0000-0000-0000-000000000040')
$sql$, '1 transcripts');
SELECT pg_temp.assert_signals($sql$
  UPDATE public.transcripts SET title = 'Nobody' WHERE id = '30000000-0000-0000-0000-0000000000ff'
$sql$, '');

-- A row moved to another owner changes both lists.
SELECT pg_temp.assert_signals($sql$
  UPDATE public.projects SET user_id = '10000000-0000-0000-0000-000000000002'
  WHERE id = '20000000-0000-0000-0000-000000000041'
$sql$, '1 projects, 2 projects');
SELECT pg_temp.assert_signals($sql$
  UPDATE public.transcripts SET user_id = '10000000-0000-0000-0000-000000000002'
  WHERE id = '30000000-0000-0000-0000-000000000041'
$sql$, '1 transcripts, 2 transcripts');

SELECT pg_temp.assert_signals($sql$
  DELETE FROM public.projects
  WHERE id IN ('20000000-0000-0000-0000-000000000041', '20000000-0000-0000-0000-000000000042')
$sql$, '2 projects');
SELECT pg_temp.assert_signals($sql$
  DELETE FROM public.transcripts WHERE title LIKE 'Signal _ renamed'
$sql$, '1 transcripts, 2 transcripts');

-- A change rolled back sends nothing.
SELECT pg_temp.assert_signals($sql$
  DO $do$
  BEGIN
    DELETE FROM public.projects WHERE id = '20000000-0000-0000-0000-000000000040';
    RAISE EXCEPTION 'undo';
  EXCEPTION WHEN raise_exception THEN NULL;
  END;
  $do$
$sql$, '');

-- Deleting a branch signals both lists, and only its owner. It runs several
-- statements, so how many signals it sends is not fixed.
INSERT INTO public.projects (id, user_id, parent_id, name) VALUES
  ('20000000-0000-0000-0000-000000000043', '10000000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000040', 'Signal child');
INSERT INTO public.transcripts (id, user_id, project_id, title, status) VALUES
  ('30000000-0000-0000-0000-000000000043', '10000000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000043', 'Signal in branch', 'created');
DO $$
DECLARE
  v_sent text := pg_temp.new_signals($sql$
    WITH started AS (
      SELECT transcript_ids FROM public.begin_project_delete('20000000-0000-0000-0000-000000000040')
    )
    SELECT f.* FROM started, public.finish_project_delete(
      '20000000-0000-0000-0000-000000000040', started.transcript_ids) AS f
  $sql$);
BEGIN
  PERFORM pg_temp.assert_true(
    NOT EXISTS (SELECT 1 FROM public.projects WHERE id = '20000000-0000-0000-0000-000000000043'),
    'the branch is deleted');
  PERFORM pg_temp.assert_true(
    ARRAY(SELECT DISTINCT unnest(string_to_array(v_sent, ', ')) ORDER BY 1)
      = ARRAY['1 projects', '1 transcripts'],
    'a branch delete signals both of its owner''s lists and nobody else: ' || v_sent);
END;
$$;

SET LOCAL request.jwt.claims = '{"sub":"user_10000000000000000000000000000001","role":"authenticated"}';
SET LOCAL ROLE authenticated;
SELECT set_config('realtime.topic', 'projects-v1:10000000-0000-0000-0000-000000000001', true);
SELECT pg_temp.assert_true(
  EXISTS (SELECT 1 FROM realtime.messages WHERE event = 'changed'),
  'the owner can receive their own signals'
);
SELECT set_config('realtime.topic', 'projects-v1:10000000-0000-0000-0000-000000000002', true);
SELECT pg_temp.assert_true(
  NOT EXISTS (SELECT 1 FROM realtime.messages),
  'another person''s topic is not authorized'
);
-- The browser role holds the INSERT grant here; having no INSERT policy is what
-- stops it from sending, on its own topic as on anyone's.
SELECT pg_temp.assert_sqlstate(
  $sql$INSERT INTO realtime.messages (topic, extension, event, payload, private)
       VALUES ('projects-v1:10000000-0000-0000-0000-000000000002', 'broadcast', 'changed', '{"table":"projects"}', true)$sql$,
  '42501'
);
SELECT set_config('realtime.topic', 'projects-v1:10000000-0000-0000-0000-000000000001', true);
SELECT pg_temp.assert_sqlstate(
  $sql$INSERT INTO realtime.messages (topic, extension, event, payload, private)
       VALUES ('projects-v1:10000000-0000-0000-0000-000000000001', 'broadcast', 'changed', '{"table":"projects"}', true)$sql$,
  '42501'
);

ROLLBACK;
SELECT 'projects smoke test passed' AS result;
