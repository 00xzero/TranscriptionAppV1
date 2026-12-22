-- Scale data for measuring how the data layer behaves as a library grows.
-- LOCAL DATABASES ONLY: refuses to run where it finds an account it didn't make.
--
-- Two accounts with made-up WorkOS ids nobody can sign in as:
--   heavy (user_5eed_heavy): `transcripts` completed transcripts of 250
--     segments x 20 words (hosted's density), two speakers each, linked
--     across ~100 people in 10 organisations;
--     plus `long` 10-hour transcripts (5,000 segments x 30 words) in one
--     project, "Big project".
--   light (user_5eed_light): 3 transcripts of the same shape.
-- Incremental: it adds only what is missing, so 3, then 100, then 300 grows
-- one library step by step. The opened transcript is always heavy #1.
--
--   docker exec -i <db container> psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     -v transcripts=300 -v long=0 < frontend/scripts/seed-scale-account.sql
--
-- Remove both accounts and everything they own:
--   DELETE FROM public.app_users WHERE workos_user_id LIKE 'user_5eed_%';
\if :{?transcripts}
\else
  \set transcripts 300
\endif
\if :{?long}
\else
  \set long 0
\endif

BEGIN;

SELECT set_config('seed.transcripts', :'transcripts', true),
       set_config('seed.long', :'long', true) \g /dev/null

CREATE TEMP TABLE new_transcripts (id uuid PRIMARY KEY, n integer) ON COMMIT DROP;

-- Adds the missing transcripts n = 1..p_count of one kind for one account,
-- each with two speakers linked to people, p_segments segments of 7.2 s and
-- p_words words per segment. Ids are derived from (kind, account, n), so a
-- rerun finds what it made.
CREATE FUNCTION pg_temp.seed_transcripts(
  p_user uuid, p_count integer, p_segments integer, p_words integer,
  p_people integer, p_project uuid, p_kind text
) RETURNS void LANGUAGE sql AS $fn$
  TRUNCATE new_transcripts;

  INSERT INTO new_transcripts
  SELECT md5(p_kind || '-' || p_user || '-' || n)::uuid, n
  FROM generate_series(1, p_count) AS n
  WHERE NOT EXISTS (
    SELECT 1 FROM public.transcripts t WHERE t.id = md5(p_kind || '-' || p_user || '-' || n)::uuid
  );

  INSERT INTO public.transcripts (id, user_id, title, status, duration_seconds, project_id, created_at)
  SELECT id, p_user, initcap(p_kind) || ' transcript ' || n, 'completed',
         p_segments * 72 / 10, p_project, now() - make_interval(mins => n)
  FROM new_transcripts;

  INSERT INTO public.speakers (id, transcript_id, user_id, ordinal, person_id)
  SELECT md5(nt.id || '-speaker-' || k)::uuid, nt.id, p_user, k,
         md5('person-' || p_user || '-' || (1 + (nt.n * 2 + k) % p_people))::uuid
  FROM new_transcripts nt CROSS JOIN generate_series(0, 1) AS k;

  INSERT INTO public.segments (id, transcript_id, user_id, speaker_id, start_ms, end_ms, text)
  SELECT md5(nt.id || '-' || i)::uuid, nt.id, p_user, md5(nt.id || '-speaker-' || (i % 2))::uuid,
         i * 7200, i * 7200 + 7000,
         (SELECT string_agg('word' || w, ' ') FROM generate_series(1, p_words) AS w) || '.'
  FROM new_transcripts nt CROSS JOIN generate_series(0, p_segments - 1) AS i;

  INSERT INTO public.words (segment_id, user_id, start_ms, end_ms, text, punctuated_text, order_index)
  SELECT md5(nt.id || '-' || i)::uuid, p_user,
         i * 7200 + w * (7000 / p_words), i * 7200 + (w + 1) * (7000 / p_words) - 50,
         'word' || (w + 1), 'word' || (w + 1), w
  FROM new_transcripts nt
  CROSS JOIN generate_series(0, p_segments - 1) AS i
  CROSS JOIN generate_series(0, p_words - 1) AS w;
$fn$;

DO $$
DECLARE
  v_heavy uuid := '5eed0000-0000-4000-8000-00000000000a';
  v_light uuid := '5eed0000-0000-4000-8000-00000000000b';
  v_target integer := current_setting('seed.transcripts')::integer;
  v_long integer := current_setting('seed.long')::integer;
  v_project uuid := '5eed0000-0000-4000-8000-0000000000b1';
  v_colors text[] := public.speaker_palette();
BEGIN
  IF EXISTS (SELECT 1 FROM public.app_users WHERE workos_user_id NOT LIKE 'user_5eed_%')
     AND current_setting('seed.allow_other_accounts', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'this database has other accounts; seed-scale-account.sql is for throwaway local stacks'
      USING HINT = 'SET seed.allow_other_accounts = on to seed anyway (never on hosted).';
  END IF;

  INSERT INTO public.app_users (id, workos_user_id) VALUES
    (v_heavy, 'user_5eed_heavy'), (v_light, 'user_5eed_light')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.organisations (id, user_id, name)
  SELECT md5('organisation-' || a.id || '-' || n)::uuid, a.id, 'Organisation ' || n
  FROM (VALUES (v_heavy, 10), (v_light, 1)) AS a(id, organisations)
  CROSS JOIN LATERAL generate_series(1, a.organisations) AS n
  ON CONFLICT (id) DO NOTHING;

  -- ~100 people for the heavy account, 3 for the light one.
  INSERT INTO public.people (id, user_id, name, preferred_color, organisation_id)
  SELECT md5('person-' || a.id || '-' || n)::uuid, a.id, 'Person ' || n,
         v_colors[1 + n % array_length(v_colors, 1)],
         md5('organisation-' || a.id || '-' || (1 + n % CASE a.id WHEN v_heavy THEN 10 ELSE 1 END))::uuid
  FROM (VALUES (v_heavy, 100), (v_light, 3)) AS a(id, people)
  CROSS JOIN LATERAL generate_series(1, a.people) AS n
  ON CONFLICT (id) DO UPDATE SET organisation_id = EXCLUDED.organisation_id;

  -- Normal transcripts: heavy up to the target, light always 3.
  PERFORM pg_temp.seed_transcripts(v_heavy, v_target, 250, 20, 100, NULL, 'normal');
  PERFORM pg_temp.seed_transcripts(v_light, 3, 250, 20, 3, NULL, 'normal');

  -- Long transcripts in one project.
  IF v_long > 0 THEN
    INSERT INTO public.projects (id, user_id, name) VALUES (v_project, v_heavy, 'Big project')
    ON CONFLICT (id) DO NOTHING;
    PERFORM pg_temp.seed_transcripts(v_heavy, v_long, 5000, 30, 100, v_project, 'long');
  END IF;
END;
$$;

COMMIT;

SELECT a.workos_user_id,
       (SELECT count(*) FROM public.transcripts t WHERE t.user_id = a.id) AS transcripts,
       (SELECT count(*) FROM public.segments s JOIN public.transcripts t ON t.id = s.transcript_id
        WHERE t.user_id = a.id) AS segments,
       (SELECT count(*) FROM public.people p WHERE p.user_id = a.id) AS people
FROM public.app_users a WHERE a.workos_user_id LIKE 'user_5eed_%' ORDER BY 1;
