-- Times the reads and deletes that grow with an account, as the heavy seed
-- account (scripts/seed-scale-account.sql) under the authenticated role and
-- its RLS: median of 10 runs each, then the words query's plan with buffers.
-- Deletes run once inside a block that is rolled back, under the 8 s timeout
-- Supabase gives the authenticated role; a project delete times one batch of
-- it, a request of its own in the app. Saving a 10-hour
-- transcript runs as the service role with no timeout, to see how long it
-- takes. LOCAL DATABASES ONLY; changes nothing.
--
--   docker exec -i <db container> psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < frontend/scripts/measure-data-layer.sql
\set QUIET on
BEGIN;
SET LOCAL client_min_messages = warning;

CREATE FUNCTION pg_temp.median_ms(p_sql text, p_runs integer DEFAULT 10)
RETURNS numeric LANGUAGE plpgsql AS $$
DECLARE
  v_times numeric[] := '{}';
  v_start timestamptz;
BEGIN
  EXECUTE p_sql;  -- warm-up, not counted
  FOR i IN 1..p_runs LOOP
    v_start := clock_timestamp();
    EXECUTE p_sql;
    v_times := v_times || (extract(epoch FROM clock_timestamp() - v_start) * 1000)::numeric;
  END LOOP;
  RETURN round((SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY t) FROM unnest(v_times) AS t)::numeric, 1);
END;
$$;

-- Runs p_setup (untimed) then p_sql once, and rolls both back; returns
-- p_sql's time, or the error it hit.
CREATE FUNCTION pg_temp.once_rolled_back_ms(p_setup text, p_sql text)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  v_start timestamptz;
  v_ms numeric;
BEGIN
  BEGIN
    IF p_setup IS NOT NULL THEN EXECUTE p_setup; END IF;
    v_start := clock_timestamp();
    EXECUTE p_sql;
    v_ms := round((extract(epoch FROM clock_timestamp() - v_start) * 1000)::numeric, 1);
    RAISE EXCEPTION USING ERRCODE = 'ZZ999', MESSAGE = v_ms::text;
  EXCEPTION
    WHEN SQLSTATE 'ZZ999' THEN RETURN SQLERRM || ' ms';
    WHEN query_canceled OR OTHERS THEN
      RETURN 'failed after ' || round((extract(epoch FROM clock_timestamp() - v_start) * 1000)::numeric, 1)
             || ' ms: ' || SQLSTATE || ' ' || SQLERRM;
  END;
