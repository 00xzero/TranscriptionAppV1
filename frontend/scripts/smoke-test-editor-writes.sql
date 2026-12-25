-- Behavioural coverage for the editor's guarded writes that had none:
-- split_segment, rejoin_segments, update_transcript_title_guarded and
-- set_transcript_meeting_date. Each applies once, recognises its own replay, refuses a stale revision or title,
-- and refuses another account. (set_segment_texts_guarded is covered in
-- smoke-test-segment-save-guard.sql.) Run with psql -v ON_ERROR_STOP=1; all
-- fixtures are rolled back.
--
--   docker exec -i supabase_db_transcription-app-local psql -U postgres -d postgres -v ON_ERROR_STOP=1 < frontend/scripts/smoke-test-editor-writes.sql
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

-- Both text writers run as their owner: the browser has no direct UPDATE on
-- segment text or titles, so their own owner filters are what refuse others.
SELECT pg_temp.assert_true(
  (SELECT bool_and(prosecdef) FROM pg_proc WHERE oid IN (
    'public.set_segment_texts_guarded(jsonb)'::regprocedure,
    'public.update_transcript_title_guarded(uuid,text,text)'::regprocedure,
    'public.set_transcript_meeting_date(uuid,date,date)'::regprocedure)),
  'the guarded text, title and meeting date writes are definer functions'
);

-- -------------------------------------------------------------- fixtures ----
-- Account A owns one completed transcript with one four-word segment;
-- account B owns nothing.
INSERT INTO public.app_users (id, workos_user_id) VALUES
  ('e1000000-0000-4000-8000-00000000000a', 'user_e100000000004000800000000000000a'),
  ('e1000000-0000-4000-8000-00000000000b', 'user_e100000000004000800000000000000b');
INSERT INTO public.transcripts (id, user_id, title, status) VALUES
  ('e1100000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-00000000000a', 'Old', 'completed');
INSERT INTO public.segments (id, transcript_id, user_id, start_ms, end_ms, text) VALUES
  ('e1200000-0000-4000-8000-000000000001', 'e1100000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-00000000000a', 0, 2000,
   'One two three four.');
INSERT INTO public.words (id, segment_id, user_id, start_ms, end_ms, text, order_index) VALUES
  ('e1300000-0000-4000-8000-000000000001', 'e1200000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-00000000000a', 0, 400, 'One', 0),
  ('e1300000-0000-4000-8000-000000000002', 'e1200000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-00000000000a', 500, 900, 'two', 1),
  ('e1300000-0000-4000-8000-000000000003', 'e1200000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-00000000000a', 1000, 1400, 'three', 2),
  ('e1300000-0000-4000-8000-000000000004', 'e1200000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-00000000000a', 1500, 2000, 'four.', 3);

CREATE TEMP TABLE calls (name text PRIMARY KEY, statement text) ON COMMIT DROP;
GRANT SELECT ON calls TO authenticated;
INSERT INTO calls VALUES
  -- Split before "three" into a new segment ...02.
  ('split', $sql$SELECT count(*) FROM public.split_segment(
     'e1200000-0000-4000-8000-000000000001', 0, 'e1300000-0000-4000-8000-000000000003',
     'One two.', 'Three four.', 'e1200000-0000-4000-8000-000000000002',
     'One two three four.', NULL)$sql$),
  -- The same split from a stale read, with another new id.
  ('split stale', $sql$SELECT count(*) FROM public.split_segment(
     'e1200000-0000-4000-8000-000000000001', 0, 'e1300000-0000-4000-8000-000000000002',
     'One.', 'Two.', 'e1200000-0000-4000-8000-000000000003',
     'One two three four.', NULL)$sql$),
  -- Join ...02 back into ...01.
  ('rejoin', $sql$SELECT count(*) FROM public.rejoin_segments(
     'e1200000-0000-4000-8000-000000000001', 1, 'e1200000-0000-4000-8000-000000000002', 0,
     'e1300000-0000-4000-8000-000000000003', 'One two three four!',
     'One two.', 'Three four.', NULL, NULL)$sql$),
  -- The same join from a read before the split.
  ('rejoin stale', $sql$SELECT count(*) FROM public.rejoin_segments(
     'e1200000-0000-4000-8000-000000000001', 0, 'e1200000-0000-4000-8000-000000000002', 0,
     'e1300000-0000-4000-8000-000000000003', 'One two three four!',
     'One two three four.', 'Three four.', NULL, NULL)$sql$),
  ('title', $sql$SELECT count(*) FROM public.update_transcript_title_guarded(
     'e1100000-0000-4000-8000-000000000001', 'Old', 'New')$sql$),
  ('title stale', $sql$SELECT count(*) FROM public.update_transcript_title_guarded(
     'e1100000-0000-4000-8000-000000000001', 'Old', 'Other')$sql$),
  ('title by B', $sql$SELECT count(*) FROM public.update_transcript_title_guarded(
     'e1100000-0000-4000-8000-000000000001', 'New', 'Taken')$sql$),
  ('date', $sql$SELECT count(*) FROM public.set_transcript_meeting_date(
     'e1100000-0000-4000-8000-000000000001', NULL, '2026-05-06')$sql$),
  ('date stale', $sql$SELECT count(*) FROM public.set_transcript_meeting_date(
     'e1100000-0000-4000-8000-000000000001', NULL, '2026-05-07')$sql$),
  ('date too late', $sql$SELECT count(*) FROM public.set_transcript_meeting_date(
     'e1100000-0000-4000-8000-000000000001', '2026-05-06', (now() AT TIME ZONE 'UTC')::date + 2)$sql$),
  ('date cleared', $sql$SELECT count(*) FROM public.set_transcript_meeting_date(
     'e1100000-0000-4000-8000-000000000001', '2026-05-06', NULL)$sql$),
  ('date by B', $sql$SELECT count(*) FROM public.set_transcript_meeting_date(
     'e1100000-0000-4000-8000-000000000001', NULL, '2026-05-08')$sql$);

