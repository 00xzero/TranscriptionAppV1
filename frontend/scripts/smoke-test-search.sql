-- Behavioural coverage for search_transcripts and search_meeting_days, run
-- against the local Supabase database; all fixtures are rolled back:
--   docker exec -i supabase_db_transcription-app-local psql -U postgres -d postgres \
--     -v ON_ERROR_STOP=1 < frontend/scripts/smoke-test-search.sql

BEGIN;

CREATE FUNCTION pg_temp.assert_eq(actual anyelement, expected anyelement, message text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'assertion failed: %: got %, expected %', message, actual, expected; END IF; END;
$$;
CREATE FUNCTION pg_temp.assert_sqlstate(statement text, expected text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE statement;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE = expected THEN RETURN; END IF;
    RAISE EXCEPTION 'expected %, got %: % (%)', expected, SQLSTATE, SQLERRM, statement;
  END;
  RAISE EXCEPTION 'expected %, statement succeeded: %', expected, statement;
END;
$$;
CREATE FUNCTION pg_temp.word(w text, VARIADIC forms text[] DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('word', w, 'forms', to_jsonb(forms), 'unfinished', false) $$;
CREATE FUNCTION pg_temp.typing(w text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('word', w, 'forms', '[]'::jsonb, 'unfinished', true) $$;
CREATE FUNCTION pg_temp.find(terms jsonb, filters jsonb DEFAULT '{}', near boolean DEFAULT false) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.search_transcripts(CASE jsonb_typeof(terms) WHEN 'array' THEN terms ELSE jsonb_build_array(terms) END, filters, 'UTC', near) $$;
-- What was found, as the lines' texts in the order shown.
CREATE FUNCTION pg_temp.lines(result jsonb) RETURNS text LANGUAGE sql AS $$
  SELECT COALESCE(string_agg(l ->> 'text', ' | ' ORDER BY t.n, l.n), '')
  FROM jsonb_array_elements(result -> 'transcripts') WITH ORDINALITY AS t(value, n)
  CROSS JOIN LATERAL jsonb_array_elements(t.value -> 'lines') WITH ORDINALITY AS l(l, n) $$;
CREATE FUNCTION pg_temp.titles(result jsonb, field text DEFAULT 'transcripts') RETURNS text LANGUAGE sql AS $$
  SELECT COALESCE(string_agg(t ->> 'title', ' | ' ORDER BY n), '') FROM jsonb_array_elements(result -> field) WITH ORDINALITY AS x(t, n) $$;

-- ------------------------------------------------------------ privileges ----
SELECT pg_temp.assert_eq(
  (SELECT string_agg(p.proname, ',' ORDER BY p.proname) FROM pg_proc AS p
   WHERE p.pronamespace = 'public'::regnamespace AND (p.proname LIKE 'search\_%' OR p.proname = 'near_words')
     AND has_function_privilege('authenticated', p.oid, 'EXECUTE')),
  'search_meeting_days,search_transcripts', 'signed-in users call only the two search functions');
SELECT pg_temp.assert_eq(
  (SELECT string_agg(p.proname, ',' ORDER BY p.proname) FROM pg_proc AS p
   WHERE p.pronamespace = 'public'::regnamespace AND (p.proname LIKE 'search\_%' OR p.proname = 'near_words')
     AND has_function_privilege('service_role', p.oid, 'EXECUTE')),
  'search_text', 'the service role needs only what the index calls');

-- -------------------------------------------------------------- fixtures ----
INSERT INTO public.app_users (id, workos_user_id) VALUES
  ('11000000-0000-0000-0000-000000000001', 'user_11000000000000000000000000000001'),
  ('11000000-0000-0000-0000-000000000002', 'user_11000000000000000000000000000002');
INSERT INTO public.projects (id, user_id, parent_id, name) VALUES
  ('61000000-0000-0000-0000-000000000001', '11000000-0000-0000-0000-000000000001', null, 'Root'),
  ('61000000-0000-0000-0000-000000000002', '11000000-0000-0000-0000-000000000001', '61000000-0000-0000-0000-000000000001', 'Child'),
  ('61000000-0000-0000-0000-000000000009', '11000000-0000-0000-0000-000000000002', null, 'Foreign');
INSERT INTO public.organisations (id, user_id, name) VALUES
  ('a1000000-0000-0000-0000-000000000001', '11000000-0000-0000-0000-000000000001', 'Example Org'),
  ('a1000000-0000-0000-0000-000000000009', '11000000-0000-0000-0000-000000000002', 'Foreign Org');
INSERT INTO public.people (id, user_id, name, preferred_color, organisation_id) VALUES
  ('91000000-0000-0000-0000-000000000001', '11000000-0000-0000-0000-000000000001', 'Ada', '#0D9488', 'a1000000-0000-0000-0000-000000000001'),
  ('91000000-0000-0000-0000-000000000002', '11000000-0000-0000-0000-000000000001', 'Bea', '#C73E1D', null),
  ('91000000-0000-0000-0000-000000000009', '11000000-0000-0000-0000-000000000002', 'Foreign', '#4F638C', 'a1000000-0000-0000-0000-000000000009');
INSERT INTO public.tags (id, user_id, name, color) VALUES
  ('b1000000-0000-0000-0000-000000000001', '11000000-0000-0000-0000-000000000001', 'Urgent', '#0D9488');

-- T1 is in Child, tagged, and has a meeting date; T2 is in Root; T3 in no
-- project, with no one named; T4 is unfinished; T9 is another account's.
INSERT INTO public.transcripts (id, user_id, project_id, title, status, meeting_date, created_at) VALUES
  ('71000000-0000-0000-0000-000000000001', '11000000-0000-0000-0000-000000000001', '61000000-0000-0000-0000-000000000002', 'Pricing review', 'completed', '2026-05-06', '2026-09-01T10:00:00Z'),
  ('71000000-0000-0000-0000-000000000002', '11000000-0000-0000-0000-000000000001', '61000000-0000-0000-0000-000000000001', 'Zeppelin plans', 'completed', null, '2026-09-02T23:30:00Z'),
  ('71000000-0000-0000-0000-000000000003', '11000000-0000-0000-0000-000000000001', null, 'Weekly', 'completed', null, '2026-09-03T10:00:00Z'),
  ('71000000-0000-0000-0000-000000000004', '11000000-0000-0000-0000-000000000001', null, 'Unfinished kestrel', 'processing', null, '2026-09-04T10:00:00Z'),
  ('71000000-0000-0000-0000-000000000009', '11000000-0000-0000-0000-000000000002', '61000000-0000-0000-0000-000000000009', 'Foreign kestrel', 'completed', null, '2026-09-05T10:00:00Z');
INSERT INTO public.transcript_tags (transcript_id, tag_id, user_id) VALUES
  ('71000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-000000000001', '11000000-0000-0000-0000-000000000001');
-- T1: Ada, Bea and a voice nobody has named. T2: Ada, a speaker with a name of
-- their own there, and Bea, whose last line has been given to Ada.
INSERT INTO public.speakers (id, transcript_id, user_id, ordinal, person_id, custom_label) VALUES
  ('81000000-0000-0000-0000-000000000011', '71000000-0000-0000-0000-000000000001', '11000000-0000-0000-0000-000000000001', 1, '91000000-0000-0000-0000-000000000001', null),
  ('81000000-0000-0000-0000-000000000012', '71000000-0000-0000-0000-000000000001', '11000000-0000-0000-0000-000000000001', 2, '91000000-0000-0000-0000-000000000002', null),
  ('81000000-0000-0000-0000-000000000013', '71000000-0000-0000-0000-000000000001', '11000000-0000-0000-0000-000000000001', 3, null, null),
  ('81000000-0000-0000-0000-000000000021', '71000000-0000-0000-0000-000000000002', '11000000-0000-0000-0000-000000000001', 1, '91000000-0000-0000-0000-000000000001', null),
  ('81000000-0000-0000-0000-000000000022', '71000000-0000-0000-0000-000000000002', '11000000-0000-0000-0000-000000000001', 2, '91000000-0000-0000-0000-000000000002', null),
  ('81000000-0000-0000-0000-000000000023', '71000000-0000-0000-0000-000000000002', '11000000-0000-0000-0000-000000000001', 3, null, 'Chair'),
  ('81000000-0000-0000-0000-000000000031', '71000000-0000-0000-0000-000000000003', '11000000-0000-0000-0000-000000000001', 1, null, null);
INSERT INTO public.segments (id, transcript_id, user_id, speaker_id, start_ms, end_ms, text)
SELECT gen_random_uuid(), ('71000000-0000-0000-0000-00000000000' || t)::uuid,
  CASE t WHEN 9 THEN '11000000-0000-0000-0000-000000000002'::uuid ELSE '11000000-0000-0000-0000-000000000001'::uuid END,
  ('81000000-0000-0000-0000-0000000000' || speaker)::uuid, start_ms, start_ms + 1000, line
FROM (VALUES
  (1, 11, 0, 'We signed the kestrel contract.'),
  (1, 12, 2000, 'The budget for Q3/Q4 is 3.5 million.'),
  (1, 13, 4000, 'I don''t have the sign-off yet.'),
  (1, 11, 6000, 'Off the record, a sign would help.'),
  (2, 21, 0, 'Write to kestrel.com about the budget.'),
  (2, 23, 2000, 'The budget is agreed, says the chair.'),
  (3, 31, 0, 'Nobody is named here, but the budget is late.'),
  (3, null, 2000, 'An orphan budget line.'),
  (3, 31, 4000, '来期の予算を決めましょう。'),
  (3, null, 6000, 'Phase 1 is done.'),
  (3, null, 8000, 'Phase two is next.'),
  (3, null, 10000, 'Phase 20 is far off, says someone.'),
  (4, null, 0, 'An unfinished platypus.'),
  (9, null, 0, 'The foreign kestrel wants a walrus and a kestrol.'),
  (9, null, 2000, '決算の話。')
) AS v(t, speaker, start_ms, line);

SELECT set_config('request.jwt.claims', '{"sub":"user_11000000000000000000000000000001","role":"authenticated"}', true) \g /dev/null
-- Such a person speaks in none of this account's transcripts, so only here would it show.
SELECT pg_temp.assert_eq(
  (SELECT person_ids FROM public.search_filters('11000000-0000-0000-0000-000000000001', '{"organisation_ids":["a1000000-0000-0000-0000-000000000009"]}')),
  '{}'::uuid[], 'another account''s organisation brings none of its people');
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated;
SET LOCAL ROLE authenticated;

-- ------------------------------------------------------------------ words ----
SELECT pg_temp.assert_eq(pg_temp.lines(pg_temp.find(pg_temp.word('KESTREL'))),
  'Write to kestrel.com about the budget. | We signed the kestrel contract.', 'a word inside an address, another account''s left out, newest first');
SELECT pg_temp.assert_eq(pg_temp.lines(pg_temp.find(pg_temp.word('q3'))), 'The budget for Q3/Q4 is 3.5 million.', 'half of Q3/Q4');
SELECT pg_temp.assert_eq(pg_temp.lines(pg_temp.find(pg_temp.word('Q3/Q4'))), 'The budget for Q3/Q4 is 3.5 million.', 'all of Q3/Q4');
SELECT pg_temp.assert_eq(pg_temp.lines(pg_temp.find(pg_temp.word('3.5'))), 'The budget for Q3/Q4 is 3.5 million.', 'a decimal');
SELECT pg_temp.assert_eq(pg_temp.lines(pg_temp.find(pg_temp.word('don''t'))), 'I don''t have the sign-off yet.', 'an apostrophe');
SELECT pg_temp.assert_eq(pg_temp.lines(pg_temp.find(pg_temp.word('sign-off'))), 'I don''t have the sign-off yet.', 'a hyphen');
SELECT pg_temp.assert_eq(pg_temp.lines(pg_temp.find(jsonb_build_array(pg_temp.word('off'), pg_temp.word('sign')))),
  'I don''t have the sign-off yet. | Off the record, a sign would help.', 'any order, closest together first');
SELECT pg_temp.assert_eq(pg_temp.lines(pg_temp.find('{"phrase":"sign off"}')), 'I don''t have the sign-off yet.', 'a phrase keeps its order');
SELECT pg_temp.assert_eq(pg_temp.lines(pg_temp.find('{"phrase":"kestral"}', '{}', true)), '', 'a phrase is never respelt');
SELECT pg_temp.assert_eq(pg_temp.lines(pg_temp.find(jsonb_build_array(pg_temp.word('sign', 'signs', 'signed'), pg_temp.word('contract')))),
  'We signed the kestrel contract.', 'an ending');
SELECT pg_temp.assert_eq(pg_temp.lines(pg_temp.find(pg_temp.typing('contr'))), 'We signed the kestrel contract.', 'an unfinished word');
SELECT pg_temp.assert_eq(pg_temp.lines(pg_temp.find(pg_temp.word('contr'))), '', 'a finished one is not widened');
SELECT pg_temp.assert_eq(pg_temp.find(pg_temp.typing('sign')) ->> 'line_count', '2', 'nor is one that is itself a word');
SELECT pg_temp.assert_eq(pg_temp.lines(pg_temp.find(jsonb_build_array(pg_temp.word('contract'), pg_temp.word('–')))),
  'We signed the kestrel contract.', 'punctuation alone is ignored');
SELECT pg_temp.assert_eq(pg_temp.lines(pg_temp.find(pg_temp.word('–'))), '', 'and finds nothing by itself');
SELECT pg_temp.assert_eq(pg_temp.lines(pg_temp.find(jsonb_build_array(pg_temp.word('phase'), pg_temp.word('1', '1', 'one')))), 'Phase 1 is done.', 'a number of one digit');
SELECT pg_temp.assert_eq(pg_temp.lines(pg_temp.find(jsonb_build_array(pg_temp.word('phase'), pg_temp.word('2', '2', 'two')))), 'Phase two is next.', 'one written as a word, and never the start of a longer one');
SELECT pg_temp.assert_eq(pg_temp.lines(pg_temp.find('{"plain":"予算"}')), '来期の予算を決めましょう。', 'Japanese');
SELECT pg_temp.assert_eq(pg_temp.lines(pg_temp.find('[{"plain":"予算"},{"plain":"決算"}]')), '', 'every Japanese term is needed');
SELECT pg_temp.assert_eq((SELECT string_agg(t ->> 'found', ',') FROM jsonb_array_elements(pg_temp.find('[{"plain":"予算"},{"plain":"決算"}]') -> 'terms') AS t), 'true,false', 'and the one only another account said is not found');

-- -------------------------------------------------------------- spellings ----
SELECT pg_temp.assert_eq(pg_temp.find(pg_temp.word('kestral')) -> 'terms' -> 0 -> 'found', 'false', 'a typo is named as not found');
SELECT pg_temp.assert_eq(pg_temp.find(pg_temp.word('kestral'), '{}', true) -> 'terms' -> 0 -> 'words', '["kestrel"]', 'one letter wrong');
SELECT pg_temp.assert_eq(pg_temp.find(pg_temp.word('ketsrel'), '{}', true) ->> 'line_count', '2', 'two letters swapped');
SELECT pg_temp.assert_eq(pg_temp.find(pg_temp.word('ketsrle'), '{}', true) ->> 'line_count', '2', 'two swaps');
SELECT pg_temp.assert_eq(pg_temp.find(pg_temp.word('bugdet'), '{}', true) ->> 'line_count', '5', 'a swap is one edit in a short word');
SELECT pg_temp.assert_eq(pg_temp.find(pg_temp.word('bxdgxt'), '{}', true) ->> 'line_count', '0', 'two edits are too many for six letters');
SELECT pg_temp.assert_eq(pg_temp.find(pg_temp.word('singed'), '{}', true) -> 'terms' -> 0 -> 'words', '["sign", "signed"]', 'a spelling brings its endings');
SELECT pg_temp.assert_eq(pg_temp.find(pg_temp.word('kestrol'), '{}', true) -> 'terms' -> 0 -> 'words', '["kestrel"]', 'another account''s spelling is never offered');
SELECT pg_temp.assert_eq(pg_temp.find(pg_temp.word('wallrus'), '{}', true) -> 'terms' -> 0 -> 'found', 'false', 'nor its words');
SELECT pg_temp.assert_eq(pg_temp.find(pg_temp.word('platypis'), '{}', true) -> 'terms' -> 0 -> 'found', 'false', 'nor an unfinished transcript''s');
SELECT pg_temp.assert_eq(pg_temp.find(pg_temp.word('platypus')) ->> 'line_count', '0', 'an unfinished transcript is not searched');
SELECT pg_temp.assert_eq(pg_temp.find(pg_temp.word(repeat('a', 200)), '{}', true) ->> 'line_count', '0', 'a very long word is no error');

-- ----------------------------------------------------------------- titles ----
SELECT pg_temp.assert_eq(pg_temp.titles(pg_temp.find(pg_temp.word('zeppelin')), 'titles'), 'Zeppelin plans', 'a title word nobody said');
SELECT pg_temp.assert_eq(pg_temp.titles(pg_temp.find(pg_temp.typing('zepp')), 'titles'), 'Zeppelin plans', 'as it is typed');
SELECT pg_temp.assert_eq(pg_temp.titles(pg_temp.find(pg_temp.word('kestrel')), 'titles'), '', 'not another account''s, nor an unfinished one');
SELECT pg_temp.assert_eq(pg_temp.titles(pg_temp.find(pg_temp.word('plan', 'plans'), '{"person_ids":["91000000-0000-0000-0000-000000000001"]}'), 'titles'), 'Zeppelin plans', 'someone chosen speaks in it');
SELECT pg_temp.assert_eq(pg_temp.titles(pg_temp.find(pg_temp.word('plan', 'plans'), '{"person_ids":["91000000-0000-0000-0000-000000000002"]}'), 'titles'), '', 'a speaker whose last line was reassigned does not');

SELECT pg_temp.assert_eq(pg_temp.lines(pg_temp.find(pg_temp.word('one', 'one', '1'))), 'Phase 1 is done.', 'nor inside "someone"');
-- Filters that leave nothing say whether a title would match without them.
CREATE FUNCTION pg_temp.hidden(terms jsonb) RETURNS text LANGUAGE sql AS $$
  SELECT (r ->> 'line_count') || '/' || (r ->> 'transcript_count') || ' ' || (r ->> 'title_match')
  FROM (SELECT pg_temp.find(terms, '{"tag_ids":[]}') -> 'unfiltered' AS r) AS x $$;
SELECT pg_temp.assert_eq(pg_temp.hidden(pg_temp.word('zeppelin')), '0/0 true', 'a title word nobody said');
SELECT pg_temp.assert_eq(pg_temp.hidden('{"phrase":"pricing review"}'), '0/0 true', 'a phrase of one');
SELECT pg_temp.assert_eq(pg_temp.hidden(pg_temp.word('budget')), '5/3 false', 'said, and in no title');
SELECT pg_temp.assert_eq(pg_temp.hidden(pg_temp.word('foreign')), '0/0 false', 'not another account''s title');
SELECT pg_temp.assert_eq(pg_temp.hidden(pg_temp.word('unfinished')), '0/0 false', 'nor an unfinished one');
SELECT pg_temp.assert_eq(pg_temp.hidden(pg_temp.word('–')), '0/0 false', 'punctuation alone matches no title');
SELECT pg_temp.assert_eq(pg_temp.hidden('[]'), '0/3 false', 'nor do no words');

-- ---------------------------------------------------------------- filters ----
CREATE FUNCTION pg_temp.budget(filters jsonb) RETURNS text LANGUAGE sql AS $$
  SELECT (r ->> 'line_count') || '/' || (r ->> 'transcript_count') || ' ' || COALESCE(r ->> 'unnamed_line_count', '-') || ' ' || COALESCE(r -> 'unfiltered' ->> 'line_count', '-')
  FROM pg_temp.find(pg_temp.word('budget'), filters) AS r $$;
SELECT pg_temp.assert_eq(pg_temp.budget('{}'), '5/3 - -', 'no filter');
SELECT pg_temp.assert_eq(pg_temp.budget('{"project_id":"61000000-0000-0000-0000-000000000001"}'), '3/2 - -', 'a project and those inside it');
SELECT pg_temp.assert_eq(pg_temp.budget('{"project_id":"61000000-0000-0000-0000-000000000002"}'), '1/1 - -', 'the inner one alone');
SELECT pg_temp.assert_eq(pg_temp.budget('{"project_id":"61000000-0000-0000-0000-000000000009"}'), '0/0 - 5', 'another account''s project');
SELECT pg_temp.assert_eq(pg_temp.budget('{"tag_ids":["b1000000-0000-0000-0000-000000000001"]}'), '1/1 - -', 'a tag');
SELECT pg_temp.assert_eq(pg_temp.budget('{"tag_ids":[]}'), '0/0 - 5', 'an empty list matches nothing, and the total without it is given');
SELECT pg_temp.assert_eq(pg_temp.budget('{"person_ids":["91000000-0000-0000-0000-000000000001"]}'), '1/1 2 -', 'only the person''s own lines, with unnamed voices counted everywhere');
SELECT pg_temp.assert_eq(pg_temp.budget('{"person_ids":["91000000-0000-0000-0000-000000000001"],"include_unnamed":true}'), '3/2 2 -', 'unnamed voices included; a name given in one transcript is a name');
SELECT pg_temp.assert_eq(pg_temp.budget('{"organisation_ids":["a1000000-0000-0000-0000-000000000001"]}'), '1/1 2 -', 'an organisation is its people');
SELECT pg_temp.assert_eq(pg_temp.budget('{"organisation_ids":["a1000000-0000-0000-0000-000000000001"],"person_ids":["91000000-0000-0000-0000-000000000002"]}'), '2/2 2 -', 'or the people chosen');
SELECT pg_temp.assert_eq(pg_temp.budget('{"organisation_ids":["a1000000-0000-0000-0000-000000000009"]}'), '0/0 2 5', 'another account''s organisation');
SELECT pg_temp.assert_eq(pg_temp.budget('{"person_ids":[]}'), '0/0 2 5', 'nobody chosen is nobody');
SELECT pg_temp.assert_eq(pg_temp.budget('{"from":"2026-05-06","to":"2026-05-06"}'), '1/1 - -', 'the meeting date, both ends included');
SELECT pg_temp.assert_eq(pg_temp.budget('{"from":"2026-09-02","to":"2026-09-02"}'), '2/1 - -', 'or the day it was added');
SELECT pg_temp.assert_eq(
  public.search_transcripts(jsonb_build_array(pg_temp.word('budget')), '{"from":"2026-09-03","to":"2026-09-03"}', 'Asia/Tokyo') ->> 'line_count', '4', 'as the reader''s time zone has it');

SELECT pg_temp.assert_eq(pg_temp.find(pg_temp.word('platypus'), '{"person_ids":[]}') ->> 'unnamed_line_count', '0', 'a word nobody said has no unnamed lines either');

-- --------------------------------------------------------- lists and days ----
SELECT pg_temp.assert_eq(pg_temp.titles(pg_temp.find('[]')), 'Weekly | Zeppelin plans | Pricing review', 'no words: meetings, newest first');
SELECT pg_temp.assert_eq(pg_temp.titles(pg_temp.find('[]', '{"person_ids":["91000000-0000-0000-0000-000000000002"]}')), 'Pricing review', 'where the person chosen speaks');
SELECT pg_temp.assert_eq(pg_temp.titles(pg_temp.find('[]', '{"person_ids":[],"include_unnamed":true}')), 'Weekly | Pricing review', 'or a voice nobody has named');
SELECT pg_temp.assert_eq(pg_temp.find('[]', '{"tag_ids":[]}') -> 'unfiltered' ->> 'transcript_count', '3', 'the meetings there are without filters');
SELECT pg_temp.assert_eq(
  (SELECT string_agg((s ->> 'ordinal') || ':' || (s ->> 'talk_ms'), ' ') FROM jsonb_array_elements(pg_temp.find('[]', '{"tag_ids":["b1000000-0000-0000-0000-000000000001"]}') -> 'speakers') AS s),
  '1:2000 2:1000 3:1000', 'who spoke, in order, and for how long');
SELECT pg_temp.assert_eq(public.search_meeting_days('{"from":"2030-01-01"}', 'UTC'),
  '[{"day":"2026-05-06","count":1},{"day":"2026-09-02","count":1},{"day":"2026-09-03","count":1}]', 'days, ignoring the date filter');
SELECT pg_temp.assert_eq(public.search_meeting_days('{}', 'Asia/Tokyo'),
  '[{"day":"2026-05-06","count":1},{"day":"2026-09-03","count":2}]', 'days in the reader''s time zone');
SELECT pg_temp.assert_eq(public.search_meeting_days('{"person_ids":["91000000-0000-0000-0000-000000000002"]}', 'UTC'),
  '[{"day":"2026-05-06","count":1}]', 'days with the other filters');

-- --------------------------------------------------------------- refusals ----
SELECT pg_temp.assert_sqlstate(format('SELECT public.search_transcripts(%L, %L, %L)', '[]', '{}', zone), 'SP003')
FROM unnest(ARRAY['', ' ', 'Nowhere/Land', 'ABC5', NULL]) AS zone \g /dev/null
SELECT pg_temp.assert_sqlstate(format('SELECT public.search_transcripts(%L, %L, %L)', '[]', filters, 'UTC'), 'SP003')
FROM unnest(ARRAY['[]', '{"tags":[]}', '{"tag_ids":"x"}', '{"tag_ids":["x"]}', '{"tag_ids":[null]}', '{"from":"today"}', '{"project_id":null}', '{"from":"soon"}', '{"from":"2026-02-30"}', '{"include_unnamed":1}', NULL]) AS filters \g /dev/null
SELECT pg_temp.assert_sqlstate(format('SELECT public.search_transcripts(%L, %L, %L)', terms, '{}', 'UTC'), 'SP003')
FROM unnest(ARRAY['{}', '["x"]', '[{"word":""}]', '[{"word":"x"}]', '[{"other":"x"}]', '[{"plain":true}]', '[{"word":"x","forms":[true],"unfinished":false}]', NULL,
  (SELECT jsonb_agg(pg_temp.word('x', VARIADIC array_fill(repeat('a ', 100), ARRAY[40])))::text FROM generate_series(1, 12)),
  (SELECT jsonb_agg('{"phrase":"x"}'::jsonb)::text FROM generate_series(1, 13))]) AS terms \g /dev/null
SELECT pg_temp.assert_sqlstate('SELECT public.search_transcripts(''[]'', ''{}'', ''UTC'', false, -1)', 'SP003');
-- As many words as the longest search allowed can hold.
SELECT pg_temp.assert_eq(pg_temp.find((SELECT jsonb_agg(pg_temp.word('x', VARIADIC array_fill(repeat('a ', 90), ARRAY[4]))) FROM generate_series(1, 12))) ->> 'line_count', '0', 'the longest search allowed is no error');

-- ------------------------------------------------------------------ pages ----
RESET ROLE;
INSERT INTO public.transcripts (id, user_id, title, status, created_at)
SELECT md5('page-' || n)::uuid, '11000000-0000-0000-0000-000000000001', 'Page ' || n, 'completed', '2026-10-01T00:00:00Z'::timestamptz + make_interval(days => n)
FROM generate_series(1, 25) AS n;
INSERT INTO public.segments (transcript_id, user_id, start_ms, end_ms, text)
SELECT md5('page-' || n)::uuid, '11000000-0000-0000-0000-000000000001', i * 1000, i * 1000 + 500, 'Gazebo ' || i
FROM generate_series(1, 25) AS n, generate_series(1, CASE n WHEN 25 THEN 130 ELSE 1 END) AS i;
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_eq((r ->> 'line_count') || '/' || (r ->> 'transcript_count') || ' ' || jsonb_array_length(r -> 'transcripts')
  || ' ' || (r -> 'transcripts' -> 0 ->> 'line_count') || ' ' || jsonb_array_length(r -> 'transcripts' -> 0 -> 'lines'),
  '154/25 20 130 3', 'totals count everything; a page shows 20, and 3 lines of each') FROM pg_temp.find(pg_temp.word('gazebo')) AS r;
SELECT pg_temp.assert_eq((SELECT count(DISTINCT t ->> 'id') || '/' || count(*) FROM unnest(ARRAY[0, 20]) AS page,
  LATERAL jsonb_array_elements(public.search_transcripts(jsonb_build_array(pg_temp.word('gazebo')), '{}', 'UTC', false, page) -> 'transcripts') AS t),
  '25/25', 'two pages reach every transcript once');
SELECT pg_temp.assert_eq((SELECT count(DISTINCT l ->> 'id') || ' ' || (array_agg(l ->> 'text' ORDER BY page, n))[101] FROM unnest(ARRAY[0, 100]) AS page,
  LATERAL jsonb_array_elements(public.search_transcripts(jsonb_build_array(pg_temp.word('gazebo')), '{}', 'UTC', false, 0, md5('page-25')::uuid, page) -> 'transcripts' -> 0 -> 'lines') WITH ORDINALITY AS x(l, n)),
  '130 Gazebo 101', 'one meeting''s lines, in order, to the end');
SELECT pg_temp.assert_eq(jsonb_array_length(public.search_transcripts(jsonb_build_array(pg_temp.word('gazebo')), '{}', 'UTC', false, 20, md5('page-25')::uuid) -> 'transcripts'),
  1, 'whichever page of meetings it was on');
SELECT pg_temp.assert_eq(jsonb_array_length(public.search_transcripts(jsonb_build_array(pg_temp.word('kestrel')), '{}', 'UTC', false, 0, '71000000-0000-0000-0000-000000000009') -> 'transcripts'),
  0, 'another account''s meeting has none');
SELECT pg_temp.assert_eq(jsonb_array_length(public.search_transcripts('[]', '{}', 'UTC', false, 0, '71000000-0000-0000-0000-000000000001') -> 'transcripts'),
  0, 'nor has one meeting when nothing is looked for');

-- ------------------------------------------------------ a transcript's start ----
SELECT pg_temp.assert_eq(jsonb_array_length(r -> 'lines') || ' ' || (r -> 'lines' -> 0 ->> 'text') || ' ' || jsonb_array_length(r -> 'speakers'),
  '4 Gazebo 1 0', 'its first four lines, in order') FROM public.transcript_opening(md5('page-25')::uuid) AS r;
SELECT pg_temp.assert_eq(public.transcript_opening('71000000-0000-0000-0000-000000000009')::text,
  '{"lines": [], "speakers": []}', 'another account''s says nothing');
SELECT pg_temp.assert_eq(count(*) || ' ' || bool_and(public.transcript_opening(named.id) -> 'speakers' = named.speakers), '1 true', 'the same speakers a search names')
FROM (
  SELECT (sp ->> 'transcript_id')::uuid AS id, jsonb_agg(sp ORDER BY n) AS speakers
  FROM jsonb_array_elements(pg_temp.find('[]', '{"tag_ids":["b1000000-0000-0000-0000-000000000001"]}') -> 'speakers') WITH ORDINALITY AS x(sp, n)
  GROUP BY 1
) AS named;

-- ------------------------------------------------------- edits and deletes ----
SELECT public.set_segment_texts_guarded(jsonb_build_array(jsonb_build_object('segment_id', s.id, 'expected_text', s.text, 'text', 'An osprey instead.', 'expected_revision', s.revision)))
FROM public.segments AS s WHERE s.text = 'We signed the kestrel contract.' \g /dev/null
SELECT pg_temp.assert_eq((pg_temp.find(pg_temp.word('contract')) ->> 'line_count') || (pg_temp.find(pg_temp.word('osprey')) ->> 'line_count'), '01', 'an edit saved as the signed-in role is seen at once');
RESET ROLE;
DELETE FROM public.segments WHERE text = 'An osprey instead.';
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_eq(pg_temp.find(pg_temp.word('osprey')) ->> 'line_count', '0', 'so is a delete');
-- More different words than Postgres can index in one line.
SELECT public.set_segment_texts_guarded(jsonb_build_array(jsonb_build_object('segment_id', s.id, 'expected_text', s.text, 'expected_revision', s.revision,
  'text', (SELECT 'Heron ' || string_agg('word' || lpad(n::text, 12, '0'), ' ') FROM generate_series(1, 100000) AS n))))
FROM public.segments AS s WHERE s.text = 'An orphan budget line.' \g /dev/null
SELECT pg_temp.assert_eq(pg_temp.find(pg_temp.word('heron')) ->> 'line_count', '1', 'a line of any length can be saved, and its start found');
SELECT public.set_segment_texts_guarded(jsonb_build_array(jsonb_build_object('segment_id', s.id, 'expected_text', s.text, 'expected_revision', s.revision,
  'text', '+7.25 egrets' || repeat(' ', 99981) || 'bitterns')))
FROM public.segments AS s WHERE s.text LIKE 'Heron %' \g /dev/null
SELECT pg_temp.assert_eq(pg_temp.find(pg_temp.word('bittern')) ->> 'line_count', '0', 'nor is a word cut in two there taken for a whole one');
SELECT pg_temp.assert_eq(pg_temp.find(pg_temp.word('7.25')) ->> 'line_count', '1', 'a number after a plus');

-- -------------------------------------------------------------- signed out ----
SELECT set_config('request.jwt.claims', '{"role":"authenticated"}', true) \g /dev/null
SELECT pg_temp.assert_sqlstate('SELECT public.search_transcripts(''[]'', ''{}'', ''UTC'')', '42501');
SELECT pg_temp.assert_sqlstate('SELECT public.search_meeting_days(''{}'', ''UTC'')', '42501');

ROLLBACK;
