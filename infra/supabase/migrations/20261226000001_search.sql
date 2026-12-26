-- Search across everything said in a person's finished transcripts.
--
-- Row security keeps Postgres off the word index (@@ is not leakproof), so the
-- two callable functions run as their owner and check the account themselves:
-- every read below starts from the caller's own completed transcripts. The
-- helpers take the account as an argument, so nobody may call them.
CREATE EXTENSION IF NOT EXISTS btree_gin WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS fuzzystrmatch WITH SCHEMA extensions;

-- Postgres keeps "Q3/Q4", "sign-off" and "kestrel.com" as single words. This
-- makes them separate ones, and leaves "3.5" and "don't" alone. Lines and
-- searches both go through it, so they always split alike. Only a line's first
-- 100,000 letters are split: Postgres refuses to index more than 1 MB of
-- words, and the line could no longer be saved. The index stores what this
-- answers: a change to it must rebuild segments_search_idx.
CREATE FUNCTION public.search_text(p_text text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
  AS $$
  -- Most lines need nothing done, and looking is far quicker than replacing.
  -- No FROM here: with one, Postgres calls this for each line instead of inlining it.
  SELECT CASE
    WHEN p_text ~ '[-+/\\_@<>&‐‑–—]|\.[[:alpha:]]' OR pg_catalog.octet_length(p_text) > 100000
    THEN pg_catalog.regexp_replace(
      pg_catalog.translate(
        -- Cut between words, so that half of one is never taken for a whole one.
        CASE WHEN pg_catalog.length(p_text) > 100000
          THEN pg_catalog.regexp_replace(pg_catalog.left(p_text, 100000), '\S+$', '') ELSE p_text END,
        '-+/\_@<>&‐‑–—', '             '),
      '([[:alpha:]])\.(?=[[:alpha:]])', '\1 ', 'g')
    ELSE p_text END
$$;

-- Building it blocks writes to segments; hosted stops a statement after 2 minutes.
-- Not SET LOCAL: the CLI runs a migration outside a transaction, where that does nothing.
SET statement_timeout = '10min';
CREATE INDEX segments_search_idx ON public.segments
  USING gin (user_id, pg_catalog.to_tsvector('pg_catalog.simple'::regconfig, public.search_text(text)));
RESET statement_timeout;

-- An index's function runs with the rights of whoever writes the row. The
-- browser writes segments only through functions of ours; this role writes them itself.
REVOKE ALL ON FUNCTION public.search_text(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.search_text(text) TO service_role;

-- The filters, checked. A key left out is no filter (NULL); an empty list
-- matches nothing. People and organisations are one filter: the people chosen
-- and the current people of the organisations chosen.
CREATE FUNCTION public.search_filters(
  p_user uuid, p_filters jsonb,
  OUT project_ids uuid[], OUT tag_ids uuid[], OUT person_ids uuid[],
  OUT from_day date, OUT to_day date, OUT include_unnamed boolean
) LANGUAGE plpgsql STABLE
  SET search_path = ''
  AS $$
DECLARE
  v_key text;
  v_organisations uuid[];
BEGIN
  IF p_filters IS NULL OR jsonb_typeof(p_filters) <> 'object' THEN
    RAISE EXCEPTION 'filters must be an object' USING ERRCODE = 'SP003';
  END IF;
  FOR v_key IN SELECT jsonb_object_keys(p_filters) LOOP
    IF v_key IN ('tag_ids', 'person_ids', 'organisation_ids') THEN
      IF jsonb_typeof(p_filters -> v_key) <> 'array' OR jsonb_array_length(p_filters -> v_key) > 200 THEN
        RAISE EXCEPTION '% must be a list of at most 200', v_key USING ERRCODE = 'SP003';
      END IF;
      IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_filters -> v_key) AS v WHERE jsonb_typeof(v) <> 'string') THEN
        RAISE EXCEPTION '% must be a list of ids', v_key USING ERRCODE = 'SP003';
      END IF;
    ELSIF v_key IN ('project_id', 'from', 'to') THEN
      IF jsonb_typeof(p_filters -> v_key) <> 'string' THEN
        RAISE EXCEPTION '% must be text', v_key USING ERRCODE = 'SP003';
      END IF;
      -- Postgres would also take "today", in the server's time zone.
      IF v_key <> 'project_id' AND p_filters ->> v_key !~ '^\d{4}-\d{2}-\d{2}$' THEN
        RAISE EXCEPTION '% must be a day', v_key USING ERRCODE = 'SP003';
      END IF;
    ELSIF v_key = 'include_unnamed' THEN
      IF jsonb_typeof(p_filters -> v_key) <> 'boolean' THEN
        RAISE EXCEPTION 'include_unnamed must be true or false' USING ERRCODE = 'SP003';
      END IF;
    ELSE
      RAISE EXCEPTION 'unknown filter' USING ERRCODE = 'SP003';
    END IF;
  END LOOP;

  BEGIN
    IF p_filters ? 'project_id' THEN
      project_ids := public.project_branch_ids(p_user, (p_filters ->> 'project_id')::uuid);
    END IF;
    IF p_filters ? 'tag_ids' THEN
      tag_ids := ARRAY(SELECT v::uuid FROM jsonb_array_elements_text(p_filters -> 'tag_ids') AS v);
    END IF;
    IF p_filters ?| ARRAY['person_ids', 'organisation_ids'] THEN
      v_organisations := ARRAY(SELECT v::uuid FROM jsonb_array_elements_text(p_filters -> 'organisation_ids') AS v);
      person_ids := ARRAY(
        SELECT v::uuid FROM jsonb_array_elements_text(p_filters -> 'person_ids') AS v
        UNION
        SELECT p.id FROM public.people AS p WHERE p.user_id = p_user AND p.organisation_id = ANY (v_organisations));
    END IF;
    from_day := (p_filters ->> 'from')::date;
    to_day := (p_filters ->> 'to')::date;
  EXCEPTION WHEN data_exception THEN
    RAISE EXCEPTION 'a filter could not be read' USING ERRCODE = 'SP003';
  END;
  include_unnamed := COALESCE((p_filters ->> 'include_unnamed')::boolean, false);
