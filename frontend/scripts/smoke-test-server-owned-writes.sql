-- Local-only behavioural coverage for server-owned writes: the writes the
-- browser keeps, link-once media, and folder-based deletion.
-- Run with psql -v ON_ERROR_STOP=1; all fixtures are rolled back.
BEGIN;

CREATE FUNCTION pg_temp.assert_true(value boolean, message text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF value IS DISTINCT FROM true THEN RAISE EXCEPTION 'assertion failed: %', message; END IF; END;
$$;
CREATE FUNCTION pg_temp.assert_sqlstate(statement text, expected text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE statement;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE = expected THEN RETURN; END IF;
    RAISE EXCEPTION 'expected %, got %: %', expected, SQLSTATE, SQLERRM;
  END;
  RAISE EXCEPTION 'expected %, statement succeeded: %', expected, statement;
END;
$$;
GRANT EXECUTE ON FUNCTION pg_temp.assert_true(boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION pg_temp.assert_sqlstate(text, text) TO authenticated;

-- ------------------------------------------------------------- fixtures ----
-- User A owns T1 (completed, linked media plus an unlinked waveform), T2, T4
-- and T5 (uploaded, not linked yet), T6 (nothing uploaded) and T3 (inside
-- project P). User B owns TB (linked) and TC (unlinked).

INSERT INTO public.app_users (id, workos_user_id) VALUES
  ('f1000000-0000-4000-8000-000000000001', 'user_f1000000000040008000000000000001'),
  ('f1000000-0000-4000-8000-000000000002', 'user_f1000000000040008000000000000002');

INSERT INTO public.projects (id, user_id, name) VALUES
  ('f2000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'P');

INSERT INTO public.transcripts (id, user_id, project_id, title, source_object_key) VALUES
  ('f3000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', NULL, 'T1',
   'f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-000000000001/audio.webm'),
  ('f3000000-0000-4000-8000-000000000002', 'f1000000-0000-4000-8000-000000000001', NULL, 'T2', NULL),
  ('f3000000-0000-4000-8000-000000000003', 'f1000000-0000-4000-8000-000000000001',
   'f2000000-0000-4000-8000-000000000001', 'T3',
   'f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-000000000003/audio.webm'),
  ('f3000000-0000-4000-8000-000000000004', 'f1000000-0000-4000-8000-000000000001', NULL, 'T4', NULL),
  ('f3000000-0000-4000-8000-000000000005', 'f1000000-0000-4000-8000-000000000001', NULL, 'T5', NULL),
  ('f3000000-0000-4000-8000-000000000006', 'f1000000-0000-4000-8000-000000000001', NULL, 'T6', NULL),
  ('f3000000-0000-4000-8000-00000000000b', 'f1000000-0000-4000-8000-000000000002', NULL, 'TB',
   'f1000000-0000-4000-8000-000000000002/f3000000-0000-4000-8000-00000000000b/audio.webm'),
  ('f3000000-0000-4000-8000-00000000000c', 'f1000000-0000-4000-8000-000000000002', NULL, 'TC', NULL);

INSERT INTO public.jobs (transcript_id, status) VALUES
  ('f3000000-0000-4000-8000-000000000001', 'completed');
INSERT INTO public.segments (id, transcript_id, user_id, start_ms, end_ms, text) VALUES
  ('f6000000-0000-4000-8000-000000000001', 'f3000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 0, 1000, 'hello');

INSERT INTO storage.objects (bucket_id, name) VALUES
  ('media', 'f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-000000000001/audio.webm'),
  ('waveforms', 'f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-000000000001/waveform.json'),
  ('media', 'f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-000000000003/audio.webm'),
  ('media', 'f1000000-0000-4000-8000-000000000002/f3000000-0000-4000-8000-00000000000b/audio.webm'),
  ('media', 'f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-000000000002/audio.webm'),
  ('media', 'f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-000000000004/audio.webm'),
  ('media', 'f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-000000000005/audio.webm'),
  -- A file in A's own folder under B's unlinked TC: every check but the owner's passes.
  ('media', 'f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-00000000000c/audio.webm');

-- ----------------------------------------------------------- privileges ----

SELECT pg_temp.assert_true(
  (SELECT bool_and(has_function_privilege('authenticated', f, 'EXECUTE')
      AND NOT has_function_privilege('anon', f, 'EXECUTE')
      AND NOT has_function_privilege('service_role', f, 'EXECUTE'))
   FROM unnest(ARRAY[
     'public.transcript_delete_inventory(uuid[])',
     'public.delete_transcript(uuid)',
     'public.finish_project_delete(uuid,uuid[])'
   ]) AS f)
  AND NOT has_function_privilege('authenticated', 'public.transcript_folder_objects(uuid,uuid[])', 'EXECUTE')
  AND to_regprocedure('public.finish_project_delete(uuid,uuid[],text[],text[])') IS NULL,
  'delete functions are for signed-in users; the folder helper is internal; the old finish is gone'
);
SELECT pg_temp.assert_true(
  NOT has_table_privilege('authenticated', 'public.jobs', 'INSERT')
  AND NOT has_table_privilege('authenticated', 'public.jobs', 'UPDATE')
  AND NOT has_table_privilege('authenticated', 'public.jobs', 'DELETE')
  AND has_table_privilege('authenticated', 'public.jobs', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'public.transcripts', 'DELETE')
  AND NOT has_column_privilege('authenticated', 'public.transcripts', 'status', 'UPDATE')
  AND NOT has_column_privilege('authenticated', 'public.transcripts', 'status', 'INSERT')
  AND NOT has_column_privilege('authenticated', 'public.transcripts', 'duration_seconds', 'UPDATE')
  AND NOT has_column_privilege('authenticated', 'public.transcripts', 'title', 'UPDATE')
  AND has_column_privilege('authenticated', 'public.transcripts', 'title', 'INSERT')
  AND NOT has_column_privilege('authenticated', 'public.segments', 'text', 'UPDATE')
  AND NOT has_column_privilege('authenticated', 'public.segments', 'is_edited', 'UPDATE')
  AND NOT has_column_privilege('authenticated', 'public.transcripts', 'source_object_key', 'UPDATE')
  AND NOT has_table_privilege('authenticated', 'public.segments', 'INSERT')
  AND NOT has_table_privilege('authenticated', 'public.segments', 'DELETE')
  AND has_column_privilege('authenticated', 'public.transcripts', 'key_terms', 'INSERT')
  AND NOT has_column_privilege('authenticated', 'public.transcripts', 'key_terms', 'UPDATE')
  AND has_column_privilege('authenticated', 'public.transcripts', 'meeting_date', 'INSERT')
  AND NOT has_column_privilege('authenticated', 'public.transcripts', 'meeting_date', 'UPDATE')
  AND has_column_privilege('authenticated', 'public.transcripts', 'capture_source', 'INSERT')
  AND NOT has_column_privilege('authenticated', 'public.transcripts', 'capture_source', 'UPDATE')
  AND to_regclass('public.watchlist') IS NULL,
  'the authenticated role keeps only the writes the app makes'
);

SET LOCAL request.jwt.claims = '{"sub":"user_f1000000000040008000000000000001","role":"authenticated"}';
SET LOCAL ROLE authenticated;

-- ------------------------------------------------------- files to read ----
-- A sees exactly what is under A's folder, B exactly what is under B's.

SELECT pg_temp.assert_true(
  (SELECT count(*) FILTER (WHERE bucket_id = 'media') = 6 AND count(*) FILTER (WHERE bucket_id = 'waveforms') = 1
     AND bool_and(starts_with(name, 'f1000000-0000-4000-8000-000000000001/')) FROM storage.objects),
  'an owner reads their own media and waveforms, and nobody else''s');
SET LOCAL request.jwt.claims = '{"sub":"user_f1000000000040008000000000000002","role":"authenticated"}';
SELECT pg_temp.assert_true(
  (SELECT count(*) = 1 AND bool_and(starts_with(name, 'f1000000-0000-4000-8000-000000000002/')) FROM storage.objects),
  'another account reads none of them');
SET LOCAL request.jwt.claims = '{"sub":"user_f1000000000040008000000000000001","role":"authenticated"}';

-- ------------------------------------------------- forged writes refused ----

SELECT pg_temp.assert_sqlstate($sql$UPDATE public.transcripts SET status = 'created'
  WHERE id = 'f3000000-0000-4000-8000-000000000001'$sql$, '42501');
SELECT pg_temp.assert_sqlstate($sql$UPDATE public.transcripts SET duration_seconds = 1
  WHERE id = 'f3000000-0000-4000-8000-000000000001'$sql$, '42501');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO public.transcripts (user_id, title, status)
  VALUES ('f1000000-0000-4000-8000-000000000001', 'Forged', 'completed')$sql$, '42501');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO public.jobs (transcript_id, status)
  VALUES ('f3000000-0000-4000-8000-000000000002', 'error')$sql$, '42501');
SELECT pg_temp.assert_sqlstate($sql$UPDATE public.jobs SET status = 'processing'
  WHERE transcript_id = 'f3000000-0000-4000-8000-000000000001'$sql$, '42501');
SELECT pg_temp.assert_sqlstate($sql$DELETE FROM public.jobs
  WHERE transcript_id = 'f3000000-0000-4000-8000-000000000001'$sql$, '42501');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO public.segments (transcript_id, user_id, start_ms, end_ms, text)
  VALUES ('f3000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 0, 1, 'forged')$sql$, '42501');
SELECT pg_temp.assert_sqlstate($sql$DELETE FROM public.segments
  WHERE transcript_id = 'f3000000-0000-4000-8000-000000000001'$sql$, '42501');
SELECT pg_temp.assert_sqlstate($sql$UPDATE public.segments SET start_ms = 5
  WHERE id = 'f6000000-0000-4000-8000-000000000001'$sql$, '42501');
SELECT pg_temp.assert_sqlstate($sql$UPDATE public.transcripts SET key_terms = '{Forged}'
  WHERE id = 'f3000000-0000-4000-8000-000000000001'$sql$, '42501');
SELECT pg_temp.assert_sqlstate($sql$DELETE FROM public.transcripts
  WHERE id = 'f3000000-0000-4000-8000-000000000001'$sql$, '42501');

-- ------------------------------------------ what the browser may still write ----

-- Text and titles go only through the editor's guarded functions.
SELECT pg_temp.assert_sqlstate($sql$UPDATE public.transcripts SET title = 'T1 renamed'
  WHERE id = 'f3000000-0000-4000-8000-000000000001'$sql$, '42501');
SELECT pg_temp.assert_sqlstate($sql$UPDATE public.segments SET text = 'edited', is_edited = true
  WHERE id = 'f6000000-0000-4000-8000-000000000001'$sql$, '42501');
SELECT pg_temp.assert_sqlstate($sql$UPDATE public.segments SET is_edited = true
  WHERE id = 'f6000000-0000-4000-8000-000000000001'$sql$, '42501');
UPDATE public.transcripts SET project_id = 'f2000000-0000-4000-8000-000000000001'
  WHERE id = 'f3000000-0000-4000-8000-000000000002';
SELECT pg_temp.assert_true(
  (SELECT project_id = 'f2000000-0000-4000-8000-000000000001' FROM public.transcripts
   WHERE id = 'f3000000-0000-4000-8000-000000000002'),
  'a transcript moves into a project'
);
UPDATE public.transcripts SET project_id = NULL WHERE id = 'f3000000-0000-4000-8000-000000000002';
SELECT pg_temp.assert_true(
  (SELECT title = 'T1' FROM public.transcripts WHERE id = 'f3000000-0000-4000-8000-000000000001')
  AND (SELECT text = 'hello' FROM public.segments WHERE id = 'f6000000-0000-4000-8000-000000000001')
  AND (SELECT project_id IS NULL FROM public.transcripts WHERE id = 'f3000000-0000-4000-8000-000000000002'),
  'a transcript moves back to Unfiled; text and title are untouched'
);

-- --------------------------------------------------------- meeting date ----
-- Set with the row: as far ahead as the day it is at UTC+14, and no later.

INSERT INTO public.transcripts (user_id, title, meeting_date)
  VALUES ('f1000000-0000-4000-8000-000000000001', 'M ahead', (now() AT TIME ZONE 'UTC')::date + 1);
SELECT pg_temp.assert_sqlstate(format('INSERT INTO public.transcripts (user_id, title, meeting_date) VALUES (%L, %L, %s)',
  'f1000000-0000-4000-8000-000000000001', 'M refused', day), '23514')
FROM (VALUES ('(now() AT TIME ZONE ''UTC'')::date + 2'), ('''1899-12-31'''), ('''-infinity'''), ('''infinity''')) AS v(day);

-- ------------------------------------------------------------ key terms ----
-- The create route's limits, held by the database too: at most 100 terms, each
-- at most 100 characters (code points, as Zod counts them) and 6 words (split
-- as JavaScript's \s splits).

CREATE FUNCTION pg_temp.create_with_terms(p_title text, p_terms text[]) RETURNS text LANGUAGE sql AS $$
  SELECT format('INSERT INTO public.transcripts (user_id, title, key_terms) VALUES (%L, %L, %L)',
                'f1000000-0000-4000-8000-000000000001', p_title, p_terms)
$$;
GRANT EXECUTE ON FUNCTION pg_temp.create_with_terms(text, text[]) TO authenticated;

DO $$ BEGIN EXECUTE pg_temp.create_with_terms('K terms', array_fill('t'::text, ARRAY[100])); END $$;
DO $$ BEGIN EXECUTE pg_temp.create_with_terms('K length', ARRAY[repeat('x', 100), repeat(chr(128512), 100)]); END $$;
-- Blank and untrimmed terms pass, as the route lets them.
DO $$ BEGIN EXECUTE pg_temp.create_with_terms('K words', ARRAY['one two three four five six', '  padded  ', '']); END $$;
SELECT pg_temp.assert_sqlstate(pg_temp.create_with_terms('K refused', terms), '23514')
FROM (VALUES
  (array_fill('t'::text, ARRAY[101])),
  (ARRAY[repeat('x', 101)]),
  (ARRAY[repeat(chr(128512), 101)]),                                       -- 101 emoji
  (ARRAY['one two three four five six seven']),
  (ARRAY[array_to_string(array_fill('w'::text, ARRAY[7]), chr(160))]),     -- no-break spaces
  (ARRAY[array_to_string(array_fill('w'::text, ARRAY[7]), chr(12288))]),   -- ideographic spaces
  (ARRAY[NULL::text]),
  ('{{a},{b}}'::text[])
) AS v(terms);

-- Writes under each role that writes transcripts run the check too.
UPDATE public.transcripts SET project_id = 'f2000000-0000-4000-8000-000000000001' WHERE title = 'K length';
SELECT pg_temp.assert_true(
  (SELECT project_id = 'f2000000-0000-4000-8000-000000000001' FROM public.transcripts WHERE title = 'K length'),
  'a transcript holding key terms moves into a project'
);
RESET ROLE;
SET LOCAL ROLE service_role;
UPDATE public.transcripts SET status = 'error' WHERE title = 'K length';
RESET ROLE;
SET LOCAL ROLE authenticated;
UPDATE public.transcripts SET project_id = NULL WHERE title = 'K length';
SELECT pg_temp.assert_true(
  (SELECT key_terms = ARRAY[repeat('x', 100), repeat(chr(128512), 100)] AND status = 'error'
      AND project_id IS NULL
   FROM public.transcripts WHERE title = 'K length')
  AND (SELECT cardinality(key_terms) = 100 FROM public.transcripts WHERE title = 'K terms')
  AND (SELECT key_terms = ARRAY['one two three four five six', '  padded  ', '']
       FROM public.transcripts WHERE title = 'K words')
  AND NOT EXISTS (SELECT 1 FROM public.transcripts WHERE title = 'K refused'),
  'valid key terms are stored as sent; every write runs the check'
);

-- ------------------------------------- media is linked once, by its function ----
-- The browser writes source_object_key only through link_transcript_source.

SELECT pg_temp.assert_sqlstate($sql$UPDATE public.transcripts
  SET source_object_key = 'f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-000000000002/audio.webm'
  WHERE id = 'f3000000-0000-4000-8000-000000000002'$sql$, '42501');

-- Bad keys are refused before anything is written.
SELECT pg_temp.assert_sqlstate(format('SELECT public.link_transcript_source(%L, %L, %L, %L)',
  'f3000000-0000-4000-8000-000000000002', key, 'Recovered', 'T2'), 'SP003')
FROM unnest(ARRAY[
  NULL,
  'f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-000000000002/',
  'f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-000000000002/sub/audio.webm',
  'f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-000000000001/audio.webm',
  'f1000000-0000-4000-8000-000000000002/f3000000-0000-4000-8000-000000000002/audio.webm'
]) AS key;
-- A file that was never uploaded is not linked.
SELECT pg_temp.assert_sqlstate($sql$SELECT public.link_transcript_source(
  'f3000000-0000-4000-8000-000000000002', 'f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-000000000002/missing.webm', 'Recovered', 'T2')$sql$, 'SP001');
SELECT pg_temp.assert_true(
  (SELECT source_object_key IS NULL AND title = 'T2' FROM public.transcripts
   WHERE id = 'f3000000-0000-4000-8000-000000000002'),
  'refused links change nothing'
);

-- The first link, with a recovered title.
SELECT public.link_transcript_source('f3000000-0000-4000-8000-000000000002', 'f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-000000000002/audio.webm', 'Recovered', 'T2');
SELECT pg_temp.assert_true(
  (SELECT source_object_key = 'f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-000000000002/audio.webm' AND title = 'Recovered'
   FROM public.transcripts WHERE id = 'f3000000-0000-4000-8000-000000000002'),
  'the first link sets the key and the recovered title'
);
-- A retry after a lost answer writes nothing: the row stays where it is (in
-- one transaction now() doesn't move, so updated_at couldn't show a rewrite).
CREATE TEMP TABLE linked_row ON COMMIT DROP AS
  SELECT ctid AS row_ctid FROM public.transcripts WHERE id = 'f3000000-0000-4000-8000-000000000002';
SELECT public.link_transcript_source('f3000000-0000-4000-8000-000000000002', 'f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-000000000002/audio.webm', 'Again', 'Recovered');
SELECT pg_temp.assert_true(
  (SELECT t.ctid = l.row_ctid AND t.title = 'Recovered'
   FROM public.transcripts t, linked_row l WHERE t.id = 'f3000000-0000-4000-8000-000000000002'),
  'a same-key retry writes nothing'
);
-- Another tab renames it, then the retry arrives: the newer title stays.
SELECT public.update_transcript_title_guarded('f3000000-0000-4000-8000-000000000002', 'Recovered', 'Newer');
SELECT public.link_transcript_source('f3000000-0000-4000-8000-000000000002', 'f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-000000000002/audio.webm', 'Recovered', 'T2');
SELECT pg_temp.assert_true(
  (SELECT title = 'Newer' FROM public.transcripts WHERE id = 'f3000000-0000-4000-8000-000000000002'),
  'a retry after a rename keeps the newer title'
);
-- A different key is refused.
SELECT pg_temp.assert_sqlstate($sql$SELECT public.link_transcript_source(
  'f3000000-0000-4000-8000-000000000002', 'f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-000000000002/other.webm')$sql$, 'SP002');

-- A rename during the upload: the media links and the rename stays.
SELECT public.update_transcript_title_guarded('f3000000-0000-4000-8000-000000000004', 'T4', 'T4 renamed');
SELECT public.link_transcript_source('f3000000-0000-4000-8000-000000000004', 'f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-000000000004/audio.webm', 'Recovered', 'T4');
-- A first link without a recovered title.
SELECT public.link_transcript_source('f3000000-0000-4000-8000-000000000005', 'f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-000000000005/audio.webm');
SELECT pg_temp.assert_true(
  (SELECT source_object_key = 'f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-000000000004/audio.webm' AND title = 'T4 renamed'
   FROM public.transcripts WHERE id = 'f3000000-0000-4000-8000-000000000004')
  AND (SELECT source_object_key = 'f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-000000000005/audio.webm' AND title = 'T5'
   FROM public.transcripts WHERE id = 'f3000000-0000-4000-8000-000000000005'),
  'a rename made during the upload is kept; no title leaves the title alone'
);

-- Another account's transcript is not found, linked (TB) or not (TC). For TC
-- the key is in the caller's folder and the file exists, so only the owner
-- check stands in the way.
SELECT pg_temp.assert_sqlstate($sql$SELECT public.link_transcript_source(
  'f3000000-0000-4000-8000-00000000000b', 'f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-00000000000b/audio.webm')$sql$, 'SP001');
SELECT pg_temp.assert_sqlstate($sql$SELECT public.link_transcript_source(
  'f3000000-0000-4000-8000-00000000000c', 'f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-00000000000c/audio.webm',
  'Taken', 'TC')$sql$, 'SP001');
RESET ROLE;
SELECT pg_temp.assert_true(
  (SELECT source_object_key IS NULL AND title = 'TC' FROM public.transcripts
   WHERE id = 'f3000000-0000-4000-8000-00000000000c'),
  'another account''s unlinked transcript is left as it was'
);
SET LOCAL ROLE authenticated;

-- ------------------------------------ uploads only into unlinked media ----
-- What the Storage API checks as the signed-in user before an upload: an
-- INSERT, or with upsert this INSERT ... ON CONFLICT. Its conflict target
-- depends on whether the Storage schema keeps object versions, as Storage's
-- own upsertObject decides (v1.80.2, src/storage/database/pg.ts).
CREATE FUNCTION pg_temp.storage_upsert(p_name text) RETURNS text LANGUAGE sql AS $$
  SELECT format('INSERT INTO storage.objects (bucket_id, name) VALUES (%L, %L) %s '
                'DO UPDATE SET metadata = EXCLUDED.metadata RETURNING 1', 'media', p_name,
    CASE WHEN EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'storage.objects'::regclass
                      AND attname = 'archived_at' AND NOT attisdropped)
         THEN 'ON CONFLICT (bucket_id, name COLLATE "C") WHERE archived_at IS NULL'
         ELSE 'ON CONFLICT (name, bucket_id)' END)
$$;
GRANT EXECUTE ON FUNCTION pg_temp.storage_upsert(text) TO authenticated;

INSERT INTO storage.objects (bucket_id, name) VALUES ('media', 'f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-000000000006/upload.webm');
DO $$ BEGIN EXECUTE pg_temp.storage_upsert('f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-000000000006/upload.webm'); END $$;
SELECT pg_temp.assert_sqlstate(format(
  'INSERT INTO storage.objects (bucket_id, name) VALUES (%L, %L)', 'media', name), '42501')
FROM unnest(ARRAY[
  'f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-000000000001/upload.webm',                                                          -- linked
  'f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-0000000000ff/upload.webm',                      -- no transcript
  'f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-00000000000b/upload.webm',                      -- another account's transcript
  'f1000000-0000-4000-8000-000000000002/f3000000-0000-4000-8000-00000000000b/upload.webm', -- another account's folder
  'f1000000-0000-4000-8000-000000000001/not-a-uuid/upload.webm'
]) AS name;
SELECT pg_temp.assert_sqlstate(pg_temp.storage_upsert('f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-000000000001/audio.webm'), '42501');

-- The UPDATE policy on its own: linked media is out of reach, and nothing can
-- be moved into a linked folder.
WITH changed AS (
  UPDATE storage.objects SET metadata = '{"overwrite": true}'
  WHERE bucket_id = 'media' AND name = 'f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-000000000001/audio.webm' RETURNING 1)
SELECT pg_temp.assert_true((SELECT count(*) = 0 FROM changed), 'linked media can''t be updated');
SELECT pg_temp.assert_sqlstate($sql$UPDATE storage.objects SET name = 'f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-000000000001/moved.webm'
  WHERE bucket_id = 'media' AND name = 'f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-000000000006/upload.webm'$sql$, '42501');
WITH changed AS (
  UPDATE storage.objects SET metadata = '{"again": true}'
  WHERE bucket_id = 'media' AND name = 'f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-000000000006/upload.webm' RETURNING 1)
SELECT pg_temp.assert_true((SELECT count(*) = 1 FROM changed), 'unlinked media can be updated');

-- ------------------------------------------------------ delete_transcript ----

SELECT pg_temp.assert_sqlstate($sql$SELECT public.delete_transcript('f3000000-0000-4000-8000-000000000001')$sql$, 'TR002');
SELECT pg_temp.assert_true(
  (SELECT media_keys = ARRAY['f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-000000000001/audio.webm']
      AND waveform_keys = ARRAY['f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-000000000001/waveform.json']
   FROM public.transcript_delete_inventory(ARRAY['f3000000-0000-4000-8000-000000000001']::uuid[])),
  'the inventory lists linked and unlinked files'
);

-- What the Storage API does when the route removes the linked media.
SET LOCAL storage.allow_delete_query = 'true';
RESET ROLE;
DELETE FROM storage.objects WHERE bucket_id = 'media'
  AND name = 'f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-000000000001/audio.webm';
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_sqlstate($sql$SELECT public.delete_transcript('f3000000-0000-4000-8000-000000000001')$sql$, 'TR002');

RESET ROLE;
DELETE FROM storage.objects WHERE bucket_id = 'waveforms'
  AND name = 'f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-000000000001/waveform.json';
SET LOCAL ROLE authenticated;
SELECT public.delete_transcript('f3000000-0000-4000-8000-000000000001');

RESET ROLE;
SELECT pg_temp.assert_true(
  NOT EXISTS (SELECT 1 FROM public.transcripts WHERE id = 'f3000000-0000-4000-8000-000000000001')
  AND NOT EXISTS (SELECT 1 FROM public.segments WHERE transcript_id = 'f3000000-0000-4000-8000-000000000001')
  AND NOT EXISTS (SELECT 1 FROM public.jobs WHERE transcript_id = 'f3000000-0000-4000-8000-000000000001'),
  'an empty folder lets the row go, with its segments and jobs'
);
-- A file that lands after the delete is still found by the inventory.
INSERT INTO storage.objects (bucket_id, name) VALUES
  ('media', 'f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-000000000001/late.webm');
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_true(
  (SELECT media_keys = ARRAY['f1000000-0000-4000-8000-000000000001/f3000000-0000-4000-8000-000000000001/late.webm']
   FROM public.transcript_delete_inventory(ARRAY['f3000000-0000-4000-8000-000000000001']::uuid[])),
  'the inventory works after the row is gone'
);
SELECT pg_temp.assert_sqlstate($sql$SELECT public.delete_transcript('f3000000-0000-4000-8000-000000000001')$sql$, 'TR001');

-- Another user's transcript is not found, and their folder is not listed.
SELECT pg_temp.assert_sqlstate($sql$SELECT public.delete_transcript('f3000000-0000-4000-8000-00000000000b')$sql$, 'TR001');
SELECT pg_temp.assert_true(
  (SELECT cardinality(media_keys) = 0
   FROM public.transcript_delete_inventory(ARRAY['f3000000-0000-4000-8000-00000000000b']::uuid[])),
  'the inventory only lists the caller''s own folders'
);

-- ------------------------------------------------- inside a marked project ----

DO $$
DECLARE inventory record;
BEGIN
  SELECT * INTO inventory FROM public.begin_project_delete('f2000000-0000-4000-8000-000000000001');
  PERFORM pg_temp.assert_true(cardinality(inventory.media_keys) = 1, 'begin lists the branch folders');
END;
$$;
SELECT pg_temp.assert_sqlstate($sql$SELECT public.delete_transcript('f3000000-0000-4000-8000-000000000003')$sql$, 'PJ002');
SELECT pg_temp.assert_sqlstate($sql$SELECT * FROM public.finish_project_delete('f2000000-0000-4000-8000-000000000001',
  ARRAY['f3000000-0000-4000-8000-000000000003']::uuid[])$sql$, 'PJ005');

-- ----------------------------------------------------------- no session ----

SET LOCAL request.jwt.claims = '{"role":"authenticated"}';
SELECT pg_temp.assert_sqlstate($sql$SELECT public.delete_transcript('f3000000-0000-4000-8000-000000000002')$sql$, '42501');
SELECT pg_temp.assert_sqlstate($sql$SELECT * FROM public.transcript_delete_inventory(
  ARRAY['f3000000-0000-4000-8000-000000000002']::uuid[])$sql$, '42501');

RESET ROLE;
ROLLBACK;
SELECT 'server-owned writes smoke test passed' AS result;
