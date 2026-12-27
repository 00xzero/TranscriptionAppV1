-- Local-only behavioural coverage for engine_copies_to_delete: deleting a
-- transcript, its project or its account queues the copies its engine holds,
-- and only the server can reach the queue.
-- Run with psql -v ON_ERROR_STOP=1; all fixtures are rolled back.
BEGIN;

CREATE FUNCTION pg_temp.assert_true(value boolean, message text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF value IS DISTINCT FROM true THEN RAISE EXCEPTION 'assertion failed: %', message; END IF; END;
$$;
CREATE FUNCTION pg_temp.queued() RETURNS text[] LANGUAGE sql AS $$
  SELECT coalesce(array_agg(engine || ' ' || request_id ORDER BY request_id), '{}')
  FROM public.engine_copies_to_delete WHERE request_id LIKE 'smoke-%' OR request_id LIKE 'reused:%';
$$;

INSERT INTO public.app_users (id, workos_user_id) VALUES
  ('f1000000-0000-4000-8000-000000000001', 'user_f1000000000040008000000000000001');
INSERT INTO public.projects (id, user_id, name) VALUES
  ('f2000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'P');
INSERT INTO public.transcripts (id, user_id, project_id, title, engine, keep_filler_words, capture_source) VALUES
  ('f3000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', NULL, 'Soniox', 'soniox', false, 'file'),
  ('f3000000-0000-4000-8000-000000000002', 'f1000000-0000-4000-8000-000000000001',
   'f2000000-0000-4000-8000-000000000001', 'AssemblyAI', 'assemblyai', true, 'file'),
  ('f3000000-0000-4000-8000-000000000003', 'f1000000-0000-4000-8000-000000000001', NULL, 'Deepgram', 'deepgram', true, 'file'),
  ('f3000000-0000-4000-8000-000000000004', 'f1000000-0000-4000-8000-000000000001', NULL, 'Account', 'soniox', false, 'file'),
  ('f3000000-0000-4000-8000-000000000005', 'f1000000-0000-4000-8000-000000000001', NULL, 'ElevenLabs', 'elevenlabs', true, 'file'),
  ('f3000000-0000-4000-8000-000000000006', 'f1000000-0000-4000-8000-000000000001', NULL, 'Speechmatics', 'speechmatics', true, 'file');
INSERT INTO public.jobs (transcript_id, status, engine_request_id) VALUES
  ('f3000000-0000-4000-8000-000000000001', 'error', 'smoke-s1'),
  ('f3000000-0000-4000-8000-000000000001', 'error', 'reused:f4000000-0000-4000-8000-000000000001'),
  ('f3000000-0000-4000-8000-000000000001', 'error', NULL),
  ('f3000000-0000-4000-8000-000000000001', 'completed', 'smoke-s2'),
  ('f3000000-0000-4000-8000-000000000002', 'completed', 'smoke-a1'),
  ('f3000000-0000-4000-8000-000000000003', 'completed', 'smoke-d1'),
  ('f3000000-0000-4000-8000-000000000004', 'processing', 'smoke-s3'),
  ('f3000000-0000-4000-8000-000000000006', 'processing', 'smoke-m1');
INSERT INTO public.jobs (transcript_id, status, engine_request_id, engine_failure_id) VALUES
  ('f3000000-0000-4000-8000-000000000005', 'processing', 'smoke-e1', 'smoke-e1-failure');

SELECT pg_temp.assert_true(pg_temp.queued() = '{}', 'nothing is queued while the transcripts exist');

-- One is queued already, as a failed delete leaves it.
INSERT INTO public.engine_copies_to_delete (engine, request_id) VALUES ('soniox', 'smoke-s1');

-- As the person, who may not touch the queue themselves.
SELECT set_config('request.jwt.claims',
  '{"sub":"user_f1000000000040008000000000000001","role":"authenticated"}', true) \g /dev/null
SET LOCAL ROLE authenticated;
SELECT public.delete_transcript('f3000000-0000-4000-8000-000000000001');
SELECT public.delete_transcript('f3000000-0000-4000-8000-000000000003');
RESET ROLE;

SELECT pg_temp.assert_true(pg_temp.queued() = ARRAY['soniox smoke-s1', 'soniox smoke-s2'],
  'every request of the engine is queued once; reused ones, empty ones and Deepgram''s are not');

DELETE FROM public.transcripts WHERE project_id = 'f2000000-0000-4000-8000-000000000001';
DELETE FROM public.app_users WHERE id = 'f1000000-0000-4000-8000-000000000001';
SELECT pg_temp.assert_true(
  pg_temp.queued() = ARRAY['assemblyai smoke-a1', 'elevenlabs smoke-e1', 'speechmatics smoke-m1', 'soniox smoke-s1', 'soniox smoke-s2', 'soniox smoke-s3'],
  'a project''s transcripts and a whole account''s are queued too');

SELECT pg_temp.assert_true(
  NOT has_table_privilege('authenticated', 'public.engine_copies_to_delete', 'SELECT, INSERT, UPDATE, DELETE')
  AND NOT has_table_privilege('anon', 'public.engine_copies_to_delete', 'SELECT, INSERT, UPDATE, DELETE')
  AND has_table_privilege('service_role', 'public.engine_copies_to_delete', 'SELECT')
  AND has_table_privilege('service_role', 'public.engine_copies_to_delete', 'DELETE'),
  'only the server reaches the queue');
SELECT pg_temp.assert_true(
  NOT has_column_privilege('authenticated', 'public.transcripts', 'waveform_retries', 'INSERT, UPDATE'),
  'browsers cannot write waveform_retries');

ROLLBACK;
SELECT 'engine copies smoke test passed' AS result;