END;
$$;

-- Days and order need the reader's time zone wherever a transcript has no
-- meeting date. Names only: Postgres would also take "ABC5" for five hours west.
CREATE FUNCTION public.search_check_time_zone(p_time_zone text) RETURNS void
  LANGUAGE plpgsql STABLE
  SET search_path = ''
  AS $$
BEGIN
  IF p_time_zone IS NULL OR p_time_zone !~ '^[A-Za-z_]+(/[A-Za-z0-9_+-]+)*$' THEN
    RAISE EXCEPTION 'unknown time zone' USING ERRCODE = 'SP003';
  END IF;
  PERFORM now() AT TIME ZONE p_time_zone;
EXCEPTION WHEN invalid_parameter_value THEN
  RAISE EXCEPTION 'unknown time zone' USING ERRCODE = 'SP003';
END;
$$;

-- The account's finished transcripts passing the project, tag and date filters.
CREATE FUNCTION public.search_scope(
  p_user uuid, p_time_zone text, p_projects uuid[], p_tags uuid[], p_from date, p_to date
) RETURNS TABLE (id uuid, title text, meeting_date date, created_at timestamptz, duration_seconds integer, day date)
  LANGUAGE sql STABLE
  AS $$
  SELECT t.id, t.title, t.meeting_date, t.created_at, t.duration_seconds, d.day
  FROM public.transcripts AS t
  CROSS JOIN LATERAL (SELECT COALESCE(t.meeting_date, (t.created_at AT TIME ZONE p_time_zone)::date) AS day) AS d
  WHERE t.user_id = p_user AND t.status = 'completed'
    AND (p_projects IS NULL OR t.project_id = ANY (p_projects))
    AND (p_tags IS NULL OR EXISTS (
      SELECT 1 FROM public.transcript_tags AS tt WHERE tt.transcript_id = t.id AND tt.tag_id = ANY (p_tags)))
    AND (p_from IS NULL OR d.day >= p_from)
    AND (p_to IS NULL OR d.day <= p_to)
$$;