CREATE FUNCTION pg_temp.call(p_name text) RETURNS text LANGUAGE sql AS $$
  SELECT statement FROM calls WHERE name = p_name
$$;
GRANT EXECUTE ON FUNCTION pg_temp.call(text) TO authenticated;

-- What account A's transcript holds, in display order: id suffix, revision,
-- text, start-end, and the ids of its words. read_shape() sees only what the
-- caller may read, as the editor does; shape() sees everything.
CREATE FUNCTION pg_temp.read_shape() RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(
    right(sg.id::text, 2) || ' r' || sg.revision || ' ' || sg.text || ' ' || sg.start_ms || '-' || sg.end_ms
    || ' [' || coalesce((SELECT string_agg(right(w.id::text, 1), ',' ORDER BY w.order_index, w.id)
                         FROM public.words AS w WHERE w.segment_id = sg.id), '') || ']',
    ' | ' ORDER BY sg.start_ms, sg.id)
  FROM public.segments AS sg
  WHERE sg.transcript_id = 'e1100000-0000-4000-8000-000000000001'
$$;
CREATE FUNCTION pg_temp.shape() RETURNS text LANGUAGE sql SECURITY DEFINER AS $$ SELECT pg_temp.read_shape() $$;
GRANT EXECUTE ON FUNCTION pg_temp.read_shape(), pg_temp.shape() TO authenticated;

-- A segment's owner is its transcript's, and a word's is its segment's.
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO public.segments (transcript_id, user_id, start_ms, end_ms, text)
  VALUES ('e1100000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-00000000000b', 0, 1, 'x')$sql$, '23503');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO public.words (segment_id, user_id, start_ms, end_ms, text)
  VALUES ('e1200000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-00000000000b', 0, 1, 'x')$sql$, '23503');

-- ------------------------------------------------------------------ split ----
SET LOCAL request.jwt.claims = '{"sub":"user_e100000000004000800000000000000a","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $$ BEGIN EXECUTE pg_temp.call('split'); END $$;
SELECT pg_temp.assert_true(
  pg_temp.shape() = '01 r1 One two. 0-900 [1,2] | 02 r0 Three four. 1000-2000 [3,4]',
  'split moves the words from the split word on into the new segment: ' || pg_temp.shape()
);
SELECT pg_temp.assert_true(pg_temp.read_shape() = pg_temp.shape(), 'the owner reads both halves and their words');

DO $$ BEGIN EXECUTE pg_temp.call('split'); END $$;
SELECT pg_temp.assert_true(
  pg_temp.shape() = '01 r1 One two. 0-900 [1,2] | 02 r0 Three four. 1000-2000 [3,4]',
  'a replayed split answers as before and changes nothing'
);

SELECT pg_temp.assert_sqlstate(pg_temp.call('split stale'), 'SP002');

-- ----------------------------------------------------------------- rejoin ----
DO $$ BEGIN EXECUTE pg_temp.call('rejoin'); END $$;
SELECT pg_temp.assert_true(
  pg_temp.shape() = '01 r2 One two three four! 0-2000 [1,2,3,4]',
  'rejoin moves the words back and removes the second segment: ' || pg_temp.shape()
);
SELECT pg_temp.assert_true(pg_temp.read_shape() = pg_temp.shape(), 'the owner reads the joined segment and its words');

DO $$ BEGIN EXECUTE pg_temp.call('rejoin'); END $$;
SELECT pg_temp.assert_true(
  pg_temp.shape() = '01 r2 One two three four! 0-2000 [1,2,3,4]',
  'a replayed rejoin answers as before and changes nothing'
);

SELECT pg_temp.assert_sqlstate(pg_temp.call('rejoin stale'), 'SP002');

-- ------------------------------------------------------------------ title ----
DO $$ BEGIN EXECUTE pg_temp.call('title'); END $$;
DO $$ BEGIN EXECUTE pg_temp.call('title'); END $$;
SELECT pg_temp.assert_true(
  (SELECT title = 'New' FROM public.transcripts WHERE id = 'e1100000-0000-4000-8000-000000000001'),
  'the title changes, and a replay that finds the new title passes'
);
SELECT pg_temp.assert_sqlstate(pg_temp.call('title stale'), 'SP002');