END;
$$;
GRANT EXECUTE ON FUNCTION pg_temp.median_ms(text, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION pg_temp.once_rolled_back_ms(text, text) TO authenticated, service_role;

-- What there is to measure.
SELECT 'heavy account: ' || count(*) FILTER (WHERE t.project_id IS NULL) || ' transcripts, '
       || count(*) FILTER (WHERE t.project_id IS NOT NULL) || ' long ones in a project; '
       || (SELECT count(*) FROM public.segments s JOIN public.transcripts x ON x.id = s.transcript_id
           WHERE x.user_id = '5eed0000-0000-4000-8000-00000000000a') || ' segments' AS library
FROM public.transcripts t WHERE t.user_id = '5eed0000-0000-4000-8000-00000000000a';

-- A 10-hour transcript (5,000 segments x 30 words, four speakers) as
-- buildRpcPayload sends it, for a transcript with a running job.
INSERT INTO public.transcripts (id, user_id, title, status)
SELECT '5eed0000-0000-4000-8000-0000000000c1', id, 'Saving', 'processing'
FROM public.app_users WHERE id = '5eed0000-0000-4000-8000-00000000000a';
INSERT INTO public.jobs (id, transcript_id, type, status) VALUES
  ('5eed0000-0000-4000-8000-0000000000c2', '5eed0000-0000-4000-8000-0000000000c1', 'transcription', 'processing');
CREATE TEMP TABLE save_payload AS
SELECT jsonb_build_object(
  'speakers', '[{"num": 0}, {"num": 1}, {"num": 2}, {"num": 3}]'::jsonb,
  'segments', (SELECT jsonb_agg(jsonb_build_object(
    'id', md5('saving-' || i)::uuid, 'speaker_num', i % 4, 'start_ms', i * 7200, 'end_ms', i * 7200 + 7000,
    'text', w.text, 'is_filler', false, 'algo_version', 'scale', 'words', w.words) ORDER BY i)
  FROM generate_series(0, 4999) AS i
  CROSS JOIN LATERAL (
    SELECT string_agg('word' || n, ' ' ORDER BY n) AS text, jsonb_agg(jsonb_build_object(
      'start_ms', i * 7200 + n * 230, 'end_ms', i * 7200 + n * 230 + 200, 'text', 'word' || n,
      'confidence', 0.98, 'order_index', n, 'speaker', i % 4, 'speaker_confidence', 0.9,
      'punctuated_text', 'word' || n, 'paragraph_index', i / 5, 'sentence_end', n = 29) ORDER BY n) AS words
    FROM generate_series(0, 29) AS n
  ) AS w)) AS payload;
GRANT SELECT ON save_payload TO service_role;

SET LOCAL request.jwt.claims = '{"sub":"user_5eed_heavy","role":"authenticated"}';
SET LOCAL ROLE authenticated;
SET LOCAL statement_timeout = '8s';

CREATE TEMP TABLE subject AS
SELECT md5('normal-5eed0000-0000-4000-8000-00000000000a-1')::uuid AS transcript_id,
       md5('long-5eed0000-0000-4000-8000-00000000000a-1')::uuid AS long_transcript_id,
       '5eed0000-0000-4000-8000-0000000000b1'::uuid AS project_id;

-- The editor's words read as PostgREST builds it for
-- segments?select=id,revision,words(id,start_ms,end_ms,text,punctuated_text,order_index)
-- (first page of 1,000 segments); it joins on every column of the foreign key.
\set words_query 'SELECT s.id, s.revision, coalesce(w.words, ''[]''::json) FROM public.segments s LEFT JOIN LATERAL (SELECT json_agg(json_build_object(''id'', x.id, ''start_ms'', x.start_ms, ''end_ms'', x.end_ms, ''text'', x.text, ''punctuated_text'', x.punctuated_text, ''order_index'', x.order_index)) AS words FROM public.words x WHERE x.segment_id = s.id AND x.user_id = s.user_id) w ON true WHERE s.transcript_id = md5(''normal-5eed0000-0000-4000-8000-00000000000a-1'')::uuid ORDER BY s.start_ms, s.id LIMIT 1000'

-- One statement per measure: the timeout applies to each on its own.
\pset tuples_only on
SELECT 'editor words (250 segments):  ' || pg_temp.median_ms(:'words_query') || ' ms';
SELECT 'editor_people_context:        ' || pg_temp.median_ms(format(
  'SELECT public.editor_people_context(%L)', (SELECT transcript_id FROM subject))) || ' ms';
SELECT 'people_directory:             ' || pg_temp.median_ms('SELECT public.people_directory()') || ' ms';
SELECT 'Library list (first page):    ' || pg_temp.median_ms(
  'SELECT id, project_id, title, status, duration_seconds, created_at, updated_at
   FROM public.transcripts ORDER BY created_at DESC, id LIMIT 1000') || ' ms';
SELECT 'delete_transcript (10-hour):  ' ||
  CASE WHEN EXISTS (SELECT 1 FROM public.transcripts WHERE id = (SELECT long_transcript_id FROM subject))
       THEN pg_temp.once_rolled_back_ms(NULL, format('SELECT public.delete_transcript(%L)',
              (SELECT long_transcript_id FROM subject)))
       ELSE 'no long transcripts seeded' END;
-- The API gives this function its own limit, 55 s, instead of the role's. The
-- time here is for warm data: run it right after restarting the database for
-- what a real delete takes, several times as long.
SET LOCAL statement_timeout = '55s';
SELECT 'delete_project_transcripts (one batch, ' ||
  (SELECT least(count(*), 4) FROM public.transcripts WHERE project_id = (SELECT project_id FROM subject))
  || ' 10-hour transcripts): ' ||
  CASE WHEN EXISTS (SELECT 1 FROM public.projects WHERE id = (SELECT project_id FROM subject))
       THEN pg_temp.once_rolled_back_ms(
              format('SELECT public.begin_project_delete(%L)', (SELECT project_id FROM subject)),
              format('SELECT public.delete_project_transcripts(%1$L,
                 ARRAY(SELECT id FROM public.transcripts WHERE project_id = %1$L ORDER BY id LIMIT 4))',
              (SELECT project_id FROM subject)))
       ELSE 'no project seeded' END;
SET LOCAL statement_timeout = '8s';

-- The speaker faces on a project's page. The seed's normal transcripts are in
-- no project, so they are moved into one, which the ROLLBACK undoes.
INSERT INTO public.projects (id, user_id, name)
VALUES ('5eed0000-0000-4000-8000-0000000000b9', '5eed0000-0000-4000-8000-00000000000a', 'Faces');
UPDATE public.transcripts SET project_id = '5eed0000-0000-4000-8000-0000000000b9' WHERE project_id IS NULL AND status = 'completed';
SELECT 'project_speaker_summaries (' ||
  (SELECT count(*) FROM public.transcripts WHERE project_id = '5eed0000-0000-4000-8000-0000000000b9') || ' transcripts): ' ||
  pg_temp.median_ms($$SELECT * FROM public.project_speaker_summaries(
    ARRAY['5eed0000-0000-4000-8000-0000000000b9']::uuid[], true, 4)$$) || ' ms';

RESET ROLE;
SET LOCAL ROLE service_role;
SET LOCAL statement_timeout = 0;
\set save_sql 'SELECT public.save_transcript_segments(''5eed0000-0000-4000-8000-0000000000c1'', ''5eed0000-0000-4000-8000-0000000000c2'', payload) FROM save_payload'
SELECT 'save a 10-hour transcript:    ' || pg_temp.once_rolled_back_ms(NULL, :'save_sql')
       || ' (payload ' || (SELECT pg_size_pretty(length(payload::text)::bigint) FROM save_payload) || ')';
SELECT 'save it again (a retry):      ' || pg_temp.once_rolled_back_ms(:'save_sql', :'save_sql');
RESET ROLE;
SET LOCAL ROLE authenticated;
\pset tuples_only off

\echo
\echo 'Words query plan:'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, SUMMARY ON) :words_query;

ROLLBACK;