-- Those of them where someone chosen has a line: for titles, lists of meetings
-- and the calendar, which show no line of their own.
CREATE FUNCTION public.search_meetings(
  p_user uuid, p_time_zone text, p_projects uuid[], p_tags uuid[], p_from date, p_to date,
  p_people uuid[], p_unnamed boolean
) RETURNS TABLE (id uuid, title text, meeting_date date, created_at timestamptz, duration_seconds integer, day date)
  LANGUAGE sql STABLE
  AS $$
  SELECT t.*
  FROM public.search_scope(p_user, p_time_zone, p_projects, p_tags, p_from, p_to) AS t
  WHERE p_people IS NULL OR EXISTS (
    SELECT 1 FROM public.segments AS s
    LEFT JOIN public.speakers AS sp ON sp.id = s.speaker_id
    WHERE s.transcript_id = t.id
      AND (sp.person_id = ANY (p_people)
        OR (p_unnamed AND sp.person_id IS NULL AND sp.custom_label IS NULL)))
$$;

-- The lines matching a search, whoever spoke them: `said` marks those passing
-- the people filter, `unnamed` those of a voice nobody has named. Lines with
-- Japanese in the search are compared as plain text, since it has no spaces.
-- Ranking puts words close together first. It reads every line again, so it is
-- done only when there are two or more to be close.
CREATE FUNCTION public.search_lines(
  p_user uuid, p_time_zone text, p_projects uuid[], p_tags uuid[], p_from date, p_to date,
  p_people uuid[], p_unnamed boolean, p_query tsquery, p_plain text[], p_ranked boolean
) RETURNS TABLE (id uuid, transcript_id uuid, start_ms integer, day date, created_at timestamptz,
                 rank real, said boolean, unnamed boolean)
  LANGUAGE sql STABLE
  AS $$
  SELECT s.id, s.transcript_id, s.start_ms, t.day, t.created_at,
    CASE WHEN p_ranked
      THEN pg_catalog.ts_rank_cd(pg_catalog.to_tsvector('pg_catalog.simple'::regconfig, public.search_text(s.text)), p_query)
      ELSE 0::real END,
    p_people IS NULL OR COALESCE(sp.person_id = ANY (p_people), false)
      OR (p_unnamed AND sp.person_id IS NULL AND sp.custom_label IS NULL),
    sp.person_id IS NULL AND sp.custom_label IS NULL
  FROM public.search_scope(p_user, p_time_zone, p_projects, p_tags, p_from, p_to) AS t
  JOIN public.segments AS s ON s.transcript_id = t.id
  LEFT JOIN public.speakers AS sp ON sp.id = s.speaker_id
  WHERE s.user_id = p_user
    AND (p_query IS NULL
      OR pg_catalog.to_tsvector('pg_catalog.simple'::regconfig, public.search_text(s.text)) @@ p_query)
    AND (p_plain IS NULL OR NOT EXISTS (
      SELECT 1 FROM unnest(p_plain) AS w WHERE strpos(lower(s.text), w) = 0))
$$;

-- Whether anything in the account says this, whatever the filters.
CREATE FUNCTION public.search_said(p_user uuid, p_query tsquery) RETURNS boolean
  LANGUAGE sql STABLE
  AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.segments AS s
    JOIN public.transcripts AS t ON t.id = s.transcript_id
    WHERE s.user_id = p_user AND t.user_id = p_user AND t.status = 'completed'
      AND pg_catalog.to_tsvector('pg_catalog.simple'::regconfig, public.search_text(s.text)) @@ p_query)
$$;

-- Whether a title matches a search. Without words or Japanese in the search, every title does.
CREATE FUNCTION public.search_title_matches(p_title text, p_query tsquery, p_plain text[]) RETURNS boolean
  LANGUAGE sql STABLE
  AS $$
  SELECT p_title IS NOT NULL
    AND (p_query IS NULL
      OR pg_catalog.to_tsvector('pg_catalog.simple'::regconfig, public.search_text(p_title)) @@ p_query)
    AND (p_plain IS NULL OR NOT EXISTS (
      SELECT 1 FROM unnest(p_plain) AS w WHERE strpos(lower(p_title), w) = 0))
$$;

-- What is left of a word without its simple English ending, to tell that
-- "kestrels" goes with "kestrel".
CREATE FUNCTION public.search_stem(p_word text) RETURNS text
  LANGUAGE sql IMMUTABLE
  AS $$
  SELECT CASE WHEN length(stem) < 3 THEN p_word
    ELSE regexp_replace(regexp_replace(stem, '(.)\1$', '\1'), 'i$', 'y') END
  FROM (SELECT regexp_replace(p_word, '(ing|ed|es|s|e)$', '') AS stem) AS s
