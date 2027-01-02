-- Local-only behavioural coverage for deleting an account: the mark locks it
-- out, the server-only functions empty it, and nobody else's rows are touched.
-- Run with psql -v ON_ERROR_STOP=1; all fixtures are rolled back.
BEGIN;

CREATE FUNCTION pg_temp.assert_true(value boolean, message text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF value IS DISTINCT FROM true THEN RAISE EXCEPTION 'assertion failed: %', message; END IF; END;
$$;
CREATE FUNCTION pg_temp.assert_sqlstate(statement text, expected text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE statement;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE = expected THEN RETURN; END IF;
    RAISE EXCEPTION 'expected SQLSTATE %, got %: %', expected, SQLSTATE, SQLERRM;
  END;
  RAISE EXCEPTION 'expected SQLSTATE %, statement succeeded: %', expected, statement;
END;
$$;
GRANT EXECUTE ON FUNCTION pg_temp.assert_true(boolean, text), pg_temp.assert_sqlstate(text, text)
  TO authenticated, service_role;

-- a1 is deleted; a2 is somebody else with the same things.
INSERT INTO public.app_users (id, workos_user_id) VALUES
  ('a1000000-0000-4000-8000-000000000001', 'user_a1000000000040008000000000000001'),
  ('a1000000-0000-4000-8000-000000000002', 'user_a1000000000040008000000000000002');
INSERT INTO public.projects (id, user_id, parent_id, name) VALUES
  ('a2000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', NULL, 'Top'),
  ('a2000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000001', 'Nested'),
  ('a2000000-0000-4000-8000-000000000003', 'a1000000-0000-4000-8000-000000000001', NULL, 'Half deleted'),
  ('a2000000-0000-4000-8000-000000000009', 'a1000000-0000-4000-8000-000000000002', NULL, 'Other');
INSERT INTO public.transcripts (id, user_id, project_id, title, engine, keep_filler_words, capture_source)
SELECT ('a3000000-0000-4000-8000-00000000000' || n)::uuid, 'a1000000-0000-4000-8000-000000000001',
  CASE n WHEN 1 THEN 'a2000000-0000-4000-8000-000000000002'::uuid WHEN 2 THEN 'a2000000-0000-4000-8000-000000000003'::uuid END,
  'T' || n, 'soniox', false, 'file'
FROM generate_series(1, 6) AS n;
INSERT INTO public.transcripts (id, user_id, project_id, title, engine, keep_filler_words, capture_source) VALUES
  ('a3000000-0000-4000-8000-000000000009', 'a1000000-0000-4000-8000-000000000002',
   'a2000000-0000-4000-8000-000000000009', 'Other', 'soniox', false, 'file');
INSERT INTO public.jobs (transcript_id, status, engine_request_id) VALUES
  ('a3000000-0000-4000-8000-000000000001', 'processing', 'account-smoke-1');
INSERT INTO public.failed_events (event_name, event_data, error_message, transcript_id) VALUES
  ('account-smoke', '{}', 'linked', 'a3000000-0000-4000-8000-000000000001'),
  ('account-smoke', '{"transcriptId":"a3000000-0000-4000-8000-000000000002"}', 'named', NULL),
  ('account-smoke', '{"transcriptId":"a3000000-0000-4000-8000-000000000009"}', 'other', NULL);
INSERT INTO public.organisations (id, user_id, name) VALUES
  ('a4000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', 'Org'),
  ('a4000000-0000-4000-8000-000000000009', 'a1000000-0000-4000-8000-000000000002', 'Other');
INSERT INTO public.people (user_id, name, organisation_id, preferred_color) VALUES
  ('a1000000-0000-4000-8000-000000000001', 'Person', 'a4000000-0000-4000-8000-000000000001', '#4F638C'),
  ('a1000000-0000-4000-8000-000000000002', 'Other', 'a4000000-0000-4000-8000-000000000009', '#4F638C');
INSERT INTO public.tags (user_id, name, color) VALUES
  ('a1000000-0000-4000-8000-000000000001', 'Tag', '#4F638C'),
  ('a1000000-0000-4000-8000-000000000002', 'Other', '#4F638C');
INSERT INTO storage.objects (bucket_id, name) VALUES
  ('media', 'a1000000-0000-4000-8000-000000000001/a3000000-0000-4000-8000-000000000001/a.mp3'),
  ('waveforms', 'a1000000-0000-4000-8000-000000000001/gone/waveform.json'),
  ('transcription-results', 'a1000000-0000-4000-8000-000000000001/gone/r.json'),
  ('media', 'a1000000-0000-4000-8000-000000000002/a3000000-0000-4000-8000-000000000009/b.mp3');
-- Its own delete was cut off.
UPDATE public.projects SET deleting_at = now() WHERE id = 'a2000000-0000-4000-8000-000000000003';

-- Nothing can be taken from an account that isn't marked.
SET LOCAL ROLE service_role;
SELECT pg_temp.assert_sqlstate($q$SELECT public.delete_account_rows('a1000000-0000-4000-8000-000000000001')$q$, 'AC001');
SELECT pg_temp.assert_sqlstate($q$SELECT public.account_files_to_delete('a1000000-0000-4000-8000-000000000001')$q$, 'AC001');
RESET ROLE;

-- The mark locks the person out, and only the server can set it.
SELECT set_config('request.jwt.claims',
  '{"sub":"user_a1000000000040008000000000000001","role":"authenticated"}', true) \g /dev/null
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_true((SELECT count(*) FROM public.transcripts) = 6, 'the account works before the mark');
SELECT pg_temp.assert_sqlstate($q$UPDATE public.app_users SET deleting_at = now()$q$, '42501');
SELECT pg_temp.assert_sqlstate($q$SELECT public.delete_account_rows('a1000000-0000-4000-8000-000000000001')$q$, '42501');
SELECT pg_temp.assert_sqlstate($q$SELECT public.account_files_to_delete('a1000000-0000-4000-8000-000000000001')$q$, '42501');
RESET ROLE;
SET LOCAL ROLE service_role;
UPDATE public.app_users SET deleting_at = now() WHERE id = 'a1000000-0000-4000-8000-000000000001';
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_true(public.current_user_id() IS NULL, 'a marked account is nobody');
SELECT pg_temp.assert_true((SELECT count(*) FROM public.transcripts) = 0, 'a marked account reads nothing');
SELECT pg_temp.assert_true((SELECT count(*) FROM storage.objects) = 0, 'nor its files');
SELECT pg_temp.assert_sqlstate(
  $q$INSERT INTO storage.objects (bucket_id, name) VALUES ('media', 'a1000000-0000-4000-8000-000000000001/x/late.mp3')$q$, '42501');
RESET ROLE;

SET LOCAL ROLE service_role;
SELECT pg_temp.assert_true(
  (SELECT cardinality(media_keys) = 1 AND cardinality(waveform_keys) = 1 AND cardinality(result_keys) = 1
   FROM public.account_files_to_delete('a1000000-0000-4000-8000-000000000001')),
  'its own files are listed, with or without a transcript, and no one else''s');
SELECT pg_temp.assert_true(NOT public.delete_account_rows('a1000000-0000-4000-8000-000000000001'), 'four of six transcripts');
SELECT pg_temp.assert_true(NOT public.delete_account_rows('a1000000-0000-4000-8000-000000000001'), 'the other two');
SELECT pg_temp.assert_true(public.delete_account_rows('a1000000-0000-4000-8000-000000000001'), 'then the rest');
SELECT pg_temp.assert_true(public.delete_account_rows('a1000000-0000-4000-8000-000000000001'), 'and it is safe to repeat');
RESET ROLE;

SELECT pg_temp.assert_true(
  (SELECT count(*) FROM public.transcripts WHERE user_id::text LIKE 'a1000000%') = 1
  AND (SELECT count(*) FROM public.projects WHERE user_id::text LIKE 'a1000000%') = 1
  AND (SELECT count(*) FROM public.people WHERE user_id::text LIKE 'a1000000%') = 1
  AND (SELECT count(*) FROM public.organisations WHERE user_id::text LIKE 'a1000000%') = 1
  AND (SELECT count(*) FROM public.tags WHERE user_id::text LIKE 'a1000000%') = 1,
  'only the other account''s rows are left');
SELECT pg_temp.assert_true(
  (SELECT array_agg(error_message) FROM public.failed_events WHERE event_name = 'account-smoke') = ARRAY['other'],
  'its records of failures went with it');
SELECT pg_temp.assert_true(
  EXISTS (SELECT 1 FROM public.engine_copies_to_delete WHERE request_id = 'account-smoke-1'),
  'its engine copies are queued');

-- The last step takes whatever landed since, a marked project included.
INSERT INTO public.projects (id, user_id, parent_id, name) VALUES
  ('a2000000-0000-4000-8000-000000000004', 'a1000000-0000-4000-8000-000000000001', NULL, 'Late'),
  ('a2000000-0000-4000-8000-000000000005', 'a1000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000004', 'Late child');
INSERT INTO public.transcripts (user_id, project_id, title, engine, keep_filler_words, capture_source) VALUES
  ('a1000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000005', 'Late', 'deepgram', true, 'file');
UPDATE public.projects SET deleting_at = now() WHERE user_id = 'a1000000-0000-4000-8000-000000000001';
SET LOCAL ROLE service_role;
DELETE FROM public.app_users WHERE id = 'a1000000-0000-4000-8000-000000000001';
RESET ROLE;
SELECT pg_temp.assert_true(
  NOT EXISTS (SELECT 1 FROM public.projects WHERE user_id = 'a1000000-0000-4000-8000-000000000001')
  AND NOT EXISTS (SELECT 1 FROM public.transcripts WHERE user_id = 'a1000000-0000-4000-8000-000000000001'),
  'the row takes the rest with it');

ROLLBACK;
SELECT 'account delete smoke test passed' AS result;