-- ----------------------------------------------------------- meeting date ----
DO $$ BEGIN EXECUTE pg_temp.call('date'); END $$;
DO $$ BEGIN EXECUTE pg_temp.call('date'); END $$;
SELECT pg_temp.assert_sqlstate(pg_temp.call('date stale'), 'SP002');
SELECT pg_temp.assert_sqlstate(pg_temp.call('date too late'), '23514');
SELECT pg_temp.assert_true(
  (SELECT meeting_date = '2026-05-06' FROM public.transcripts WHERE id = 'e1100000-0000-4000-8000-000000000001'),
  'the date changes, a replay passes, and a stale or future one changes nothing'
);
DO $$ BEGIN EXECUTE pg_temp.call('date cleared'); END $$;
SELECT pg_temp.assert_true(
  (SELECT meeting_date IS NULL FROM public.transcripts WHERE id = 'e1100000-0000-4000-8000-000000000001'),
  'the date goes back to the day the transcript was added'
);
RESET ROLE;

-- ---------------------------------------------------------- other account ----
-- Re-split so there is something to rejoin, then account B tries all three.
SET LOCAL ROLE authenticated;
SELECT count(*) FROM public.split_segment(
  'e1200000-0000-4000-8000-000000000001', 2, 'e1300000-0000-4000-8000-000000000003',
  'One two.', 'Three four.', 'e1200000-0000-4000-8000-000000000004',
  'One two three four!', NULL);
RESET ROLE;

-- --------------------------------------------------------------- snapshot ----
-- The editor's reload: segments and speakers together, each in order.
INSERT INTO public.speakers (id, transcript_id, user_id, ordinal, custom_label) VALUES
  ('e1400000-0000-4000-8000-000000000001', 'e1100000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-00000000000a', 2, 'Guest'),
  ('e1400000-0000-4000-8000-000000000002', 'e1100000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-00000000000a', 1, 'Host');
UPDATE public.segments SET speaker_id = 'e1400000-0000-4000-8000-000000000001'
WHERE id = 'e1200000-0000-4000-8000-000000000004';
CREATE FUNCTION pg_temp.snapshot() RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.get_editor_segment_snapshot('e1100000-0000-4000-8000-000000000001')
$$;
GRANT EXECUTE ON FUNCTION pg_temp.snapshot() TO authenticated;
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_true(
  jsonb_path_query_array(pg_temp.snapshot(), '$.segments[*].speaker_id') = '[null, "e1400000-0000-4000-8000-000000000001"]'
  AND jsonb_path_query_array(pg_temp.snapshot(), '$.speakers[*].custom_label') = '["Host", "Guest"]',
  'the snapshot holds every speaker its segments name'
);
SELECT pg_temp.assert_true(
  public.get_editor_segment_snapshot('e1100000-0000-4000-8000-0000000000ff') IS NULL,
  'the snapshot of a transcript that is not there is null'
);
RESET ROLE;

SET LOCAL request.jwt.claims = '{"sub":"user_e100000000004000800000000000000b","role":"authenticated"}';
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_sqlstate($sql$SELECT count(*) FROM public.split_segment(
  'e1200000-0000-4000-8000-000000000001', 3, 'e1300000-0000-4000-8000-000000000002',
  'One.', 'Two.', 'e1200000-0000-4000-8000-000000000005', 'One two.', NULL)$sql$, 'SP001');
SELECT pg_temp.assert_sqlstate($sql$SELECT count(*) FROM public.rejoin_segments(
  'e1200000-0000-4000-8000-000000000001', 3, 'e1200000-0000-4000-8000-000000000004', 0,
  'e1300000-0000-4000-8000-000000000003', 'Joined.', 'One two.', 'Three four.', NULL, NULL)$sql$, 'SP001');
SELECT pg_temp.assert_sqlstate(pg_temp.call('title by B'), 'SP002');
SELECT pg_temp.assert_sqlstate(pg_temp.call('date by B'), 'SP002');
SELECT pg_temp.assert_sqlstate($sql$SELECT count(*) FROM public.set_segment_texts_guarded(jsonb_build_array(
  jsonb_build_object('segment_id', 'e1200000-0000-4000-8000-000000000001', 'expected_revision', 3,
                     'expected_text', 'One two.', 'text', 'Taken.')))$sql$, 'SP002');
SELECT pg_temp.assert_true(
  (SELECT count(*) = 0 FROM public.segments) AND (SELECT count(*) = 0 FROM public.words),
  'another account reads no segment and no word'
);
SELECT pg_temp.assert_true(pg_temp.snapshot() IS NULL, 'another account gets no snapshot');
RESET ROLE;

SELECT pg_temp.assert_true(
  pg_temp.shape() = '01 r3 One two. 0-900 [1,2] | 04 r0 Three four. 1000-2000 [3,4]'
  AND (SELECT title = 'New' AND meeting_date IS NULL FROM public.transcripts WHERE id = 'e1100000-0000-4000-8000-000000000001'),
  'another account changes nothing: ' || pg_temp.shape()
);

SELECT 'editor writes smoke test passed' AS result;

ROLLBACK;