$$;

-- The closest spellings of a word among those said, with their endings: one
-- edit for 4 to 6 letters, two for 7 or more, none for shorter ones. Swapping
-- two neighbours is one edit, which levenshtein counts as two, so each swap of
-- the word is compared as well. levenshtein refuses more than 255 letters.
CREATE FUNCTION public.near_words(p_word text, p_words text[]) RETURNS text[]
  LANGUAGE sql STABLE
  AS $$
  WITH allowed AS (
    SELECT CASE WHEN length(p_word) BETWEEN 4 AND 6 THEN 1 WHEN length(p_word) BETWEEN 7 AND 60 THEN 2 ELSE 0 END AS edits
  ), swapped AS (
    SELECT DISTINCT overlay(p_word PLACING reverse(substr(p_word, i, 2)) FROM i FOR 2) AS word
    FROM generate_series(1, length(p_word) - 1) AS i
  ), twice AS (
    SELECT DISTINCT overlay(s.word PLACING reverse(substr(s.word, i, 2)) FROM i FOR 2) AS word
    FROM swapped AS s CROSS JOIN generate_series(1, length(p_word) - 1) AS i
  ), close AS (
    SELECT c.word, c.position, LEAST(
      extensions.levenshtein_less_equal(p_word, c.word, 2),
      1 + (SELECT min(extensions.levenshtein_less_equal(s.word, c.word, 1)) FROM swapped AS s),
      CASE WHEN c.word IN (SELECT t.word FROM twice AS t) THEN 2 END) AS edits
    FROM allowed AS a
    CROSS JOIN unnest(p_words) WITH ORDINALITY AS c(word, position)
    WHERE a.edits > 0
      AND CASE WHEN length(c.word) BETWEEN length(p_word) - a.edits AND length(p_word) + a.edits
        -- A swap and an edit are three to levenshtein; only two swaps are four.
        THEN extensions.levenshtein_less_equal(p_word, c.word, 3) <= 3 OR c.word IN (SELECT t.word FROM twice AS t) END
  ), closest AS (
    SELECT c.word FROM close AS c, allowed AS a
    WHERE c.edits <= a.edits AND c.edits = (SELECT min(edits) FROM close)
    ORDER BY c.position LIMIT 10
  )
  SELECT ARRAY(
    SELECT w FROM unnest(p_words) WITH ORDINALITY AS u(w, position)
    WHERE w IN (SELECT word FROM closest)
      OR public.search_stem(w) IN (SELECT public.search_stem(word) FROM closest)
    ORDER BY position LIMIT 40)
$$;

-- What the search's terms mean, and the queries they make. A term is one of
--   {"word": "sign", "forms": ["sign", "signs", ...], "unfinished": true}
--   {"phrase": "sign off"}   exactly these words, in this order
--   {"plain": "予算"}         Japanese
-- Meaning is settled over the whole account, so a filter never changes it: a
-- word's own forms; else, for one still being typed, words that start with it;
-- else, if asked, the closest spellings. `line_query` is NULL without words.
CREATE FUNCTION public.search_terms(
  p_user uuid, p_terms jsonb, p_near boolean,
  OUT meanings jsonb, OUT line_query tsquery, OUT title_query tsquery, OUT plain text[], OUT missing boolean, OUT ranked boolean
) LANGUAGE plpgsql STABLE
  SET search_path = ''
  AS $$
DECLARE
  v_term jsonb;
  v_word text;
  v_forms text[];
  v_kind text;
  v_exact tsquery;
  v_prefix tsquery;
  v_line tsquery;
  v_title tsquery;
  v_words text[];
  v_near text[];
  v_found boolean;
BEGIN
  meanings := '[]';
  missing := false;
  ranked := false;
  IF p_terms IS NULL OR jsonb_typeof(p_terms) <> 'array' OR jsonb_array_length(p_terms) > 12 THEN
    RAISE EXCEPTION 'terms must be a list of at most 12' USING ERRCODE = 'SP003';
  END IF;
  -- Postgres can't hold a query of more than 32,768 words. The 200 letters the
  -- dialog takes come to less than half of this, endings included.
  IF length(p_terms::text) > 10000 THEN
    RAISE EXCEPTION 'the search is too long' USING ERRCODE = 'SP003';
  END IF;

  FOR v_term IN SELECT * FROM jsonb_array_elements(p_terms) LOOP
    v_kind := CASE WHEN jsonb_typeof(v_term) <> 'object' THEN NULL
      WHEN v_term ? 'word' THEN 'word' WHEN v_term ? 'phrase' THEN 'phrase' WHEN v_term ? 'plain' THEN 'plain' END;
    v_word := v_term ->> v_kind;
    IF v_word IS NULL OR jsonb_typeof(v_term -> v_kind) <> 'string' OR btrim(v_word) = '' OR length(v_word) > 200 THEN
      RAISE EXCEPTION 'a term could not be read' USING ERRCODE = 'SP003';
    END IF;

    IF v_kind = 'plain' THEN
      plain := plain || lower(v_word);
      v_found := EXISTS (
        SELECT 1 FROM public.segments AS s
        JOIN public.transcripts AS t ON t.id = s.transcript_id
        WHERE s.user_id = p_user AND t.user_id = p_user AND t.status = 'completed'
          AND strpos(lower(s.text), lower(v_word)) > 0);
      missing := missing OR NOT v_found;
      meanings := meanings || jsonb_build_array(jsonb_build_object('plain', v_word, 'found', v_found));
      CONTINUE;
    END IF;

    v_exact := pg_catalog.phraseto_tsquery('pg_catalog.simple', public.search_text(v_word));
    -- Punctuation alone says nothing, so it asks for nothing.
    IF numnode(v_exact) = 0 THEN
      meanings := meanings || jsonb_build_array(jsonb_build_object(v_kind, v_word, 'found', true));
      CONTINUE;
    END IF;
    IF v_kind = 'phrase' THEN
      v_found := public.search_said(p_user, v_exact);
      v_line := v_exact;
      v_title := v_exact;
      meanings := meanings || jsonb_build_array(jsonb_build_object('phrase', v_word, 'found', v_found));
    ELSE
      IF jsonb_typeof(v_term -> 'forms') IS DISTINCT FROM 'array' OR jsonb_array_length(v_term -> 'forms') > 40
        OR jsonb_typeof(v_term -> 'unfinished') IS DISTINCT FROM 'boolean' THEN
        RAISE EXCEPTION 'a word needs its forms' USING ERRCODE = 'SP003';
      END IF;
      IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_term -> 'forms') AS f WHERE jsonb_typeof(f) <> 'string') THEN
        RAISE EXCEPTION 'forms must be words' USING ERRCODE = 'SP003';
      END IF;
      v_forms := ARRAY(SELECT left(f, 200) FROM jsonb_array_elements_text(v_term -> 'forms') AS f);
      SELECT v_exact || COALESCE(
        (SELECT string_agg('(' || q::text || ')', ' | ')
         FROM (SELECT pg_catalog.phraseto_tsquery('pg_catalog.simple', public.search_text(f)) AS q FROM unnest(v_forms) AS f) AS forms
         WHERE numnode(q) > 0)::tsquery, v_exact) INTO v_exact;
      v_prefix := CASE WHEN (v_term ->> 'unfinished')::boolean
        THEN (pg_catalog.phraseto_tsquery('pg_catalog.simple', public.search_text(v_word))::text || ':*')::tsquery END;

      v_title := v_exact || COALESCE(v_prefix, v_exact);
      v_line := v_exact;
      v_found := public.search_said(p_user, v_exact);
      IF v_found THEN
        meanings := meanings || jsonb_build_array(jsonb_build_object(
          'word', v_word, 'found', true, 'words', to_jsonb(v_forms || v_word)));
      ELSIF v_prefix IS NOT NULL AND public.search_said(p_user, v_prefix) THEN
        v_found := true;
        v_line := v_prefix;
        meanings := meanings || jsonb_build_array(jsonb_build_object('word', v_word, 'found', true, 'prefix', v_word));
      ELSE
        v_near := '{}';
        IF p_near AND lower(v_word) ~ '^[[:alpha:]]{4,60}$' THEN
          -- The words said, commonest first, read once however many terms need
          -- them. ts_stat runs its own query, so the owner is checked inside it.
          v_words := COALESCE(v_words, ARRAY(
            SELECT word FROM pg_catalog.ts_stat($q$
              SELECT pg_catalog.to_tsvector('pg_catalog.simple'::regconfig, public.search_text(s.text))
              FROM public.segments AS s JOIN public.transcripts AS t ON t.id = s.transcript_id
              WHERE s.user_id = (SELECT public.current_user_id()) AND t.user_id = (SELECT public.current_user_id())
                AND t.status = 'completed'$q$)
            WHERE word ~ '^[[:alpha:]]{3,63}$'
            ORDER BY ndoc DESC, word COLLATE "C"));
          v_near := public.near_words(lower(v_word), v_words);
        END IF;
        v_found := cardinality(v_near) > 0;
        IF v_found THEN
          v_line := (SELECT string_agg(quote_literal(w), ' | ') FROM unnest(v_near) AS w)::tsquery;
          v_title := v_title || v_line;
          meanings := meanings || jsonb_build_array(jsonb_build_object(
            'word', v_word, 'found', true, 'spelled', true, 'words', to_jsonb(v_near)));
        ELSE
          meanings := meanings || jsonb_build_array(jsonb_build_object('word', v_word, 'found', false));
        END IF;
      END IF;
    END IF;

    missing := missing OR NOT v_found;
    ranked := line_query IS NOT NULL;
    line_query := CASE WHEN line_query IS NULL THEN v_line ELSE line_query && v_line END;
    title_query := CASE WHEN title_query IS NULL THEN v_title ELSE title_query && v_title END;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.search_filters(uuid, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.search_check_time_zone(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.search_scope(uuid, text, uuid[], uuid[], date, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.search_meetings(uuid, text, uuid[], uuid[], date, date, uuid[], boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.search_lines(uuid, text, uuid[], uuid[], date, date, uuid[], boolean, tsquery, text[], boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.search_said(uuid, tsquery) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.search_title_matches(text, tsquery, text[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.search_stem(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.near_words(text, text[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.search_terms(uuid, jsonb, boolean) FROM PUBLIC;

-- Searches the caller's finished transcripts.
--   No terms: the meetings passing the filters, newest first.
--   Terms: the transcripts with a matching line, best line first, each with its
--     best three; and up to five titles that match.
--   A transcript id: that meeting's matching lines in order, 100 at a time.
-- p_near allows the closest spellings of a word found nowhere, which reads
-- every word said, so the browser asks for it only once typing has stopped.
CREATE FUNCTION public.search_transcripts(
  p_terms jsonb, p_filters jsonb, p_time_zone text, p_near boolean DEFAULT false,
  p_transcript_offset integer DEFAULT 0, p_transcript_id uuid DEFAULT NULL, p_line_offset integer DEFAULT 0
) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = ''
  -- The plan depends on the words and filters, so one made for others won't do.
  SET plan_cache_mode = force_custom_plan
  SET jit = off
  AS $$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
  v_filters record;
  v_terms record;
  v_result jsonb;
  v_titles jsonb := '[]';
  v_page uuid[];
  v_unfiltered jsonb;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;
  IF p_near IS NULL OR p_transcript_offset IS NULL OR p_transcript_offset NOT BETWEEN 0 AND 1000000
    OR p_line_offset IS NULL OR p_line_offset NOT BETWEEN 0 AND 1000000 THEN
    RAISE EXCEPTION 'invalid page' USING ERRCODE = 'SP003';
  END IF;
  PERFORM public.search_check_time_zone(p_time_zone);
  SELECT * INTO v_filters FROM public.search_filters(v_user, p_filters);
  SELECT * INTO v_terms FROM public.search_terms(v_user, p_terms, p_near);

  IF jsonb_array_length(p_terms) = 0 AND p_transcript_id IS NULL THEN
    WITH meetings AS MATERIALIZED (
      SELECT * FROM public.search_meetings(v_user, p_time_zone, v_filters.project_ids, v_filters.tag_ids,
        v_filters.from_day, v_filters.to_day, v_filters.person_ids, v_filters.include_unnamed)
    ), page AS (
      SELECT * FROM meetings ORDER BY day DESC, created_at DESC, id OFFSET p_transcript_offset LIMIT 20
    )
    SELECT jsonb_build_object(
        'line_count', 0, 'transcript_count', (SELECT count(*) FROM meetings), 'unnamed_line_count', NULL,
        'transcripts', COALESCE(jsonb_agg(jsonb_build_object(
          'id', id, 'title', title, 'meeting_date', meeting_date, 'created_at', created_at,
          'duration_seconds', duration_seconds, 'line_count', 0, 'lines', '[]'::jsonb)
          ORDER BY day DESC, created_at DESC, id), '[]')),
      COALESCE(array_agg(id), '{}')
    INTO v_result, v_page FROM page;
  ELSIF v_terms.missing OR (v_terms.line_query IS NULL AND v_terms.plain IS NULL) THEN
    v_result := jsonb_build_object('line_count', 0, 'transcript_count', 0,
      'unnamed_line_count', CASE WHEN v_filters.person_ids IS NOT NULL THEN 0 END, 'transcripts', '[]'::jsonb);
    v_page := '{}';
  ELSE
    WITH hits AS MATERIALIZED (
      SELECT * FROM public.search_lines(v_user, p_time_zone, v_filters.project_ids, v_filters.tag_ids,
        v_filters.from_day, v_filters.to_day, v_filters.person_ids, v_filters.include_unnamed,
        v_terms.line_query, v_terms.plain, v_terms.ranked) AS l
      WHERE p_transcript_id IS NULL OR l.transcript_id = p_transcript_id
    ), found AS MATERIALIZED (
      SELECT transcript_id, day, created_at, count(*) AS line_count, max(rank) AS best
      FROM hits WHERE said GROUP BY transcript_id, day, created_at
    ), page AS MATERIALIZED (
      SELECT *, row_number() OVER (ORDER BY best DESC, day DESC, created_at DESC, transcript_id) AS place
      FROM found ORDER BY place OFFSET CASE WHEN p_transcript_id IS NULL THEN p_transcript_offset ELSE 0 END LIMIT 20
    ), ranked AS (
      SELECT h.id, h.transcript_id, CASE WHEN p_transcript_id IS NULL
        THEN row_number() OVER (PARTITION BY h.transcript_id ORDER BY h.rank DESC, h.start_ms, h.id)
        ELSE row_number() OVER (ORDER BY h.start_ms, h.id) END AS place
      FROM hits AS h JOIN page AS p ON p.transcript_id = h.transcript_id WHERE h.said
    ), lines AS (
      SELECT r.transcript_id, jsonb_agg(jsonb_build_object(
        'id', s.id, 'start_ms', s.start_ms, 'speaker_id', s.speaker_id, 'text', s.text) ORDER BY r.place) AS lines
      FROM ranked AS r JOIN public.segments AS s ON s.id = r.id
      WHERE CASE WHEN p_transcript_id IS NULL THEN r.place <= 3
        ELSE r.place > p_line_offset AND r.place <= p_line_offset + 100 END
      GROUP BY r.transcript_id
    )
    SELECT jsonb_build_object(
        'line_count', (SELECT COALESCE(sum(line_count), 0) FROM found),
        'transcript_count', (SELECT count(*) FROM found),
        'unnamed_line_count', CASE WHEN v_filters.person_ids IS NOT NULL
          THEN (SELECT count(*) FROM hits WHERE unnamed) END,
        'transcripts', COALESCE(jsonb_agg(jsonb_build_object(
          'id', t.id, 'title', t.title, 'meeting_date', t.meeting_date, 'created_at', t.created_at,
          'duration_seconds', t.duration_seconds, 'line_count', p.line_count,
          'lines', COALESCE(l.lines, '[]')) ORDER BY p.place), '[]')),
      COALESCE(array_agg(t.id), '{}')
    INTO v_result, v_page
    FROM page AS p
    JOIN public.transcripts AS t ON t.id = p.transcript_id
    LEFT JOIN lines AS l ON l.transcript_id = p.transcript_id;
  END IF;

  -- Titles are matched on the words typed whether or not anyone said them.
  IF p_transcript_id IS NULL AND (v_terms.title_query IS NOT NULL OR v_terms.plain IS NOT NULL) THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', m.id, 'title', m.title, 'meeting_date', m.meeting_date, 'created_at', m.created_at)
      ORDER BY m.day DESC, m.created_at DESC, m.id), '[]')
    INTO v_titles
    FROM (
      SELECT * FROM public.search_meetings(v_user, p_time_zone, v_filters.project_ids, v_filters.tag_ids,
        v_filters.from_day, v_filters.to_day, v_filters.person_ids, v_filters.include_unnamed) AS t
      WHERE public.search_title_matches(t.title, v_terms.title_query, v_terms.plain)
      ORDER BY t.day DESC, t.created_at DESC, t.id LIMIT 5
    ) AS m;
  END IF;

  -- Filters left nothing: say what there is without them, in what was said and in titles.
  IF p_filters <> '{}' AND (v_result ->> 'transcript_count')::bigint = 0 AND v_titles = '[]' AND p_transcript_id IS NULL THEN
    IF jsonb_array_length(p_terms) = 0 THEN
      SELECT jsonb_build_object('line_count', 0, 'transcript_count', count(*)) INTO v_unfiltered
      FROM public.search_scope(v_user, p_time_zone, NULL, NULL, NULL, NULL);
    ELSIF NOT v_terms.missing AND (v_terms.line_query IS NOT NULL OR v_terms.plain IS NOT NULL) THEN
      SELECT jsonb_build_object('line_count', count(*), 'transcript_count', count(DISTINCT transcript_id)) INTO v_unfiltered
      FROM public.search_lines(v_user, p_time_zone, NULL, NULL, NULL, NULL, NULL, false, v_terms.line_query, v_terms.plain, false);
    ELSE
      v_unfiltered := '{"line_count": 0, "transcript_count": 0}';
    END IF;
    v_unfiltered := v_unfiltered || jsonb_build_object('title_match',
      (v_terms.title_query IS NOT NULL OR v_terms.plain IS NOT NULL) AND EXISTS (
        SELECT 1 FROM public.search_scope(v_user, p_time_zone, NULL, NULL, NULL, NULL) AS t
        WHERE public.search_title_matches(t.title, v_terms.title_query, v_terms.plain)));
  END IF;

  -- The speakers with a line in those transcripts, in the order they first
  -- speak, which is what their labels are numbered by.
  RETURN v_result || jsonb_build_object(
    'terms', v_terms.meanings, 'titles', v_titles, 'unfiltered', v_unfiltered,
    'speakers', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', sp.id, 'transcript_id', sp.transcript_id, 'ordinal', sp.ordinal, 'custom_label', sp.custom_label,
        'person_id', sp.person_id, 'talk_ms', spoken.talk_ms)
        ORDER BY sp.transcript_id, spoken.first_ms, spoken.first_id)
      FROM (
        SELECT s.speaker_id, min(s.start_ms) AS first_ms, (array_agg(s.id ORDER BY s.start_ms, s.id))[1] AS first_id,
          sum(GREATEST(s.end_ms - s.start_ms, 0)) AS talk_ms
        FROM public.segments AS s
        WHERE s.transcript_id = ANY (v_page) AND s.user_id = v_user AND s.speaker_id IS NOT NULL
        GROUP BY s.speaker_id
      ) AS spoken
      JOIN public.speakers AS sp ON sp.id = spoken.speaker_id), '[]'));
END;
$$;

-- How many meetings each day has, for the calendar. The date filter is ignored:
-- it is what the calendar is there to choose.
CREATE FUNCTION public.search_meeting_days(p_filters jsonb, p_time_zone text) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = ''
  SET plan_cache_mode = force_custom_plan
  AS $$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
  v_filters record;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;
  PERFORM public.search_check_time_zone(p_time_zone);
  SELECT * INTO v_filters FROM public.search_filters(v_user, p_filters);
  RETURN (
    SELECT COALESCE(jsonb_agg(jsonb_build_object('day', d.day, 'count', d.meetings) ORDER BY d.day), '[]')
    FROM (
      SELECT m.day, count(*) AS meetings
      FROM public.search_meetings(v_user, p_time_zone, v_filters.project_ids, v_filters.tag_ids, NULL, NULL,
        v_filters.person_ids, v_filters.include_unnamed) AS m
      GROUP BY m.day
    ) AS d);
END;
$$;

REVOKE ALL ON FUNCTION public.search_transcripts(jsonb, jsonb, text, boolean, integer, uuid, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.search_meeting_days(jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.search_transcripts(jsonb, jsonb, text, boolean, integer, uuid, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.search_meeting_days(jsonb, text) TO authenticated;
