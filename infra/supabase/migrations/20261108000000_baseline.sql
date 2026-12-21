


SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

-- Added by hand: pg_dump writes default privileges as grants at the end, which
-- can't remove the defaults the Supabase image starts with. Set before
-- anything is created, so each object starts with no privileges for the API
-- roles and gets exactly the grants below.
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" REVOKE ALL PRIVILEGES ON TABLES FROM "anon", "authenticated", "service_role";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" REVOKE ALL PRIVILEGES ON SEQUENCES FROM "anon", "authenticated", "service_role";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" REVOKE EXECUTE ON FUNCTIONS FROM "anon", "authenticated", "service_role";


CREATE EXTENSION IF NOT EXISTS "pg_net" WITH SCHEMA "extensions";






COMMENT ON SCHEMA "public" IS 'standard public schema';



CREATE EXTENSION IF NOT EXISTS "pg_graphql" WITH SCHEMA "graphql";






CREATE EXTENSION IF NOT EXISTS "pg_stat_statements" WITH SCHEMA "extensions";






CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA "extensions";






CREATE EXTENSION IF NOT EXISTS "supabase_vault" WITH SCHEMA "vault";






CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA "extensions";






CREATE OR REPLACE FUNCTION "public"."add_transcript_tag"("p_transcript_id" "uuid", "p_tag_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;
  PERFORM 1 FROM public.tags WHERE id = p_tag_id AND user_id = v_user FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'tag not found' USING ERRCODE = 'SP001'; END IF;
  PERFORM 1 FROM public.transcripts WHERE id = p_transcript_id AND user_id = v_user FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'transcript not found' USING ERRCODE = 'SP001'; END IF;
  INSERT INTO public.transcript_tags (transcript_id, tag_id, user_id)
  VALUES (p_transcript_id, p_tag_id, v_user)
  ON CONFLICT DO NOTHING;
END;
$$;


ALTER FUNCTION "public"."add_transcript_tag"("p_transcript_id" "uuid", "p_tag_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."apply_segment_speaker_changes"("p_transcript_id" "uuid", "p_changes" "jsonb") RETURNS TABLE("segment_id" "uuid", "speaker_id" "uuid")
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
#variable_conflict use_column
DECLARE
  v_change_count integer;
  v_distinct_count integer;
  v_locked_count integer;
BEGIN
  PERFORM public.require_completed_transcript(p_transcript_id, (SELECT public.current_user_id()));

  IF p_changes IS NULL
     OR jsonb_typeof(p_changes) <> 'array'
     OR jsonb_array_length(p_changes) = 0 THEN
    RAISE EXCEPTION 'changes must be a non-empty array' USING ERRCODE = 'SP003';
  END IF;

  -- Every key must be present, even when null: a missing expectation must not
  -- silently read as "expected unassigned". A revision is never null.
  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_changes) AS e
    WHERE jsonb_typeof(e) <> 'object'
       OR NOT (e ? 'segment_id' AND e ? 'expected_speaker_id' AND e ? 'expected_revision'
               AND e ? 'speaker_id')
       OR jsonb_typeof(e -> 'segment_id') <> 'string'
       OR jsonb_typeof(e -> 'expected_revision') <> 'number'
  ) THEN
    RAISE EXCEPTION 'each change needs segment_id, expected_speaker_id, expected_revision and speaker_id'
      USING ERRCODE = 'SP003';
  END IF;

  BEGIN
    SELECT count(*), count(DISTINCT c.segment_id)
    INTO v_change_count, v_distinct_count
    FROM jsonb_to_recordset(p_changes)
      AS c(segment_id uuid, expected_speaker_id uuid, expected_revision integer, speaker_id uuid);
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'changes contain an invalid id or revision' USING ERRCODE = 'SP003';
  END;

  IF v_distinct_count <> v_change_count THEN
    RAISE EXCEPTION 'a segment appears more than once' USING ERRCODE = 'SP003';
  END IF;

  -- Lock in id order so concurrent calls cannot deadlock.
  SELECT count(*) INTO v_locked_count
  FROM (
    SELECT sg.id
    FROM public.segments AS sg
    WHERE sg.transcript_id = p_transcript_id
      AND sg.id IN (
        SELECT c.segment_id FROM jsonb_to_recordset(p_changes) AS c(segment_id uuid)
      )
    ORDER BY sg.id
    FOR UPDATE
  ) AS locked;

  IF v_locked_count <> v_change_count THEN
    RAISE EXCEPTION 'segment not found' USING ERRCODE = 'SP001';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_changes) AS c(speaker_id uuid)
    WHERE c.speaker_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.speakers AS sp
        WHERE sp.id = c.speaker_id AND sp.transcript_id = p_transcript_id
      )
  ) THEN
    RAISE EXCEPTION 'speaker not found' USING ERRCODE = 'SP001';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_changes) AS c(segment_id uuid, expected_speaker_id uuid, speaker_id uuid)
    JOIN public.segments AS sg ON sg.id = c.segment_id
    WHERE sg.speaker_id IS DISTINCT FROM c.expected_speaker_id
      AND sg.speaker_id IS DISTINCT FROM c.speaker_id
  ) THEN
    RAISE EXCEPTION 'segment speaker changed since it was read' USING ERRCODE = 'SP002';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_changes) AS c(segment_id uuid, expected_revision integer)
    JOIN public.segments AS sg ON sg.id = c.segment_id
    WHERE sg.revision <> c.expected_revision
  ) THEN
    RAISE EXCEPTION 'segment was split or rejoined since it was read' USING ERRCODE = 'SP002';
  END IF;

  RETURN QUERY
  UPDATE public.segments AS sg
  SET speaker_id = c.speaker_id
  FROM jsonb_to_recordset(p_changes) AS c(segment_id uuid, speaker_id uuid)
  WHERE sg.id = c.segment_id
    AND sg.transcript_id = p_transcript_id
  RETURNING sg.id, sg.speaker_id;
END;
$$;


ALTER FUNCTION "public"."apply_segment_speaker_changes"("p_transcript_id" "uuid", "p_changes" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."begin_project_delete"("p_id" "uuid") RETURNS TABLE("project_ids" "uuid"[], "transcript_ids" "uuid"[], "media_keys" "text"[], "waveform_keys" "text"[], "result_keys" "text"[])
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
  v_ids uuid[];
  v_next uuid[];
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501';
  END IF;

  v_ids := public.project_branch_ids(v_user, p_id);
  IF cardinality(v_ids) = 0 THEN
    RAISE EXCEPTION 'project not found' USING ERRCODE = 'PJ001';
  END IF;

  LOOP
    UPDATE public.projects
    SET deleting_at = now()
    WHERE id = ANY(v_ids) AND user_id = v_user AND deleting_at IS NULL;

    v_next := public.project_branch_ids(v_user, p_id);
    EXIT WHEN v_next <@ v_ids;
    v_ids := v_next;
  END LOOP;

  RETURN QUERY
  SELECT v_ids, i.transcript_ids, i.media_keys, i.waveform_keys, i.result_keys
  FROM public.project_branch_inventory(v_user, v_ids) AS i;
END;
$$;


ALTER FUNCTION "public"."begin_project_delete"("p_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."broadcast_projects_v1_deletes"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
  v_user uuid;
BEGIN
  FOR v_user IN SELECT DISTINCT user_id FROM deleted_rows LOOP
    PERFORM realtime.send(
      jsonb_build_object('table', TG_TABLE_NAME),
      'DELETE',
      'projects-v1:' || v_user::text,
      true
    );
  END LOOP;
  RETURN NULL;
END;
$$;


ALTER FUNCTION "public"."broadcast_projects_v1_deletes"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."check_merge_request"("p_user_id" "uuid", "p_survivor_id" "uuid", "p_person_ids" "uuid"[]) RETURNS "void"
    LANGUAGE "plpgsql" STABLE
    SET "search_path" TO 'public'
    AS $$
BEGIN
  IF p_survivor_id IS NULL OR p_person_ids IS NULL OR cardinality(p_person_ids) = 0
     OR EXISTS (SELECT 1 FROM unnest(p_person_ids) AS m(id) WHERE m.id IS NULL) THEN
    RAISE EXCEPTION 'choose a survivor and at least one person to merge' USING ERRCODE = 'SP003';
  END IF;
  IF p_survivor_id = ANY (p_person_ids)
     OR (SELECT count(DISTINCT m.id) FROM unnest(p_person_ids) AS m(id)) <> cardinality(p_person_ids) THEN
    RAISE EXCEPTION 'each person is merged once, and never into themselves' USING ERRCODE = 'SP003';
  END IF;
  IF (SELECT count(*) FROM public.people AS p
      WHERE p.user_id = p_user_id AND (p.id = p_survivor_id OR p.id = ANY (p_person_ids)))
     <> cardinality(p_person_ids) + 1 THEN
    RAISE EXCEPTION 'person not found' USING ERRCODE = 'SP001';
  END IF;
END;
$$;


ALTER FUNCTION "public"."check_merge_request"("p_user_id" "uuid", "p_survivor_id" "uuid", "p_person_ids" "uuid"[]) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."correct_segments_to_person"("p_transcript_id" "uuid", "p_changes" "jsonb", "p_person_id" "uuid" DEFAULT NULL::"uuid", "p_new_person_name" "text" DEFAULT NULL::"text", "p_new_person_id" "uuid" DEFAULT NULL::"uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $_$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
  v_person_id uuid := p_person_id;
  v_person public.people;
  v_speaker public.speakers;
  v_assignments jsonb;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;
  IF (p_person_id IS NULL) = (p_new_person_name IS NULL)
     OR (p_new_person_name IS NOT NULL AND p_new_person_id IS NULL) THEN
    RAISE EXCEPTION 'choose an existing person, or a new person with its id' USING ERRCODE = 'SP003';
  END IF;
  IF p_changes IS NULL OR jsonb_typeof(p_changes) <> 'array' OR jsonb_array_length(p_changes) = 0 THEN
    RAISE EXCEPTION 'changes must be a non-empty array' USING ERRCODE = 'SP003';
  END IF;
  PERFORM public.require_completed_transcript(p_transcript_id, v_user);
  IF p_person_id IS NULL THEN
    SELECT * INTO v_person FROM public.people WHERE id = p_new_person_id FOR UPDATE;
    IF NOT FOUND THEN
      v_person_id := public.editor_create_person(v_user, p_new_person_name, p_new_person_id);
    ELSIF v_person.user_id <> v_user THEN
      RAISE EXCEPTION 'person id is already in use' USING ERRCODE = 'SP003';
    ELSIF v_person.updated_at <> v_person.created_at
       OR v_person.name IS DISTINCT FROM regexp_replace(p_new_person_name, '^\s+|\s+$', '', 'g') THEN
      RAISE EXCEPTION 'person changed since it was created' USING ERRCODE = 'SP002';
    ELSE
      v_person_id := p_new_person_id;
      IF NOT EXISTS (
        SELECT 1 FROM public.speakers AS sp
        WHERE sp.transcript_id = p_transcript_id AND sp.person_id = v_person_id
          AND NOT EXISTS (
            SELECT 1 FROM jsonb_to_recordset(p_changes) AS c(segment_id uuid)
            LEFT JOIN public.segments AS sg ON sg.id = c.segment_id
            WHERE sg.speaker_id IS DISTINCT FROM sp.id
          )
      ) THEN
        RAISE EXCEPTION 'person changed since it was created' USING ERRCODE = 'SP002';
      END IF;
    END IF;
  ELSIF NOT EXISTS (SELECT 1 FROM public.people WHERE id = p_person_id AND user_id = v_user) THEN
    RAISE EXCEPTION 'person not found' USING ERRCODE = 'SP001';
  END IF;

  SELECT sp.* INTO v_speaker FROM public.speakers AS sp
  WHERE sp.transcript_id = p_transcript_id AND sp.person_id = v_person_id
  ORDER BY (SELECT count(*) FROM public.segments AS sg WHERE sg.speaker_id = sp.id) DESC,
    sp.created_at, sp.id LIMIT 1;
  IF NOT FOUND THEN
    v_speaker := public.create_transcript_speaker(p_transcript_id, v_user, NULL);
    UPDATE public.speakers SET person_id = v_person_id WHERE id = v_speaker.id
      RETURNING * INTO v_speaker;
  END IF;

  -- Non-object elements pass through so the helper reports them as SP003.
  SELECT jsonb_agg(to_jsonb(a)) INTO v_assignments
  FROM public.apply_segment_speaker_changes(p_transcript_id, (
    SELECT jsonb_agg(CASE WHEN jsonb_typeof(e) = 'object'
      THEN e || jsonb_build_object('speaker_id', v_speaker.id) ELSE e END)
    FROM jsonb_array_elements(p_changes) AS e
  )) AS a;
  RETURN jsonb_build_object('speaker', to_jsonb(v_speaker),
    'person', (SELECT to_jsonb(p) FROM public.people AS p WHERE p.id = v_person_id),
    'assignments', v_assignments);
END;
$_$;


ALTER FUNCTION "public"."correct_segments_to_person"("p_transcript_id" "uuid", "p_changes" "jsonb", "p_person_id" "uuid", "p_new_person_name" "text", "p_new_person_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."create_local_speaker"("p_transcript_id" "uuid", "p_custom_label" "text", "p_changes" "jsonb", "p_speaker_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $_$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
  v_label text := regexp_replace(p_custom_label, '^\s+|\s+$', '', 'g');
  v_speaker public.speakers;
  v_assignments jsonb;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;
  IF p_speaker_id IS NULL THEN RAISE EXCEPTION 'speaker id is required' USING ERRCODE = 'SP003'; END IF;
  IF v_label IS NULL OR char_length(v_label) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'speaker names must be 1 to 50 characters' USING ERRCODE = 'SP003';
  END IF;
  IF p_changes IS NULL OR jsonb_typeof(p_changes) <> 'array' OR jsonb_array_length(p_changes) = 0 THEN
    RAISE EXCEPTION 'changes must be a non-empty array' USING ERRCODE = 'SP003';
  END IF;
  PERFORM public.require_completed_transcript(p_transcript_id, v_user);

  SELECT * INTO v_speaker FROM public.speakers WHERE id = p_speaker_id FOR UPDATE;
  IF FOUND THEN
    IF v_speaker.transcript_id <> p_transcript_id OR v_speaker.user_id <> v_user THEN
      RAISE EXCEPTION 'speaker id is already in use' USING ERRCODE = 'SP003';
    END IF;
    IF v_speaker.custom_label IS DISTINCT FROM v_label OR v_speaker.person_id IS NOT NULL
       OR v_speaker.diarization_index IS NOT NULL THEN
      RAISE EXCEPTION 'speaker changed since it was created' USING ERRCODE = 'SP002';
    END IF;
  ELSE
    v_speaker := public.create_transcript_speaker(p_transcript_id, v_user, v_label, p_speaker_id);
  END IF;

  -- Non-object elements pass through so the helper reports them as SP003.
  SELECT jsonb_agg(to_jsonb(a)) INTO v_assignments
  FROM public.apply_segment_speaker_changes(p_transcript_id, (
    SELECT jsonb_agg(CASE WHEN jsonb_typeof(e) = 'object'
      THEN e || jsonb_build_object('speaker_id', v_speaker.id) ELSE e END)
    FROM jsonb_array_elements(p_changes) AS e
  )) AS a;
  RETURN jsonb_build_object('speaker', to_jsonb(v_speaker), 'assignments', v_assignments);
END;
$_$;


ALTER FUNCTION "public"."create_local_speaker"("p_transcript_id" "uuid", "p_custom_label" "text", "p_changes" "jsonb", "p_speaker_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."speaker_palette"() RETURNS "text"[]
    LANGUAGE "sql" IMMUTABLE PARALLEL SAFE
    SET "search_path" TO ''
    AS $$
  SELECT ARRAY[
    '#4F638C', '#C73E1D', '#CA8A04', '#0D9488', '#7C3AED',
    '#64748B', '#B45309', '#059669', '#DB2777', '#2563EB'
  ]::text[]
$$;


ALTER FUNCTION "public"."speaker_palette"() OWNER TO "postgres";

SET default_tablespace = '';

SET default_table_access_method = "heap";


CREATE TABLE IF NOT EXISTS "public"."people" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "organisation_id" "uuid",
    "preferred_color" "text" NOT NULL,
    "hidden" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "people_name_valid" CHECK ((("name" = "btrim"("name")) AND (("char_length"("name") >= 1) AND ("char_length"("name") <= 50)))),
    CONSTRAINT "people_preferred_color_valid" CHECK (("preferred_color" = ANY ("public"."speaker_palette"())))
);


ALTER TABLE "public"."people" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."create_person"("p_name" "text") RETURNS "public"."people"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
  v_person_id uuid;
  v_person public.people;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;
  v_person_id := public.editor_create_person(v_user, p_name);
  SELECT * INTO v_person FROM public.people WHERE id = v_person_id;
  RETURN v_person;
END;
$$;


ALTER FUNCTION "public"."create_person"("p_name" "text") OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."speakers" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "transcript_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "ordinal" integer NOT NULL,
    "custom_label" "text",
    "diarization_index" integer,
    "person_id" "uuid",
    CONSTRAINT "speakers_custom_label_not_blank" CHECK (("custom_label" ~ '\S'::"text")),
    CONSTRAINT "speakers_detected_unnamed" CHECK ((("diarization_index" IS NULL) OR (("custom_label" IS NULL) AND ("person_id" IS NULL)))),
    CONSTRAINT "speakers_diarization_index_nonnegative" CHECK (("diarization_index" >= 0)),
    CONSTRAINT "speakers_ordinal_nonnegative" CHECK (("ordinal" >= 0))
);


ALTER TABLE "public"."speakers" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."create_transcript_speaker"("p_transcript_id" "uuid", "p_user_id" "uuid", "p_custom_label" "text", "p_speaker_id" "uuid" DEFAULT NULL::"uuid") RETURNS "public"."speakers"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_speaker public.speakers;
BEGIN
  PERFORM public.require_completed_transcript(p_transcript_id, p_user_id);

  INSERT INTO public.speakers (id, transcript_id, user_id, ordinal, custom_label)
  SELECT COALESCE(p_speaker_id, gen_random_uuid()), p_transcript_id, p_user_id,
    COALESCE(max(sp.ordinal), -1) + 1, p_custom_label
  FROM public.speakers AS sp
  WHERE sp.transcript_id = p_transcript_id
  RETURNING * INTO v_speaker;

  RETURN v_speaker;
END;
$$;


ALTER FUNCTION "public"."create_transcript_speaker"("p_transcript_id" "uuid", "p_user_id" "uuid", "p_custom_label" "text", "p_speaker_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."create_transcript_tag"("p_transcript_id" "uuid", "p_tag_id" "uuid", "p_name" "text", "p_color" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $_$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
  v_name text := regexp_replace(p_name, '^\s+|\s+$', '', 'g');
  v_tag public.tags;
  v_outcome text;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;
  IF p_tag_id IS NULL THEN RAISE EXCEPTION 'choose a tag id' USING ERRCODE = 'SP003'; END IF;
  IF v_name IS NULL OR char_length(v_name) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'tag names must be 1 to 50 characters' USING ERRCODE = 'SP003';
  END IF;
  IF p_color IS NULL OR NOT (p_color = ANY (public.speaker_palette())) THEN
    RAISE EXCEPTION 'choose a palette colour' USING ERRCODE = 'SP003';
  END IF;
  PERFORM 1 FROM public.transcripts WHERE id = p_transcript_id AND user_id = v_user;
  IF NOT FOUND THEN RAISE EXCEPTION 'transcript not found' USING ERRCODE = 'SP001'; END IF;

  FOR v_try IN 1..3 LOOP
    SELECT * INTO v_tag FROM public.tags WHERE id = p_tag_id FOR SHARE;
    IF FOUND THEN
      IF v_tag.user_id <> v_user THEN RAISE EXCEPTION 'tag id in use' USING ERRCODE = 'SP003'; END IF;
      v_outcome := 'own';
      EXIT;
    END IF;
    INSERT INTO public.tags (id, user_id, name, color)
    VALUES (p_tag_id, v_user, v_name, p_color)
    ON CONFLICT DO NOTHING
    RETURNING * INTO v_tag;
    IF FOUND THEN
      v_outcome := 'created';
      EXIT;
    END IF;
    SELECT * INTO v_tag FROM public.tags
    WHERE user_id = v_user AND lower(name) = lower(v_name)
    FOR SHARE;
    IF FOUND THEN
      -- An overlapping resend of this same create committed it while this
      -- one waited at the insert: still this step's own tag.
      v_outcome := CASE WHEN v_tag.id = p_tag_id THEN 'own' ELSE 'adopted' END;
      EXIT;
    END IF;
  END LOOP;
  IF v_outcome IS NULL THEN
    RAISE EXCEPTION 'tags changed while this one was created' USING ERRCODE = 'SP002';
  END IF;

  PERFORM 1 FROM public.transcripts WHERE id = p_transcript_id AND user_id = v_user FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'transcript not found' USING ERRCODE = 'SP001'; END IF;
  INSERT INTO public.transcript_tags (transcript_id, tag_id, user_id)
  VALUES (p_transcript_id, v_tag.id, v_user)
  ON CONFLICT DO NOTHING;
  RETURN jsonb_build_object('tag', to_jsonb(v_tag), 'outcome', v_outcome);
END;
$_$;


ALTER FUNCTION "public"."create_transcript_tag"("p_transcript_id" "uuid", "p_tag_id" "uuid", "p_name" "text", "p_color" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."current_user_id"() RETURNS "uuid"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  SELECT id FROM public.app_users WHERE workos_user_id = (SELECT auth.jwt() ->> 'sub')
$$;


ALTER FUNCTION "public"."current_user_id"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."delete_organisation"("p_organisation_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;
  DELETE FROM public.organisations WHERE id = p_organisation_id AND user_id = v_user;
  IF NOT FOUND THEN RAISE EXCEPTION 'organisation not found' USING ERRCODE = 'SP001'; END IF;
END;
$$;


ALTER FUNCTION "public"."delete_organisation"("p_organisation_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."delete_person"("p_person_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;
  PERFORM 1 FROM public.people WHERE id = p_person_id AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'person not found' USING ERRCODE = 'SP001'; END IF;
  IF EXISTS (SELECT 1 FROM public.person_appearances WHERE person_id = p_person_id) THEN
    RAISE EXCEPTION 'person still appears in a transcript' USING ERRCODE = 'SP002';
  END IF;
  DELETE FROM public.people WHERE id = p_person_id;
END;
$$;


ALTER FUNCTION "public"."delete_person"("p_person_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."delete_tag"("p_tag_id" "uuid") RETURNS boolean
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;
  PERFORM 1 FROM public.tags WHERE id = p_tag_id AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  DELETE FROM public.tags WHERE id = p_tag_id;
  RETURN true;
END;
$$;


ALTER FUNCTION "public"."delete_tag"("p_tag_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."delete_transcript"("p_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
  v_project_id uuid;
  v_deleting_at timestamptz;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT t.project_id INTO v_project_id
  FROM public.transcripts AS t
  WHERE t.id = p_id AND t.user_id = v_user
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'transcript not found' USING ERRCODE = 'TR001';
  END IF;

  -- transcripts_project_guard lets the function owner delete inside a branch
  -- marked for deletion (finish_project_delete relies on that), so repeat its
  -- check here.
  IF v_project_id IS NOT NULL THEN
    SELECT p.deleting_at INTO v_deleting_at
    FROM public.projects AS p
    WHERE p.id = v_project_id AND p.user_id = v_user
    FOR SHARE;
    IF v_deleting_at IS NOT NULL THEN
      RAISE EXCEPTION 'project is being deleted' USING ERRCODE = 'PJ002';
    END IF;
  END IF;

  IF EXISTS (SELECT 1 FROM public.transcript_folder_objects(v_user, ARRAY[p_id])) THEN
    RAISE EXCEPTION 'transcript files still exist' USING ERRCODE = 'TR002';
  END IF;

  DELETE FROM public.transcripts WHERE id = p_id;
END;
$$;


ALTER FUNCTION "public"."delete_transcript"("p_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."derive_transcript_status"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_transcript_id UUID;
  v_new_status TEXT;
BEGIN
  v_transcript_id := COALESCE(NEW.transcript_id, OLD.transcript_id);

  SELECT
    CASE
      WHEN bool_or(status = 'processing') THEN 'processing'
      WHEN bool_or(status = 'queued') THEN 'queued'
      ELSE (
        SELECT status FROM public.jobs
        WHERE transcript_id = v_transcript_id AND type = 'transcription'
        ORDER BY created_at DESC LIMIT 1
      )
    END
  INTO v_new_status
  FROM public.jobs
  WHERE transcript_id = v_transcript_id AND type = 'transcription';

  IF v_new_status IS NULL THEN
    UPDATE public.transcripts SET status = 'created'
    WHERE id = v_transcript_id AND status IS DISTINCT FROM 'created';
  ELSE
    UPDATE public.transcripts SET status = v_new_status
    WHERE id = v_transcript_id AND status IS DISTINCT FROM v_new_status;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;


ALTER FUNCTION "public"."derive_transcript_status"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."editor_create_person"("p_user_id" "uuid", "p_name" "text", "p_person_id" "uuid" DEFAULT NULL::"uuid") RETURNS "uuid"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $_$
DECLARE
  v_name text := regexp_replace(p_name, '^\s+|\s+$', '', 'g');
  v_color text;
  v_person_id uuid;
BEGIN
  IF v_name IS NULL OR char_length(v_name) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'invalid person name' USING ERRCODE = 'SP003';
  END IF;

  SELECT palette.color INTO v_color
  FROM unnest(public.speaker_palette()) WITH ORDINALITY AS palette(color, priority)
  LEFT JOIN public.people AS p ON p.user_id = p_user_id AND p.preferred_color = palette.color
  GROUP BY palette.color, palette.priority
  ORDER BY count(p.id), palette.priority
  LIMIT 1;

  INSERT INTO public.people (id, user_id, name, preferred_color)
  VALUES (COALESCE(p_person_id, gen_random_uuid()), p_user_id, v_name, v_color)
  RETURNING id INTO v_person_id;
  RETURN v_person_id;
END;
$_$;


ALTER FUNCTION "public"."editor_create_person"("p_user_id" "uuid", "p_name" "text", "p_person_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."editor_people_context"("p_transcript_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
  v_project uuid;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;
  SELECT project_id INTO v_project FROM public.transcripts
  WHERE id = p_transcript_id AND user_id = v_user;
  IF NOT FOUND THEN RAISE EXCEPTION 'transcript not found' USING ERRCODE = 'SP001'; END IF;

  RETURN jsonb_build_object(
    'people', COALESCE((
      SELECT jsonb_agg(to_jsonb(entry) ORDER BY entry.name, entry.id)
      FROM (
        SELECT p.*, o.name AS organisation_name,
          COALESCE(elsewhere.transcript_count, 0) AS other_transcript_count,
          elsewhere.last_title AS last_other_title,
          elsewhere.last_seen_at AS last_other_seen_at,
          COALESCE(elsewhere.in_project, false) AS in_project
        FROM public.people AS p
        LEFT JOIN public.organisations AS o ON o.id = p.organisation_id
        LEFT JOIN LATERAL (
          SELECT count(*)::integer AS transcript_count,
            (array_agg(t.title ORDER BY t.created_at DESC, t.id))[1] AS last_title,
            max(t.created_at) AS last_seen_at,
            bool_or(t.project_id = v_project) AS in_project
          FROM public.person_appearances AS a
          JOIN public.transcripts AS t ON t.id = a.transcript_id
          WHERE a.person_id = p.id AND a.transcript_id <> p_transcript_id
        ) AS elsewhere ON true
        WHERE p.user_id = v_user
      ) AS entry
    ), '[]'::jsonb)
  );
END;
$$;


ALTER FUNCTION "public"."editor_people_context"("p_transcript_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."finish_project_delete"("p_id" "uuid", "p_transcript_ids" "uuid"[]) RETURNS TABLE("deleted_projects" integer, "deleted_transcripts" integer)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
  v_ids uuid[];
  v_transcript_ids uuid[];
  v_deleted_projects integer;
  v_deleted_transcripts integer;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501';
  END IF;

  v_ids := public.project_branch_ids(v_user, p_id);
  IF cardinality(v_ids) = 0 THEN
    RAISE EXCEPTION 'project not found' USING ERRCODE = 'PJ001';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.projects
    WHERE user_id = v_user AND id = ANY(v_ids) AND deleting_at IS NULL
  ) THEN
    RAISE EXCEPTION 'project branch is not marked for deletion' USING ERRCODE = 'PJ003';
  END IF;

  -- Lock the branch's transcripts before checking what they own, so no link
  -- or move can land between the checks below and the delete.
  PERFORM 1
  FROM public.transcripts
  WHERE user_id = v_user AND project_id = ANY(v_ids)
  ORDER BY id
  FOR UPDATE;

  SELECT public.sorted_distinct(array_agg(t.id)) INTO v_transcript_ids
  FROM public.transcripts AS t
  WHERE t.user_id = v_user AND t.project_id = ANY(v_ids);

  -- Unreachable while the guards and locks hold; kept so a regression fails loudly.
  IF public.sorted_distinct(p_transcript_ids) IS DISTINCT FROM v_transcript_ids THEN
    RAISE EXCEPTION 'project branch changed after deletion began' USING ERRCODE = 'PJ004';
  END IF;

  IF EXISTS (SELECT 1 FROM public.transcript_folder_objects(v_user, v_transcript_ids)) THEN
    RAISE EXCEPTION 'project files still exist' USING ERRCODE = 'PJ005';
  END IF;

  DELETE FROM public.transcripts
  WHERE user_id = v_user AND id = ANY(v_transcript_ids);
  GET DIAGNOSTICS v_deleted_transcripts = ROW_COUNT;

  DELETE FROM public.projects
  WHERE user_id = v_user AND id = ANY(v_ids);
  GET DIAGNOSTICS v_deleted_projects = ROW_COUNT;

  RETURN QUERY SELECT v_deleted_projects, v_deleted_transcripts;
END;
$$;


ALTER FUNCTION "public"."finish_project_delete"("p_id" "uuid", "p_transcript_ids" "uuid"[]) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_editor_segment_snapshot"("p_transcript_id" "uuid") RETURNS "jsonb"
    LANGUAGE "sql" STABLE
    SET "search_path" TO ''
    AS $$
  SELECT COALESCE((
    SELECT jsonb_agg(to_jsonb(s) ORDER BY s.start_ms, s.id)
    FROM public.segments s
    WHERE s.transcript_id = t.id
  ), '[]'::jsonb)
  FROM public.transcripts t
  WHERE t.id = p_transcript_id;
$$;


ALTER FUNCTION "public"."get_editor_segment_snapshot"("p_transcript_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."list_person_appearances"("p_person_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;

  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
        'transcript_id', t.id, 'title', t.title, 'project_id', t.project_id,
        'created_at', t.created_at, 'talk_ms', talk.person_ms, 'transcript_talk_ms', talk.total_ms)
      ORDER BY t.created_at DESC, t.id)
    FROM public.person_appearances AS a
    JOIN public.transcripts AS t ON t.id = a.transcript_id
    CROSS JOIN LATERAL (
      SELECT
        COALESCE(sum(greatest(sg.end_ms - sg.start_ms, 0)) FILTER (WHERE sp.person_id = p_person_id), 0)::bigint
          AS person_ms,
        COALESCE(sum(greatest(sg.end_ms - sg.start_ms, 0)), 0)::bigint AS total_ms
      FROM public.segments AS sg
      LEFT JOIN public.speakers AS sp ON sp.transcript_id = sg.transcript_id AND sp.id = sg.speaker_id
      WHERE sg.transcript_id = t.id
    ) AS talk
    WHERE a.person_id = p_person_id AND a.user_id = v_user
  ), '[]'::jsonb);
END;
$$;


ALTER FUNCTION "public"."list_person_appearances"("p_person_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."lock_speaker_identity_writes"("p_user_id" "uuid") RETURNS "void"
    LANGUAGE "sql"
    SET "search_path" TO 'public'
    AS $$
  SELECT pg_advisory_xact_lock(hashtextextended('speaker-identity:' || p_user_id::text, 0))
$$;


ALTER FUNCTION "public"."lock_speaker_identity_writes"("p_user_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."log_job_insert"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  INSERT INTO public.job_events (job_id, from_status, to_status, metadata)
  VALUES (NEW.id, NULL, NEW.status, '{}');
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."log_job_insert"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."merge_people"("p_survivor_id" "uuid", "p_person_ids" "uuid"[], "p_expected_preview" "jsonb") RETURNS "public"."people"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
  v_survivor public.people;
  v_organisation_id uuid;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;

  IF p_expected_preview IS NULL THEN
    RAISE EXCEPTION 'a merge preview is required' USING ERRCODE = 'SP003';
  END IF;
  PERFORM public.lock_speaker_identity_writes(v_user);

  -- Freeze titles and organisation names as well as identity links. Organisation
  -- locks precede people locks, as deleting an organisation updates its people.
  PERFORM 1 FROM public.transcripts AS t
  WHERE t.user_id = v_user AND EXISTS (SELECT 1 FROM public.speakers AS sp
    WHERE sp.transcript_id = t.id AND (sp.person_id = p_survivor_id OR sp.person_id = ANY (p_person_ids)))
  ORDER BY t.id FOR NO KEY UPDATE;
  PERFORM 1 FROM public.organisations AS o
  WHERE o.user_id = v_user AND EXISTS (SELECT 1 FROM public.people AS p
    WHERE p.organisation_id = o.id AND (p.id = p_survivor_id OR p.id = ANY (p_person_ids)))
  ORDER BY o.id FOR SHARE;

  -- Lock in id order so concurrent merges cannot deadlock, then check.
  PERFORM 1 FROM public.people
  WHERE user_id = v_user AND (id = p_survivor_id OR id = ANY (p_person_ids))
  ORDER BY id FOR UPDATE;
  PERFORM public.check_merge_request(v_user, p_survivor_id, p_person_ids);
  IF public.merge_people_preview(p_survivor_id, p_person_ids) IS DISTINCT FROM p_expected_preview THEN
    RAISE EXCEPTION 'merge preview changed since it was read' USING ERRCODE = 'SP002';
  END IF;

  SELECT * INTO v_survivor FROM public.people WHERE id = p_survivor_id;
  v_organisation_id := v_survivor.organisation_id;
  IF v_organisation_id IS NULL THEN
    -- The first person given who has one, not the lowest id.
    SELECT p.organisation_id INTO v_organisation_id
    FROM unnest(p_person_ids) WITH ORDINALITY AS m(id, ord)
    JOIN public.people AS p ON p.id = m.id
    WHERE p.organisation_id IS NOT NULL
    ORDER BY m.ord
    LIMIT 1;
  END IF;

  UPDATE public.speakers SET person_id = p_survivor_id WHERE person_id = ANY (p_person_ids);
  DELETE FROM public.people WHERE id = ANY (p_person_ids);
  UPDATE public.people SET organisation_id = v_organisation_id
  WHERE id = p_survivor_id RETURNING * INTO v_survivor;
  RETURN v_survivor;
END;
$$;


ALTER FUNCTION "public"."merge_people"("p_survivor_id" "uuid", "p_person_ids" "uuid"[], "p_expected_preview" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."merge_people_preview"("p_survivor_id" "uuid", "p_person_ids" "uuid"[]) RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
  v_result jsonb;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;
  PERFORM public.check_merge_request(v_user, p_survivor_id, p_person_ids);

  WITH voices AS (
    SELECT sp.person_id, sp.transcript_id, sp.id AS speaker_id, sp.custom_label,
      sum(greatest(sg.end_ms - sg.start_ms, 0))::bigint AS talk_ms,
      min(sg.start_ms) AS first_start_ms,
      array_agg(DISTINCT home.ordinal ORDER BY home.ordinal) AS detected_ordinals
    FROM public.speakers AS sp
    JOIN public.segments AS sg ON sg.transcript_id = sp.transcript_id AND sg.speaker_id = sp.id
    LEFT JOIN public.speakers AS home
      ON home.transcript_id = sg.transcript_id AND home.diarization_index = sg.diarization_index
    WHERE sp.user_id = v_user AND sp.person_id = ANY (p_person_ids)
    GROUP BY sp.person_id, sp.transcript_id, sp.id, sp.custom_label
  ),
  by_transcript AS (
    SELECT v.person_id, v.transcript_id,
      jsonb_agg(jsonb_build_object(
          'speaker_id', v.speaker_id, 'custom_label', v.custom_label,
          'talk_ms', v.talk_ms, 'detected_ordinals', to_jsonb(v.detected_ordinals))
        ORDER BY v.first_start_ms, v.speaker_id) AS voices
    FROM voices AS v
    GROUP BY v.person_id, v.transcript_id
  )
  SELECT jsonb_build_object(
    'survivor', (SELECT jsonb_build_object('person_id', p.id, 'name', p.name,
        'preferred_color', p.preferred_color, 'organisation_id', p.organisation_id,
        'organisation_name', o.name)
      FROM public.people AS p LEFT JOIN public.organisations AS o ON o.id = p.organisation_id
      WHERE p.id = p_survivor_id),
    'survivor_transcript_ids', COALESCE((
      SELECT jsonb_agg(a.transcript_id ORDER BY a.transcript_id)
      FROM public.person_appearances AS a
      WHERE a.person_id = p_survivor_id
    ), '[]'::jsonb),
    'people', (
      SELECT jsonb_agg(jsonb_build_object(
          'person_id', m.id, 'name', p.name, 'preferred_color', p.preferred_color,
          'organisation_id', p.organisation_id, 'organisation_name', o.name,
          'transcripts', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'transcript_id', t.id, 'title', t.title, 'created_at', t.created_at, 'voices', bt.voices)
              ORDER BY t.created_at DESC, t.id)
            FROM by_transcript AS bt
            JOIN public.transcripts AS t ON t.id = bt.transcript_id
            WHERE bt.person_id = m.id
          ), '[]'::jsonb))
        ORDER BY m.ord)
      FROM unnest(p_person_ids) WITH ORDINALITY AS m(id, ord)
      JOIN public.people AS p ON p.id = m.id
      LEFT JOIN public.organisations AS o ON o.id = p.organisation_id
    ))
  INTO v_result;

  RETURN v_result;
END;
$$;


ALTER FUNCTION "public"."merge_people_preview"("p_survivor_id" "uuid", "p_person_ids" "uuid"[]) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."merge_tags"("p_from" "uuid", "p_into" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
  v_id uuid;
  v_into public.tags;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;
  IF p_from IS NULL OR p_into IS NULL OR p_from = p_into THEN
    RAISE EXCEPTION 'choose two different tags' USING ERRCODE = 'SP003';
  END IF;
  FOR v_id IN SELECT unnest(ARRAY[p_from, p_into]) ORDER BY 1 LOOP
    PERFORM 1 FROM public.tags WHERE id = v_id AND user_id = v_user FOR UPDATE;
  END LOOP;
  SELECT * INTO v_into FROM public.tags WHERE id = p_into AND user_id = v_user;
  IF NOT FOUND THEN RAISE EXCEPTION 'tag not found' USING ERRCODE = 'SP001'; END IF;
  PERFORM 1 FROM public.tags WHERE id = p_from AND user_id = v_user;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('tag', to_jsonb(v_into), 'merged', false);
  END IF;
  INSERT INTO public.transcript_tags (transcript_id, tag_id, user_id, created_at)
  SELECT transcript_id, p_into, user_id, created_at
  FROM public.transcript_tags
  WHERE tag_id = p_from
  ON CONFLICT DO NOTHING;
  DELETE FROM public.tags WHERE id = p_from;
  RETURN jsonb_build_object('tag', to_jsonb(v_into), 'merged', true);
END;
$$;


ALTER FUNCTION "public"."merge_tags"("p_from" "uuid", "p_into" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."people_directory"() RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;

  RETURN jsonb_build_object(
    'people', COALESCE((
      SELECT jsonb_agg(to_jsonb(entry) ORDER BY entry.created_at, entry.id)
      FROM (
        SELECT p.*, o.name AS organisation_name,
          seen.transcript_count, seen.last_seen_at
        FROM public.people AS p
        LEFT JOIN public.organisations AS o ON o.id = p.organisation_id
        CROSS JOIN LATERAL (
          SELECT count(*)::integer AS transcript_count, max(t.created_at) AS last_seen_at
          FROM public.person_appearances AS a
          JOIN public.transcripts AS t ON t.id = a.transcript_id
          WHERE a.person_id = p.id
        ) AS seen
        WHERE p.user_id = v_user
      ) AS entry
    ), '[]'::jsonb),
    'organisations', COALESCE((
      SELECT jsonb_agg(to_jsonb(entry) ORDER BY lower(entry.name), entry.id)
      FROM (
        SELECT o.*,
          (SELECT count(*)::integer FROM public.people AS p WHERE p.organisation_id = o.id) AS person_count
        FROM public.organisations AS o
        WHERE o.user_id = v_user
      ) AS entry
    ), '[]'::jsonb)
  );
END;
$$;


ALTER FUNCTION "public"."people_directory"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."project_branch_ids"("p_user" "uuid", "p_id" "uuid") RETURNS "uuid"[]
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  WITH RECURSIVE branch(id) AS (
    SELECT p.id
    FROM public.projects AS p
    WHERE p.id = p_id AND p.user_id = p_user
    UNION ALL
    SELECT p.id
    FROM public.projects AS p
    JOIN branch ON p.parent_id = branch.id
    WHERE p.user_id = p_user
  ) CYCLE id SET is_cycle USING path
  SELECT COALESCE(
    array_agg(id ORDER BY id) FILTER (WHERE NOT is_cycle),
    '{}'::uuid[]
  )
  FROM branch;
$$;


ALTER FUNCTION "public"."project_branch_ids"("p_user" "uuid", "p_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."project_branch_inventory"("p_user" "uuid", "p_project_ids" "uuid"[]) RETURNS TABLE("transcript_ids" "uuid"[], "media_keys" "text"[], "waveform_keys" "text"[], "result_keys" "text"[])
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  WITH branch AS (
    SELECT public.sorted_distinct(array_agg(t.id)) AS ids
    FROM public.transcripts AS t
    WHERE t.user_id = p_user AND t.project_id = ANY(p_project_ids)
  )
  SELECT
    branch.ids,
    public.sorted_distinct(ARRAY(
      SELECT f.name FROM public.transcript_folder_objects(p_user, branch.ids) AS f
      WHERE f.bucket_id = 'media'
    )),
    public.sorted_distinct(ARRAY(
      SELECT f.name FROM public.transcript_folder_objects(p_user, branch.ids) AS f
      WHERE f.bucket_id = 'waveforms'
    )),
    public.sorted_distinct(ARRAY(
      SELECT f.name FROM public.transcript_folder_objects(p_user, branch.ids) AS f
      WHERE f.bucket_id = 'transcription-results'
    ))
  FROM branch;
$$;


ALTER FUNCTION "public"."project_branch_inventory"("p_user" "uuid", "p_project_ids" "uuid"[]) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."project_branch_transcript_count"("p_id" "uuid") RETURNS integer
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
  v_ids uuid[];
  v_count integer;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501';
  END IF;
  v_ids := public.project_branch_ids(v_user, p_id);
  IF cardinality(v_ids) = 0 THEN
    RAISE EXCEPTION 'project not found' USING ERRCODE = 'PJ001';
  END IF;
  SELECT count(*)::integer INTO v_count
  FROM public.transcripts
  WHERE user_id = v_user AND project_id = ANY(v_ids);
  RETURN v_count;
END;
$$;


ALTER FUNCTION "public"."project_branch_transcript_count"("p_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."project_people"("p_project_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.projects
    WHERE id = p_project_id AND user_id = v_user AND deleting_at IS NULL
  ) THEN
    RAISE EXCEPTION 'project not found' USING ERRCODE = 'SP001';
  END IF;

  RETURN (
    WITH RECURSIVE
    -- The active branch: a project being deleted takes its whole subtree out,
    -- as in the summaries.
    branch AS (
      SELECT p_project_id AS id
      UNION ALL
      SELECT c.id
      FROM public.projects AS c
      JOIN branch AS b ON c.parent_id = b.id
      WHERE c.user_id = v_user AND c.deleting_at IS NULL
    ) CYCLE id SET is_cycle USING path,
    scope_transcripts AS (
      SELECT t.id, t.title, t.project_id, t.created_at
      FROM public.transcripts AS t
      WHERE t.user_id = v_user
        AND t.project_id IN (SELECT b.id FROM branch AS b WHERE NOT b.is_cycle)
    ),
    -- Each transcript speaker a segment references, read once: its speaking
    -- time and its first segment in transcript order (start_ms, then id, as
    -- the editor sorts segments).
    speaker_talk AS (
      SELECT sg.transcript_id, sg.speaker_id,
        sum(greatest(sg.end_ms - sg.start_ms, 0))::bigint AS talk_ms,
        min(sg.start_ms) AS first_start_ms,
        (array_agg(sg.id ORDER BY sg.start_ms, sg.id))[1] AS first_segment_id
      FROM public.segments AS sg
      WHERE sg.transcript_id IN (SELECT st.id FROM scope_transcripts AS st)
        AND sg.speaker_id IS NOT NULL
      GROUP BY sg.transcript_id, sg.speaker_id
    ),
    used_speakers AS (
      SELECT talk.transcript_id, talk.speaker_id, talk.talk_ms,
        talk.first_start_ms, talk.first_segment_id,
        sp.ordinal, sp.custom_label, sp.person_id
      FROM speaker_talk AS talk
      JOIN public.speakers AS sp ON sp.id = talk.speaker_id AND sp.transcript_id = talk.transcript_id
    ),
    listed_people AS (
      SELECT us.person_id,
        count(DISTINCT us.transcript_id)::integer AS transcript_count,
        sum(us.talk_ms)::bigint AS talk_ms,
        max(st.created_at) AS last_seen_at
      FROM used_speakers AS us
      JOIN scope_transcripts AS st ON st.id = us.transcript_id
      WHERE us.person_id IS NOT NULL
      GROUP BY us.person_id
    ),
    transcript_peers AS (
      SELECT us.transcript_id,
        jsonb_agg(jsonb_build_object(
            'id',               us.speaker_id,
            'ordinal',          us.ordinal,
            'customLabel',      us.custom_label,
            'personId',         us.person_id,
            'personName',       pe.name,
            'organisationName', og.name
          ) ORDER BY us.first_start_ms, us.first_segment_id) AS peers,
        jsonb_agg(us.speaker_id ORDER BY us.first_start_ms, us.first_segment_id)
          FILTER (WHERE us.person_id IS NULL) AS voice_ids
      FROM used_speakers AS us
      LEFT JOIN public.people AS pe ON pe.id = us.person_id
      LEFT JOIN public.organisations AS og ON og.id = pe.organisation_id
      GROUP BY us.transcript_id
    )
    SELECT jsonb_build_object(
      'people', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
            'id', pe.id, 'name', pe.name, 'preferred_color', pe.preferred_color,
            'organisation_name', og.name, 'hidden', pe.hidden,
            'transcript_count', lp.transcript_count, 'talk_ms', lp.talk_ms,
            'last_seen_at', lp.last_seen_at)
          ORDER BY lp.transcript_count DESC, lp.talk_ms DESC, lower(pe.name), pe.id)
        FROM listed_people AS lp
        JOIN public.people AS pe ON pe.id = lp.person_id AND pe.user_id = v_user
        LEFT JOIN public.organisations AS og ON og.id = pe.organisation_id
      ), '[]'::jsonb),
      'voices', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
            'transcript_id', st.id, 'title', st.title, 'project_id', st.project_id,
            'created_at', st.created_at, 'voice_ids', tp.voice_ids, 'peers', tp.peers)
          ORDER BY st.created_at DESC, st.id)
        FROM transcript_peers AS tp
        JOIN scope_transcripts AS st ON st.id = tp.transcript_id
        WHERE tp.voice_ids IS NOT NULL
      ), '[]'::jsonb)
    )
  );
END;
$$;


ALTER FUNCTION "public"."project_people"("p_project_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."project_people"("p_project_id" "uuid") IS 'The people and unlinked voices in a project''s active branch, counted as
project_speaker_summaries counts them, for the project page''s people dialog.';



CREATE OR REPLACE FUNCTION "public"."project_speaker_summaries"("p_project_ids" "uuid"[], "p_include_descendants" boolean, "p_preview_limit" integer DEFAULT 4) RETURNS TABLE("project_id" "uuid", "speaker_count" integer, "preview" "jsonb")
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  WITH RECURSIVE
  requested AS (
    SELECT DISTINCT r.id
    FROM unnest(COALESCE(p_project_ids, '{}'::uuid[])) AS r(id)
    WHERE r.id IS NOT NULL
  ),
  emitted AS (
    SELECT p.id
    FROM public.projects AS p
    JOIN requested AS q ON q.id = p.id
    WHERE p.deleting_at IS NULL
  ),
  branch AS (
    SELECT e.id AS root_id, e.id AS scope_project_id
    FROM emitted AS e
    UNION ALL
    SELECT b.root_id, c.id
    FROM branch AS b
    JOIN public.projects AS c ON c.parent_id = b.scope_project_id
    WHERE c.deleting_at IS NULL
      AND COALESCE(p_include_descendants, false)
  ) CYCLE scope_project_id SET is_cycle USING path,
  -- Unique (root_id, scope_project_id), and a transcript has one project, so
  -- each (root_id, transcript_id) below appears once.
  scope AS (
    SELECT DISTINCT b.root_id, b.scope_project_id
    FROM branch AS b
    WHERE NOT b.is_cycle
  ),
  scope_transcripts AS (
    SELECT s.root_id, t.id AS transcript_id, t.title, t.created_at
    FROM scope AS s
    JOIN public.transcripts AS t ON t.project_id = s.scope_project_id
  ),
  -- Every transcript speaker a segment references, at its first segment in
  -- transcript order (start_ms, then id, as the editor sorts segments). That
  -- belongs to the speaker, not to a requested root, so it carries no root_id:
  -- the IN () reads a transcript reachable from two roots once, and the join
  -- to scope_transcripts below gives it to each of them.
  used_speakers AS (
    SELECT DISTINCT ON (sg.speaker_id)
      sp.id, sp.transcript_id, sp.ordinal, sp.custom_label, sp.person_id,
      sg.start_ms AS first_start_ms, sg.id AS first_segment_id
    FROM public.segments AS sg
    JOIN public.speakers AS sp ON sp.transcript_id = sg.transcript_id AND sp.id = sg.speaker_id
    WHERE sg.transcript_id IN (SELECT st.transcript_id FROM scope_transcripts AS st)
    ORDER BY sg.speaker_id, sg.start_ms, sg.id
  ),
  -- A transcript's identities with segments, in order of first appearance:
  -- what the client's label resolver needs to name a voice as the editor does.
  transcript_peers AS (
    SELECT us.transcript_id,
      jsonb_agg(jsonb_build_object(
          'id',               us.id,
          'ordinal',          us.ordinal,
          'customLabel',      us.custom_label,
          'personId',         us.person_id,
          'personName',       pe.name,
          'organisationName', og.name
        ) ORDER BY us.first_start_ms, us.first_segment_id) AS peers
    FROM used_speakers AS us
    LEFT JOIN public.people AS pe ON pe.id = us.person_id
    LEFT JOIN public.organisations AS og ON og.id = pe.organisation_id
    GROUP BY us.transcript_id
  ),
  -- One row per root and identity. A linked person counts once, however many
  -- transcripts and voices carry them, and was last seen in the newest of those
  -- transcripts; every unlinked voice counts on its own. Hidden people count.
  identities AS (
    SELECT st.root_id, 0 AS rank_group, us.person_id AS id,
      NULL::uuid AS transcript_id, NULL::text AS transcript_title,
      max(st.created_at) AS seen_at,
      NULL::integer AS first_start_ms, NULL::uuid AS first_segment_id
    FROM scope_transcripts AS st
    JOIN used_speakers AS us ON us.transcript_id = st.transcript_id
    WHERE us.person_id IS NOT NULL
    GROUP BY st.root_id, us.person_id
    UNION ALL
    SELECT st.root_id, 1, us.id,
      st.transcript_id, st.title,
      st.created_at,
      us.first_start_ms, us.first_segment_id
    FROM scope_transcripts AS st
    JOIN used_speakers AS us ON us.transcript_id = st.transcript_id
    WHERE us.person_id IS NULL
  ),
  -- People first, by most recent appearance; then voices, newest transcript
  -- first and in order of first appearance within it.
  ordered AS (
    SELECT
      i.root_id, i.rank_group, i.id, i.transcript_id, i.transcript_title,
      pe.name AS person_name, pe.preferred_color AS person_color, og.name AS organisation_name,
      row_number() OVER (
        PARTITION BY i.root_id
        ORDER BY i.rank_group, i.seen_at DESC, pe.name, i.transcript_id,
          i.first_start_ms, i.first_segment_id, i.id
      ) AS rn
    FROM identities AS i
    LEFT JOIN public.people AS pe ON i.rank_group = 0 AND pe.id = i.id
    LEFT JOIN public.organisations AS og ON og.id = pe.organisation_id
  ),
  aggregated AS (
    SELECT
      o.root_id,
      count(*)::integer AS speaker_count,
      -- ORDER BY belongs inside the aggregate; an ordering in an upstream CTE is
      -- not binding on jsonb_agg. COALESCE because jsonb_agg returns NULL for an
      -- empty group, which a preview limit of 0 produces.
      COALESCE(
        jsonb_agg(
          CASE WHEN o.rank_group = 0 THEN jsonb_build_object(
            'kind',             'person',
            'id',               o.id,
            'name',             o.person_name,
            'color',            o.person_color,
            'organisationName', o.organisation_name
          ) ELSE jsonb_build_object(
            'kind',             'voice',
            'id',               o.id,
            'transcriptId',     o.transcript_id,
            'transcriptTitle',  o.transcript_title,
            'peers',            tp.peers
          ) END
          ORDER BY o.rn
        ) FILTER (WHERE o.rn <= LEAST(GREATEST(COALESCE(p_preview_limit, 4), 0), 4)),
        '[]'::jsonb
      ) AS preview
    FROM ordered AS o
    LEFT JOIN transcript_peers AS tp ON tp.transcript_id = o.transcript_id
    GROUP BY o.root_id
  )
  -- Positional output: RETURNS TABLE makes project_id / speaker_count / preview
  -- visible as parameters inside this body, so every column reference above is
  -- qualified and none are aliased here.
  SELECT
    e.id,
    COALESCE(a.speaker_count, 0),
    COALESCE(a.preview, '[]'::jsonb)
  FROM emitted AS e
  LEFT JOIN aggregated AS a ON a.root_id = e.id;
$$;


ALTER FUNCTION "public"."project_speaker_summaries"("p_project_ids" "uuid"[], "p_include_descendants" boolean, "p_preview_limit" integer) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."project_speaker_summaries"("p_project_ids" "uuid"[], "p_include_descendants" boolean, "p_preview_limit" integer) IS 'Per-project speaker avatar summary over a project''s direct transcripts (or its
whole active branch): each linked person once and each unlinked voice with
segments, people first by most recent appearance, plus a bounded preview.
SECURITY INVOKER -- RLS performs the ownership filtering.';



CREATE OR REPLACE FUNCTION "public"."projects_before_delete"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
BEGIN
  IF OLD.deleting_at IS NOT NULL
     AND current_user NOT IN ('postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'project is being deleted' USING ERRCODE = 'PJ002';
  END IF;
  RETURN OLD;
END;
$$;


ALTER FUNCTION "public"."projects_before_delete"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."projects_before_insert"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_deleting_at timestamptz;
BEGIN
  IF NEW.parent_id = NEW.id THEN
    RAISE EXCEPTION 'project cannot be its own parent' USING ERRCODE = '23514';
  END IF;

  IF NEW.deleting_at IS NOT NULL THEN
    RAISE EXCEPTION 'new projects cannot be marked for deletion' USING ERRCODE = '42501';
  END IF;

  IF NEW.parent_id IS NOT NULL THEN
    SELECT p.deleting_at
      INTO v_deleting_at
      FROM public.projects AS p
      WHERE p.id = NEW.parent_id
        AND p.user_id = NEW.user_id
      FOR SHARE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'parent project not found' USING ERRCODE = 'PJ001';
    END IF;
    IF v_deleting_at IS NOT NULL THEN
      RAISE EXCEPTION 'project is being deleted' USING ERRCODE = 'PJ002';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."projects_before_insert"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."projects_before_update"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
BEGIN
  IF NEW.parent_id IS DISTINCT FROM OLD.parent_id THEN
    RAISE EXCEPTION 'project parent cannot be changed' USING ERRCODE = '23514';
  END IF;

  IF NEW.deleting_at IS DISTINCT FROM OLD.deleting_at
     AND current_user NOT IN ('service_role', 'postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'project deletion mark is server-managed' USING ERRCODE = '42501';
  END IF;

  IF OLD.deleting_at IS NOT NULL AND NEW.name IS DISTINCT FROM OLD.name THEN
    RAISE EXCEPTION 'project is being deleted' USING ERRCODE = 'PJ002';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."projects_before_update"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."protect_transcript_server_columns"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
BEGIN
    IF current_user IN ('service_role', 'postgres', 'supabase_admin') THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'INSERT' AND (
        NEW.waveform_object_key IS NOT NULL OR
        NEW.waveform_status IS DISTINCT FROM 'skipped' OR
        NEW.waveform_points_per_second IS NOT NULL OR
        NEW.waveform_version IS NOT NULL
    ) THEN
        RAISE EXCEPTION 'Waveform fields are server-managed and cannot be inserted by role %', current_user
            USING ERRCODE = '42501';
    END IF;

    IF TG_OP = 'UPDATE' AND (
        NEW.waveform_object_key IS DISTINCT FROM OLD.waveform_object_key OR
        NEW.waveform_status IS DISTINCT FROM OLD.waveform_status OR
        NEW.waveform_points_per_second IS DISTINCT FROM OLD.waveform_points_per_second OR
        NEW.waveform_version IS DISTINCT FROM OLD.waveform_version
    ) THEN
        RAISE EXCEPTION 'Waveform fields are server-managed and cannot be updated by role %', current_user
            USING ERRCODE = '42501';
    END IF;

    IF TG_OP = 'UPDATE'
       AND OLD.source_object_key IS NOT NULL
       AND NEW.source_object_key IS DISTINCT FROM OLD.source_object_key THEN
        RAISE EXCEPTION 'Media is already linked to this transcript'
            USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."protect_transcript_server_columns"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."reassign_segments"("p_transcript_id" "uuid", "p_changes" "jsonb") RETURNS TABLE("segment_id" "uuid", "speaker_id" "uuid")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501';
  END IF;

  PERFORM 1
  FROM public.transcripts AS t
  WHERE t.id = p_transcript_id AND t.user_id = v_user;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'transcript not found' USING ERRCODE = 'SP001';
  END IF;

  RETURN QUERY
  SELECT a.segment_id, a.speaker_id
  FROM public.apply_segment_speaker_changes(p_transcript_id, p_changes) AS a;
END;
$$;


ALTER FUNCTION "public"."reassign_segments"("p_transcript_id" "uuid", "p_changes" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."refuse_completed_transcript_restart"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_status text;
BEGIN
  IF NEW.type = 'transcription' AND NEW.status IN ('queued', 'processing') THEN
    SELECT status INTO v_status FROM public.transcripts
    WHERE id = NEW.transcript_id FOR NO KEY UPDATE;
    IF v_status = 'completed' THEN
      RAISE EXCEPTION 'completed transcripts cannot be restarted' USING ERRCODE = 'SP004';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."refuse_completed_transcript_restart"() OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."segments" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "transcript_id" "uuid" NOT NULL,
    "speaker_id" "uuid",
    "start_ms" integer NOT NULL,
    "end_ms" integer NOT NULL,
    "text" "text" DEFAULT ''::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "is_edited" boolean DEFAULT false NOT NULL,
    "is_filler" boolean DEFAULT false NOT NULL,
    "algo_version" "text" DEFAULT 'v1.0'::"text" NOT NULL,
    "diarization_index" integer,
    "revision" integer DEFAULT 0 NOT NULL,
    CONSTRAINT "segments_diarization_index_nonnegative" CHECK (("diarization_index" >= 0))
);


ALTER TABLE "public"."segments" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."rejoin_segments"("p_segment_id" "uuid", "p_expected_revision" integer, "p_next_segment_id" "uuid", "p_expected_next_revision" integer, "p_next_first_word_id" "uuid", "p_text" "text", "p_expected_text" "text", "p_expected_next_text" "text", "p_expected_speaker_id" "uuid", "p_expected_next_speaker_id" "uuid") RETURNS "public"."segments"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
  v_transcript_id uuid;
  v_first public.segments;
  v_next public.segments;
  v_last_order integer;
  v_last_id uuid;
  v_next_first_order integer;
  v_next_first_id uuid;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_segment_id IS NULL OR p_expected_revision IS NULL OR p_next_segment_id IS NULL
     OR p_expected_next_revision IS NULL OR p_next_first_word_id IS NULL
     OR p_segment_id = p_next_segment_id THEN
    RAISE EXCEPTION 'two segments, their revisions and the next first word are required'
      USING ERRCODE = 'SP003';
  END IF;

  SELECT sg.transcript_id INTO v_transcript_id
  FROM public.segments AS sg
  JOIN public.transcripts AS t ON t.id = sg.transcript_id
  WHERE sg.id = p_segment_id AND t.user_id = v_user;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'segment not found' USING ERRCODE = 'SP001';
  END IF;

  PERFORM public.require_completed_transcript(v_transcript_id, v_user);

  -- Lock in id order so concurrent calls cannot deadlock. The next segment may
  -- already be gone (a replay).
  PERFORM 1
  FROM public.segments
  WHERE transcript_id = v_transcript_id AND id IN (p_segment_id, p_next_segment_id)
  ORDER BY id
  FOR UPDATE;

  SELECT * INTO v_first
  FROM public.segments
  WHERE id = p_segment_id AND transcript_id = v_transcript_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'segment not found' USING ERRCODE = 'SP001';
  END IF;

  SELECT * INTO v_next
  FROM public.segments
  WHERE id = p_next_segment_id AND transcript_id = v_transcript_id;
  IF NOT FOUND THEN
    -- Replay: the next segment's words are in this one, and it still holds the
    -- joined text and speaker this call wrote. Only p_segment_id, already
    -- scoped to the caller, and its own words are read.
    IF v_first.revision = p_expected_revision + 1
       AND v_first.text IS NOT DISTINCT FROM p_text
       AND v_first.speaker_id IS NOT DISTINCT FROM p_expected_speaker_id
       AND EXISTS (
         SELECT 1 FROM public.words AS w
         WHERE w.id = p_next_first_word_id AND w.segment_id = p_segment_id
       ) THEN
      RETURN v_first;
    END IF;
    RAISE EXCEPTION 'segment changed since it was read' USING ERRCODE = 'SP002';
  END IF;

  IF v_first.revision <> p_expected_revision OR v_next.revision <> p_expected_next_revision
     OR v_first.text IS DISTINCT FROM p_expected_text OR v_next.text IS DISTINCT FROM p_expected_next_text
     OR v_first.speaker_id IS DISTINCT FROM p_expected_speaker_id
     OR v_next.speaker_id IS DISTINCT FROM p_expected_next_speaker_id THEN
    RAISE EXCEPTION 'segment changed since it was read' USING ERRCODE = 'SP002';
  END IF;

  IF (v_next.start_ms, v_next.id) <= (v_first.start_ms, v_first.id)
     OR EXISTS (
       SELECT 1 FROM public.segments AS sg
       WHERE sg.transcript_id = v_transcript_id
         AND sg.id NOT IN (p_segment_id, p_next_segment_id)
         AND (sg.start_ms, sg.id) > (v_first.start_ms, v_first.id)
         AND (sg.start_ms, sg.id) < (v_next.start_ms, v_next.id)
     ) THEN
    RAISE EXCEPTION 'segments are not neighbours' USING ERRCODE = 'SP002';
  END IF;

  SELECT w.order_index, w.id INTO v_next_first_order, v_next_first_id
  FROM public.words AS w
  WHERE w.segment_id = p_next_segment_id
  ORDER BY w.order_index, w.id
  LIMIT 1;
  IF v_next_first_id IS DISTINCT FROM p_next_first_word_id THEN
    RAISE EXCEPTION 'next first word does not match' USING ERRCODE = 'SP003';
  END IF;

  -- Joined words must keep their spoken order.
  SELECT w.order_index, w.id INTO v_last_order, v_last_id
  FROM public.words AS w
  WHERE w.segment_id = p_segment_id
  ORDER BY w.order_index DESC, w.id DESC
  LIMIT 1;
  IF v_last_id IS NOT NULL
     AND (v_last_order, v_last_id) >= (v_next_first_order, v_next_first_id) THEN
    RAISE EXCEPTION 'words would fall out of order' USING ERRCODE = 'SP002';
  END IF;

  IF p_text IS NULL OR p_text !~ '\S' THEN
    RAISE EXCEPTION 'the joined segment needs text' USING ERRCODE = 'SP003';
  END IF;

  -- Words first: deleting the segment would cascade to them.
  UPDATE public.words SET segment_id = p_segment_id WHERE segment_id = p_next_segment_id;
  DELETE FROM public.segments WHERE id = p_next_segment_id;

  UPDATE public.segments
  SET text = p_text,
      is_edited = true,
      revision = revision + 1,
      end_ms = GREATEST(v_first.end_ms, v_next.end_ms)
  WHERE id = p_segment_id
  RETURNING * INTO v_first;

  RETURN v_first;
END;
$$;


ALTER FUNCTION "public"."rejoin_segments"("p_segment_id" "uuid", "p_expected_revision" integer, "p_next_segment_id" "uuid", "p_expected_next_revision" integer, "p_next_first_word_id" "uuid", "p_text" "text", "p_expected_text" "text", "p_expected_next_text" "text", "p_expected_speaker_id" "uuid", "p_expected_next_speaker_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."remove_person_from_transcript"("p_person_id" "uuid", "p_transcript_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
  v_changes jsonb;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;
  PERFORM public.require_completed_transcript(p_transcript_id, v_user);
  -- Merge and delete lock the person FOR UPDATE, so this waits for either to
  -- finish and then finds the person gone. Without it, a merge committing
  -- between the read and the move below would pass the segment guard, since a
  -- merge relinks speakers and leaves segments where they are.
  PERFORM 1 FROM public.people WHERE id = p_person_id AND user_id = v_user FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'person not found' USING ERRCODE = 'SP001'; END IF;

  SELECT jsonb_agg(jsonb_build_object(
      'segment_id', sg.id, 'expected_speaker_id', sg.speaker_id,
      'expected_revision', sg.revision, 'speaker_id', home.id)
    ORDER BY sg.start_ms, sg.id)
  INTO v_changes
  FROM public.segments AS sg
  JOIN public.speakers AS sp ON sp.transcript_id = sg.transcript_id AND sp.id = sg.speaker_id
  LEFT JOIN public.speakers AS home
    ON home.transcript_id = sg.transcript_id AND home.diarization_index = sg.diarization_index
  WHERE sg.transcript_id = p_transcript_id AND sp.person_id = p_person_id;

  IF v_changes IS NULL THEN
    RAISE EXCEPTION 'person has no segments in this transcript' USING ERRCODE = 'SP002';
  END IF;

  -- Locks the segments and checks each still holds the speaker read above.
  PERFORM 1 FROM public.apply_segment_speaker_changes(p_transcript_id, v_changes);
  RETURN v_changes;
END;
$$;


ALTER FUNCTION "public"."remove_person_from_transcript"("p_person_id" "uuid", "p_transcript_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."remove_transcript_tag"("p_transcript_id" "uuid", "p_tag_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;
  PERFORM 1 FROM public.tags WHERE id = p_tag_id AND user_id = v_user FOR SHARE;
  DELETE FROM public.transcript_tags
  WHERE transcript_id = p_transcript_id AND tag_id = p_tag_id AND user_id = v_user;
END;
$$;


ALTER FUNCTION "public"."remove_transcript_tag"("p_transcript_id" "uuid", "p_tag_id" "uuid") OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."organisations" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "organisations_name_valid" CHECK ((("name" = "btrim"("name")) AND (("char_length"("name") >= 1) AND ("char_length"("name") <= 50))))
);


ALTER TABLE "public"."organisations" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."rename_organisation"("p_organisation_id" "uuid", "p_expected_name" "text", "p_name" "text") RETURNS "public"."organisations"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $_$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
  v_name text := regexp_replace(p_name, '^\s+|\s+$', '', 'g');
  v_organisation public.organisations;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;
  -- Mirrors TEXT_LIMITS.organisationName in frontend/contracts/limits.ts.
  IF v_name IS NULL OR char_length(v_name) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'organisation names must be 1 to 50 characters' USING ERRCODE = 'SP003';
  END IF;
  SELECT * INTO v_organisation FROM public.organisations
  WHERE id = p_organisation_id AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'organisation not found' USING ERRCODE = 'SP001'; END IF;
  IF v_organisation.name IS DISTINCT FROM p_expected_name THEN
    RAISE EXCEPTION 'organisation name changed since it was read' USING ERRCODE = 'SP002';
  END IF;
  UPDATE public.organisations SET name = v_name
  WHERE id = p_organisation_id RETURNING * INTO v_organisation;
  RETURN v_organisation;
END;
$_$;


ALTER FUNCTION "public"."rename_organisation"("p_organisation_id" "uuid", "p_expected_name" "text", "p_name" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."rename_person_guarded"("p_person_id" "uuid", "p_expected_name" "text", "p_name" "text") RETURNS "public"."people"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $_$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
  v_name text := regexp_replace(p_name, '^\s+|\s+$', '', 'g');
  v_person public.people;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;
  IF v_name IS NULL OR char_length(v_name) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'invalid person name' USING ERRCODE = 'SP003';
  END IF;
  SELECT * INTO v_person FROM public.people
  WHERE id = p_person_id AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'person not found' USING ERRCODE = 'SP001'; END IF;
  IF v_person.name = v_name THEN RETURN v_person; END IF;
  IF v_person.name IS DISTINCT FROM p_expected_name THEN
    RAISE EXCEPTION 'person name changed since it was read' USING ERRCODE = 'SP002';
  END IF;
  UPDATE public.people SET name = v_name WHERE id = p_person_id RETURNING * INTO v_person;
  RETURN v_person;
END;
$_$;


ALTER FUNCTION "public"."rename_person_guarded"("p_person_id" "uuid", "p_expected_name" "text", "p_name" "text") OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."tags" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "color" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "tags_color_valid" CHECK (("color" = ANY ("public"."speaker_palette"()))),
    CONSTRAINT "tags_name_valid" CHECK ((("name" = "btrim"("name")) AND (("char_length"("name") >= 1) AND ("char_length"("name") <= 50))))
);


ALTER TABLE "public"."tags" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."rename_tag"("p_tag_id" "uuid", "p_expected_name" "text", "p_name" "text") RETURNS "public"."tags"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $_$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
  v_name text := regexp_replace(p_name, '^\s+|\s+$', '', 'g');
  v_tag public.tags;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;
  IF v_name IS NULL OR char_length(v_name) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'tag names must be 1 to 50 characters' USING ERRCODE = 'SP003';
  END IF;
  SELECT * INTO v_tag FROM public.tags WHERE id = p_tag_id AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'tag not found' USING ERRCODE = 'SP001'; END IF;
  IF v_tag.name = v_name THEN RETURN v_tag; END IF;
  IF v_tag.name IS DISTINCT FROM p_expected_name THEN
    RAISE EXCEPTION 'tag name changed since it was read' USING ERRCODE = 'SP002';
  END IF;
  UPDATE public.tags SET name = v_name WHERE id = p_tag_id RETURNING * INTO v_tag;
  RETURN v_tag;
END;
$_$;


ALTER FUNCTION "public"."rename_tag"("p_tag_id" "uuid", "p_expected_name" "text", "p_name" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."require_completed_transcript"("p_transcript_id" "uuid", "p_user_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_status text;
BEGIN
  PERFORM public.lock_speaker_identity_writes(p_user_id);
  SELECT status INTO v_status FROM public.transcripts
  WHERE id = p_transcript_id AND user_id = p_user_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'transcript not found' USING ERRCODE = 'SP001'; END IF;
  IF v_status IS DISTINCT FROM 'completed' THEN
    RAISE EXCEPTION 'speaker changes require a completed transcript' USING ERRCODE = 'SP004';
  END IF;
END;
$$;


ALTER FUNCTION "public"."require_completed_transcript"("p_transcript_id" "uuid", "p_user_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."restore_created_person"("p_transcript_id" "uuid", "p_person_id" "uuid", "p_name" "text", "p_preferred_color" "text", "p_speaker_id" "uuid", "p_changes" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $_$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
  v_name text := regexp_replace(p_name, '^\s+|\s+$', '', 'g');
  v_speaker public.speakers;
  v_person public.people;
  v_assignments jsonb;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;
  IF p_person_id IS NULL OR p_speaker_id IS NULL OR p_changes IS NULL
     OR jsonb_typeof(p_changes) <> 'array' OR jsonb_array_length(p_changes) = 0 THEN
    RAISE EXCEPTION 'person, speaker and changes are required' USING ERRCODE = 'SP003';
  END IF;
  PERFORM public.require_completed_transcript(p_transcript_id, v_user);
  SELECT * INTO v_person FROM public.people WHERE id = p_person_id FOR UPDATE;
  IF FOUND THEN
    IF v_person.user_id <> v_user THEN
      RAISE EXCEPTION 'person id is already in use' USING ERRCODE = 'SP003';
    END IF;
    IF v_person.updated_at <> v_person.created_at OR v_person.name IS DISTINCT FROM v_name
       OR v_person.preferred_color IS DISTINCT FROM p_preferred_color
       OR NOT EXISTS (
         SELECT 1 FROM public.speakers
         WHERE id = p_speaker_id AND transcript_id = p_transcript_id AND user_id = v_user
           AND person_id = p_person_id
       )
       OR EXISTS (
         SELECT 1 FROM jsonb_to_recordset(p_changes) AS c(segment_id uuid)
         LEFT JOIN public.segments AS sg ON sg.id = c.segment_id
         WHERE sg.speaker_id IS DISTINCT FROM p_speaker_id
       ) THEN
      RAISE EXCEPTION 'person changed since it was restored' USING ERRCODE = 'SP002';
    END IF;
    SELECT * INTO v_speaker FROM public.speakers WHERE id = p_speaker_id;
  ELSE
    SELECT * INTO v_speaker FROM public.speakers WHERE id = p_speaker_id
      AND transcript_id = p_transcript_id AND user_id = v_user FOR UPDATE;
    IF NOT FOUND OR v_speaker.person_id IS NOT NULL OR v_speaker.custom_label IS NOT NULL
      OR v_speaker.diarization_index IS NOT NULL
      OR EXISTS (SELECT 1 FROM public.segments WHERE speaker_id = p_speaker_id) THEN
      RAISE EXCEPTION 'speaker changed since it was read' USING ERRCODE = 'SP002';
    END IF;
    INSERT INTO public.people(id, user_id, name, preferred_color)
      VALUES(p_person_id, v_user, v_name, p_preferred_color) RETURNING * INTO v_person;
    UPDATE public.speakers SET person_id = p_person_id WHERE id = p_speaker_id RETURNING * INTO v_speaker;
  END IF;
  SELECT COALESCE(jsonb_agg(to_jsonb(a)), '[]'::jsonb) INTO v_assignments
  FROM public.apply_segment_speaker_changes(p_transcript_id,
    (SELECT jsonb_agg(e || jsonb_build_object('speaker_id', p_speaker_id)) FROM jsonb_array_elements(p_changes) e)) a;
  RETURN jsonb_build_object('speaker', to_jsonb(v_speaker), 'person', to_jsonb(v_person), 'assignments', v_assignments);
END;
$_$;


ALTER FUNCTION "public"."restore_created_person"("p_transcript_id" "uuid", "p_person_id" "uuid", "p_name" "text", "p_preferred_color" "text", "p_speaker_id" "uuid", "p_changes" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."save_transcript_segments"("p_transcript_id" "uuid", "p_job_id" "uuid", "p_payload" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
    v_user_id UUID;
    v_transcript_status TEXT;
    v_job_status TEXT;
    v_num INT;
    v_speaker_id UUID;
    v_ordinal INT;
    v_segment_count INT := 0;
    v_word_count INT := 0;
    v_max_end_ms INT := 0;
BEGIN
    SELECT user_id INTO v_user_id FROM public.transcripts WHERE id = p_transcript_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'transcript not found' USING ERRCODE = 'SP001'; END IF;
    PERFORM public.lock_speaker_identity_writes(v_user_id);

    -- The row lock serialises ordinal allocation with create_transcript_speaker,
    -- and the checks below with completion.
    SELECT t.user_id, t.status INTO v_user_id, v_transcript_status
    FROM public.transcripts AS t
    WHERE t.id = p_transcript_id
    FOR NO KEY UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'transcript not found' USING ERRCODE = 'SP001';
    END IF;

    -- One active job per transcript, so a processing job is the running attempt.
    SELECT j.status INTO v_job_status
    FROM public.jobs AS j
    WHERE j.id = p_job_id AND j.transcript_id = p_transcript_id;

    IF v_transcript_status = 'completed' OR v_job_status IS DISTINCT FROM 'processing' THEN
        RAISE EXCEPTION 'only the running attempt may save segments' USING ERRCODE = 'SP005';
    END IF;

    -- 1. Delete existing transcript content for this transcript.
    --    words.segment_id FK has ON DELETE CASCADE, so word rows go with them.
    DELETE FROM public.segments WHERE transcript_id = p_transcript_id;

    -- 2. Resolve each diarization index, from the speaker list or from any
    --    segment, to a transcript speaker. A re-run reuses the speaker already
    --    holding that index. A new speaker takes ordinal = index + 1, unless an
    --    earlier speaker (a legacy row or one made by a correction) already
    --    holds that ordinal; then the next free one.
    DROP TABLE IF EXISTS tmp_speaker_mapping;
    CREATE TEMP TABLE tmp_speaker_mapping (
        speaker_num INT PRIMARY KEY,
        speaker_id UUID NOT NULL
    ) ON COMMIT DROP;

    FOR v_num IN
        SELECT n.num
        FROM (
            SELECT x.num
            FROM jsonb_to_recordset(COALESCE(p_payload->'speakers', '[]'::jsonb)) AS x(num INT)
            UNION
            SELECT s.speaker_num
            FROM jsonb_to_recordset(COALESCE(p_payload->'segments', '[]'::jsonb)) AS s(speaker_num INT)
        ) AS n
        WHERE n.num IS NOT NULL
        ORDER BY n.num
    LOOP
        SELECT sp.id INTO v_speaker_id
        FROM public.speakers AS sp
        WHERE sp.transcript_id = p_transcript_id
          AND sp.diarization_index = v_num;

        IF NOT FOUND THEN
            IF EXISTS (
                SELECT 1 FROM public.speakers AS sp
                WHERE sp.transcript_id = p_transcript_id AND sp.ordinal = v_num + 1
            ) THEN
                SELECT COALESCE(max(sp.ordinal), -1) + 1 INTO v_ordinal
                FROM public.speakers AS sp
                WHERE sp.transcript_id = p_transcript_id;
            ELSE
                v_ordinal := v_num + 1;
            END IF;

            INSERT INTO public.speakers (transcript_id, user_id, ordinal, diarization_index)
            VALUES (p_transcript_id, v_user_id, v_ordinal, v_num)
            RETURNING id INTO v_speaker_id;
        END IF;

        INSERT INTO tmp_speaker_mapping (speaker_num, speaker_id)
        VALUES (v_num, v_speaker_id);
    END LOOP;

    -- 3. Insert segments. speaker_num is the join key; LEFT JOIN keeps a
    --    segment with no speaker_num, unassigned.
    WITH inserted_segments AS (
        INSERT INTO public.segments (
            id,
            transcript_id,
            speaker_id,
            start_ms,
            end_ms,
            text,
            is_filler,
            algo_version,
            diarization_index
        )
        SELECT
            s.id,
            p_transcript_id,
            m.speaker_id,
            s.start_ms,
            s.end_ms,
            s.text,
            s.is_filler,
            s.algo_version,
            s.speaker_num
        FROM jsonb_to_recordset(COALESCE(p_payload->'segments', '[]'::jsonb))
            AS s(
                id UUID,
                speaker_num INT,
                start_ms INT,
                end_ms INT,
                text TEXT,
                is_filler BOOLEAN,
                algo_version TEXT
            )
        LEFT JOIN tmp_speaker_mapping AS m ON m.speaker_num = s.speaker_num
        RETURNING id, end_ms
    )
    SELECT COUNT(*)::INT, COALESCE(MAX(end_ms), 0)::INT
    INTO v_segment_count, v_max_end_ms
    FROM inserted_segments;

    -- 4. Insert words for all segments in a single statement.
    WITH inserted_words AS (
        INSERT INTO public.words (
            segment_id,
            start_ms,
            end_ms,
            text,
            confidence,
            order_index,
            speaker,
            speaker_confidence,
            punctuated_text,
            paragraph_index,
            sentence_end
        )
        SELECT
            (seg->>'id')::UUID,
            w.start_ms,
            w.end_ms,
            w.text,
            w.confidence,
            w.order_index,
            w.speaker,
            w.speaker_confidence,
            w.punctuated_text,
            w.paragraph_index,
            w.sentence_end
        FROM jsonb_array_elements(COALESCE(p_payload->'segments', '[]'::jsonb)) AS seg
        CROSS JOIN LATERAL jsonb_to_recordset(COALESCE(seg->'words', '[]'::jsonb))
            AS w(
                start_ms INT,
                end_ms INT,
                text TEXT,
                confidence REAL,
                order_index INT,
                speaker INT,
                speaker_confidence REAL,
                punctuated_text TEXT,
                paragraph_index INT,
                sentence_end BOOLEAN
            )
        RETURNING 1
    )
    SELECT COUNT(*)::INT INTO v_word_count FROM inserted_words;

    RETURN jsonb_build_object(
        'segment_count', v_segment_count,
        'word_count', v_word_count,
        'duration_ms', v_max_end_ms
    );
END;
$$;


ALTER FUNCTION "public"."save_transcript_segments"("p_transcript_id" "uuid", "p_job_id" "uuid", "p_payload" "jsonb") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."save_transcript_segments"("p_transcript_id" "uuid", "p_job_id" "uuid", "p_payload" "jsonb") IS 'Atomically replaces the transcript content (segments + words) for a transcript
from a JSONB payload built by the Inngest webhook handler, creating transcript
speakers keyed on (transcript_id, diarization_index). Never creates people.
Refused (SP005) once the transcript is completed, or unless p_job_id is the
transcript''s job and still processing.';



CREATE OR REPLACE FUNCTION "public"."set_person_color"("p_person_id" "uuid", "p_expected_color" "text", "p_color" "text") RETURNS "public"."people"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
  v_person public.people;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;
  IF p_color IS NULL OR NOT (p_color = ANY (public.speaker_palette())) THEN
    RAISE EXCEPTION 'choose a palette colour' USING ERRCODE = 'SP003';
  END IF;
  SELECT * INTO v_person FROM public.people
  WHERE id = p_person_id AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'person not found' USING ERRCODE = 'SP001'; END IF;
  IF v_person.preferred_color IS DISTINCT FROM p_expected_color THEN
    RAISE EXCEPTION 'colour changed since it was read' USING ERRCODE = 'SP002';
  END IF;
  UPDATE public.people SET preferred_color = p_color
  WHERE id = p_person_id RETURNING * INTO v_person;
  RETURN v_person;
END;
$$;


ALTER FUNCTION "public"."set_person_color"("p_person_id" "uuid", "p_expected_color" "text", "p_color" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_person_hidden"("p_person_id" "uuid", "p_hidden" boolean) RETURNS "public"."people"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
  v_person public.people;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;
  IF p_hidden IS NULL THEN RAISE EXCEPTION 'hidden must be true or false' USING ERRCODE = 'SP003'; END IF;
  UPDATE public.people SET hidden = p_hidden
  WHERE id = p_person_id AND user_id = v_user RETURNING * INTO v_person;
  IF NOT FOUND THEN RAISE EXCEPTION 'person not found' USING ERRCODE = 'SP001'; END IF;
  RETURN v_person;
END;
$$;


ALTER FUNCTION "public"."set_person_hidden"("p_person_id" "uuid", "p_hidden" boolean) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_person_organisation"("p_person_id" "uuid", "p_expected_organisation_id" "uuid", "p_organisation_id" "uuid" DEFAULT NULL::"uuid", "p_new_organisation_name" "text" DEFAULT NULL::"text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $_$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
  v_name text := regexp_replace(p_new_organisation_name, '^\s+|\s+$', '', 'g');
  v_person public.people;
  v_organisation public.organisations;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;
  IF p_organisation_id IS NOT NULL AND p_new_organisation_name IS NOT NULL THEN
    RAISE EXCEPTION 'choose an existing or a new organisation, not both' USING ERRCODE = 'SP003';
  END IF;
  -- Mirrors TEXT_LIMITS.organisationName in frontend/contracts/limits.ts.
  IF p_new_organisation_name IS NOT NULL AND char_length(v_name) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'organisation names must be 1 to 50 characters' USING ERRCODE = 'SP003';
  END IF;

  SELECT * INTO v_person FROM public.people
  WHERE id = p_person_id AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'person not found' USING ERRCODE = 'SP001'; END IF;
  IF v_person.organisation_id IS DISTINCT FROM p_expected_organisation_id THEN
    RAISE EXCEPTION 'organisation changed since it was read' USING ERRCODE = 'SP002';
  END IF;

  IF p_organisation_id IS NOT NULL THEN
    SELECT * INTO v_organisation FROM public.organisations
    WHERE id = p_organisation_id AND user_id = v_user;
    IF NOT FOUND THEN RAISE EXCEPTION 'organisation not found' USING ERRCODE = 'SP001'; END IF;
  ELSIF v_name IS NOT NULL THEN
    INSERT INTO public.organisations (user_id, name) VALUES (v_user, v_name) ON CONFLICT DO NOTHING;
    SELECT * INTO v_organisation FROM public.organisations
    WHERE user_id = v_user AND lower(name) = lower(v_name);
  END IF;

  UPDATE public.people SET organisation_id = v_organisation.id
  WHERE id = p_person_id RETURNING * INTO v_person;

  RETURN jsonb_build_object(
    'person', to_jsonb(v_person),
    'organisation', CASE WHEN v_organisation.id IS NULL THEN NULL ELSE to_jsonb(v_organisation) END
  );
END;
$_$;


ALTER FUNCTION "public"."set_person_organisation"("p_person_id" "uuid", "p_expected_organisation_id" "uuid", "p_organisation_id" "uuid", "p_new_organisation_name" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_segment_texts_guarded"("p_edits" "jsonb") RETURNS SETOF "public"."segments"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
DECLARE
  v_edit jsonb;
  v_row public.segments;
BEGIN
  IF (SELECT public.current_user_id()) IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;
  IF p_edits IS NULL OR jsonb_typeof(p_edits) <> 'array' OR jsonb_array_length(p_edits) = 0 THEN
    RAISE EXCEPTION 'edits must be a non-empty array' USING ERRCODE = 'SP003';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_edits) e WHERE jsonb_typeof(e) <> 'object'
    OR NOT (e ?& ARRAY['segment_id', 'expected_revision', 'expected_text', 'text'])
    OR jsonb_typeof(e->'segment_id') <> 'string' OR jsonb_typeof(e->'expected_revision') <> 'number'
    OR jsonb_typeof(e->'expected_text') <> 'string' OR jsonb_typeof(e->'text') <> 'string')
    OR (SELECT count(DISTINCT e->>'segment_id') FROM jsonb_array_elements(p_edits) e) <> jsonb_array_length(p_edits) THEN
    RAISE EXCEPTION 'invalid or duplicate edits' USING ERRCODE = 'SP003';
  END IF;
  -- In id order, so concurrent calls cannot deadlock.
  FOR v_edit IN SELECT e FROM jsonb_array_elements(p_edits) e ORDER BY (e->>'segment_id')::uuid LOOP
    UPDATE public.segments sg SET text = v_edit->>'text', is_edited = true
    WHERE sg.id = (v_edit->>'segment_id')::uuid
      AND sg.revision = (v_edit->>'expected_revision')::integer
      AND (sg.text = v_edit->>'expected_text' OR sg.text = v_edit->>'text')
      AND EXISTS (SELECT 1 FROM public.transcripts t WHERE t.id = sg.transcript_id AND t.user_id = (SELECT public.current_user_id()))
    RETURNING sg.* INTO v_row;
    IF NOT FOUND THEN RAISE EXCEPTION 'segment text changed since it was read' USING ERRCODE = 'SP002'; END IF;
    RETURN NEXT v_row;
  END LOOP;
END;
$$;


ALTER FUNCTION "public"."set_segment_texts_guarded"("p_edits" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_speaker_custom_label"("p_speaker_id" "uuid", "p_expected_custom_label" "text", "p_custom_label" "text") RETURNS "public"."speakers"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $_$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
  v_label text := NULLIF(regexp_replace(p_custom_label, '^\s+|\s+$', '', 'g'), '');
  v_speaker public.speakers;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;
  IF v_label IS NULL OR char_length(v_label) > 50 THEN
    RAISE EXCEPTION 'speaker names must be 1 to 50 characters' USING ERRCODE = 'SP003';
  END IF;
  SELECT * INTO v_speaker FROM public.speakers WHERE id = p_speaker_id AND user_id = v_user;
  IF NOT FOUND THEN RAISE EXCEPTION 'speaker not found' USING ERRCODE = 'SP001'; END IF;
  PERFORM public.require_completed_transcript(v_speaker.transcript_id, v_user);
  SELECT * INTO v_speaker FROM public.speakers WHERE id = p_speaker_id AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'speaker not found' USING ERRCODE = 'SP001'; END IF;
  IF v_speaker.diarization_index IS NOT NULL THEN
    RAISE EXCEPTION 'a detected speaker has no name of its own' USING ERRCODE = 'SP003';
  END IF;
  IF v_speaker.person_id IS NULL AND v_speaker.custom_label = v_label THEN RETURN v_speaker; END IF;
  IF v_speaker.person_id IS NOT NULL OR v_speaker.custom_label IS DISTINCT FROM p_expected_custom_label THEN
    RAISE EXCEPTION 'speaker changed since it was read' USING ERRCODE = 'SP002';
  END IF;
  UPDATE public.speakers SET custom_label = v_label WHERE id = p_speaker_id RETURNING * INTO v_speaker;
  RETURN v_speaker;
END;
$_$;


ALTER FUNCTION "public"."set_speaker_custom_label"("p_speaker_id" "uuid", "p_expected_custom_label" "text", "p_custom_label" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_tag_color"("p_tag_id" "uuid", "p_expected_color" "text", "p_color" "text") RETURNS "public"."tags"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
  v_tag public.tags;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;
  IF p_color IS NULL OR NOT (p_color = ANY (public.speaker_palette())) THEN
    RAISE EXCEPTION 'choose a palette colour' USING ERRCODE = 'SP003';
  END IF;
  SELECT * INTO v_tag FROM public.tags WHERE id = p_tag_id AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'tag not found' USING ERRCODE = 'SP001'; END IF;
  IF v_tag.color = p_color THEN RETURN v_tag; END IF;
  IF v_tag.color IS DISTINCT FROM p_expected_color THEN
    RAISE EXCEPTION 'tag colour changed since it was read' USING ERRCODE = 'SP002';
  END IF;
  UPDATE public.tags SET color = p_color WHERE id = p_tag_id RETURNING * INTO v_tag;
  RETURN v_tag;
END;
$$;


ALTER FUNCTION "public"."set_tag_color"("p_tag_id" "uuid", "p_expected_color" "text", "p_color" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sorted_distinct"("p_values" "anyarray") RETURNS "anyarray"
    LANGUAGE "sql" IMMUTABLE
    SET "search_path" TO 'public'
    AS $$
  SELECT ARRAY(SELECT DISTINCT v FROM unnest(p_values) AS v WHERE v IS NOT NULL ORDER BY v);
$$;


ALTER FUNCTION "public"."sorted_distinct"("p_values" "anyarray") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."split_segment"("p_segment_id" "uuid", "p_expected_revision" integer, "p_split_word_id" "uuid", "p_first_text" "text", "p_second_text" "text", "p_new_segment_id" "uuid", "p_expected_text" "text", "p_expected_speaker_id" "uuid") RETURNS SETOF "public"."segments"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
  v_transcript_id uuid;
  v_segment public.segments;
  v_new public.segments;
  v_split_order integer;
  v_first_end integer;
  v_new_start integer;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_segment_id IS NULL OR p_expected_revision IS NULL
     OR p_split_word_id IS NULL OR p_new_segment_id IS NULL THEN
    RAISE EXCEPTION 'segment, revision, split word and new segment id are required'
      USING ERRCODE = 'SP003';
  END IF;

  SELECT sg.transcript_id INTO v_transcript_id
  FROM public.segments AS sg
  JOIN public.transcripts AS t ON t.id = sg.transcript_id
  WHERE sg.id = p_segment_id AND t.user_id = v_user;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'segment not found' USING ERRCODE = 'SP001';
  END IF;

  PERFORM public.require_completed_transcript(v_transcript_id, v_user);

  SELECT * INTO v_segment
  FROM public.segments
  WHERE id = p_segment_id AND transcript_id = v_transcript_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'segment not found' USING ERRCODE = 'SP001';
  END IF;

  -- Replay. The new id is only ever made by this call, so finding it means the
  -- split happened; it counts as this call's result only while both halves
  -- still hold what it wrote. Text and speaker edits leave revisions alone, so
  -- they are checked too. The lookup stays inside the caller's transcript.
  IF EXISTS (SELECT 1 FROM public.segments WHERE id = p_new_segment_id) THEN
    SELECT * INTO v_new
    FROM public.segments
    WHERE id = p_new_segment_id AND transcript_id = v_transcript_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'new segment id is already in use' USING ERRCODE = 'SP003';
    END IF;
    IF v_new.revision = 0
       AND v_segment.revision = p_expected_revision + 1
       AND v_segment.text IS NOT DISTINCT FROM p_first_text
       AND v_new.text IS NOT DISTINCT FROM p_second_text
       AND v_segment.speaker_id IS NOT DISTINCT FROM p_expected_speaker_id
       AND v_new.speaker_id IS NOT DISTINCT FROM p_expected_speaker_id
       AND EXISTS (
         SELECT 1 FROM public.words AS w
         WHERE w.id = p_split_word_id AND w.segment_id = p_new_segment_id
       ) THEN
      RETURN QUERY
      SELECT * FROM public.segments AS sg
      WHERE sg.id IN (p_segment_id, p_new_segment_id)
      ORDER BY sg.start_ms, sg.id;
      RETURN;
    END IF;
    RAISE EXCEPTION 'segment changed since it was split' USING ERRCODE = 'SP002';
  END IF;

  IF v_segment.revision <> p_expected_revision
     OR v_segment.text IS DISTINCT FROM p_expected_text
     OR v_segment.speaker_id IS DISTINCT FROM p_expected_speaker_id THEN
    RAISE EXCEPTION 'segment changed since it was read' USING ERRCODE = 'SP002';
  END IF;

  IF p_first_text IS NULL OR p_second_text IS NULL
     OR p_first_text !~ '\S' OR p_second_text !~ '\S' THEN
    RAISE EXCEPTION 'both halves need text' USING ERRCODE = 'SP003';
  END IF;

  SELECT w.order_index INTO v_split_order
  FROM public.words AS w
  WHERE w.id = p_split_word_id AND w.segment_id = p_segment_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'split word is not in this segment' USING ERRCODE = 'SP003';
  END IF;

  -- Words are in (order_index, id) order, as the editor reads them.
  SELECT max(w.end_ms) INTO v_first_end
  FROM public.words AS w
  WHERE w.segment_id = p_segment_id
    AND (w.order_index, w.id) < (v_split_order, p_split_word_id);
  IF v_first_end IS NULL THEN
    RAISE EXCEPTION 'the first half needs a spoken word' USING ERRCODE = 'SP003';
  END IF;

  SELECT min(w.start_ms) INTO v_new_start
  FROM public.words AS w
  WHERE w.segment_id = p_segment_id
    AND (w.order_index, w.id) >= (v_split_order, p_split_word_id);

  -- The halves must stay side by side in display order, (start_ms, id). With
  -- equal start times the random new id would otherwise decide which comes
  -- first, and a segment starting between them would end up in the middle.
  IF (v_new_start, p_new_segment_id) <= (v_segment.start_ms, v_segment.id)
     OR EXISTS (
       SELECT 1 FROM public.segments AS sg
       WHERE sg.transcript_id = v_transcript_id
         AND sg.id <> p_segment_id
         AND (sg.start_ms, sg.id) > (v_segment.start_ms, v_segment.id)
         AND (sg.start_ms, sg.id) < (v_new_start, p_new_segment_id)
     ) THEN
    RAISE EXCEPTION 'the halves would not stay in order' USING ERRCODE = 'SP003';
  END IF;

  INSERT INTO public.segments (
    id, transcript_id, speaker_id, diarization_index, start_ms, end_ms,
    text, is_edited, is_filler, algo_version, revision
  )
  VALUES (
    p_new_segment_id, v_transcript_id, v_segment.speaker_id, v_segment.diarization_index,
    v_new_start, v_segment.end_ms, p_second_text, true, v_segment.is_filler,
    v_segment.algo_version, 0
  );

  UPDATE public.words AS w
  SET segment_id = p_new_segment_id
  WHERE w.segment_id = p_segment_id
    AND (w.order_index, w.id) >= (v_split_order, p_split_word_id);

  UPDATE public.segments
  SET text = p_first_text, is_edited = true, revision = revision + 1, end_ms = v_first_end
  WHERE id = p_segment_id;

  RETURN QUERY
  SELECT * FROM public.segments AS sg
  WHERE sg.id IN (p_segment_id, p_new_segment_id)
  ORDER BY sg.start_ms, sg.id;
END;
$$;


ALTER FUNCTION "public"."split_segment"("p_segment_id" "uuid", "p_expected_revision" integer, "p_split_word_id" "uuid", "p_first_text" "text", "p_second_text" "text", "p_new_segment_id" "uuid", "p_expected_text" "text", "p_expected_speaker_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."transcript_delete_inventory"("p_ids" "uuid"[]) RETURNS TABLE("media_keys" "text"[], "waveform_keys" "text"[], "result_keys" "text"[])
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    COALESCE(array_agg(f.name ORDER BY f.name) FILTER (WHERE f.bucket_id = 'media'), '{}'::text[]),
    COALESCE(array_agg(f.name ORDER BY f.name) FILTER (WHERE f.bucket_id = 'waveforms'), '{}'::text[]),
    COALESCE(array_agg(f.name ORDER BY f.name) FILTER (WHERE f.bucket_id = 'transcription-results'), '{}'::text[])
  FROM public.transcript_folder_objects(v_user, p_ids) AS f;
END;
$$;


ALTER FUNCTION "public"."transcript_delete_inventory"("p_ids" "uuid"[]) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."transcript_folder_objects"("p_user" "uuid", "p_transcript_ids" "uuid"[]) RETURNS TABLE("bucket_id" "text", "name" "text")
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  SELECT o.bucket_id, o.name
  FROM unnest(p_transcript_ids) AS t(id)
  CROSS JOIN LATERAL (SELECT p_user::text || '/' || t.id::text || '/' AS prefix) AS f
  JOIN storage.objects AS o
    ON o.bucket_id IN ('media', 'waveforms', 'transcription-results')
    -- starts_with(name, prefix) as a range ('/' + 1 = '0'), so the
    -- (bucket_id, name COLLATE "C") index serves it.
    AND o.name COLLATE "C" >= f.prefix
    AND o.name COLLATE "C" < left(f.prefix, -1) || '0';
$$;


ALTER FUNCTION "public"."transcript_folder_objects"("p_user" "uuid", "p_transcript_ids" "uuid"[]) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."transcripts_project_guard"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_deleting_at timestamptz;
BEGIN
  -- Leaving a project: deleting the transcript or moving it out.
  IF TG_OP <> 'INSERT' AND OLD.project_id IS NOT NULL
     AND (TG_OP = 'DELETE' OR NEW.project_id IS DISTINCT FROM OLD.project_id) THEN
    SELECT p.deleting_at
      INTO v_deleting_at
      FROM public.projects AS p
      WHERE p.id = OLD.project_id
        AND p.user_id = OLD.user_id
      FOR SHARE;

    -- Only finish_project_delete (owned by postgres) may delete rows in a marked branch.
    IF v_deleting_at IS NOT NULL
       AND NOT (TG_OP = 'DELETE' AND current_user IN ('postgres', 'supabase_admin')) THEN
      RAISE EXCEPTION 'project is being deleted' USING ERRCODE = 'PJ002';
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  -- Entering a project, or linking a file to a transcript inside one.
  IF NEW.project_id IS NOT NULL AND (
    TG_OP = 'INSERT' OR
    NEW.project_id IS DISTINCT FROM OLD.project_id OR
    NEW.source_object_key IS DISTINCT FROM OLD.source_object_key OR
    NEW.waveform_object_key IS DISTINCT FROM OLD.waveform_object_key
  ) THEN
    SELECT p.deleting_at
      INTO v_deleting_at
      FROM public.projects AS p
      WHERE p.id = NEW.project_id
        AND p.user_id = NEW.user_id
      FOR SHARE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'project not found' USING ERRCODE = 'PJ001';
    END IF;
    IF v_deleting_at IS NOT NULL THEN
      RAISE EXCEPTION 'project is being deleted' USING ERRCODE = 'PJ002';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."transcripts_project_guard"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."transition_job_status"("p_job_id" "uuid", "p_to_status" "text", "p_extra_fields" "jsonb" DEFAULT '{}'::"jsonb", "p_metadata" "jsonb" DEFAULT '{}'::"jsonb", "p_context" "text" DEFAULT NULL::"text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_current_status TEXT;
  v_transcript_id UUID;
  v_valid_targets TEXT[];
  v_rows_updated INT;
  v_caller_uid UUID;
  v_unknown_field TEXT;
BEGIN
  SELECT k INTO v_unknown_field
  FROM jsonb_object_keys(COALESCE(p_extra_fields, '{}'::jsonb)) AS k
  WHERE k NOT IN (
    'finished_at', 'started_at', 'inngest_event_id',
    'error_message', 'error_type', 'error_detail'
  )
  LIMIT 1;
  IF v_unknown_field IS NOT NULL THEN
    RETURN jsonb_build_object('outcome', 'invalid', 'error', format('Unknown job field: %s', v_unknown_field));
  END IF;

  SELECT status, transcript_id INTO v_current_status, v_transcript_id
  FROM public.jobs WHERE id = p_job_id FOR UPDATE;

  IF v_current_status IS NULL THEN
    RETURN jsonb_build_object('outcome', 'invalid', 'error', 'Job not found');
  END IF;

  v_caller_uid := (SELECT public.current_user_id());
  IF v_caller_uid IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.transcripts WHERE id = v_transcript_id AND user_id = v_caller_uid
    ) THEN
      RETURN jsonb_build_object('outcome', 'invalid', 'error', 'Not authorized');
    END IF;
  END IF;

  IF v_current_status = p_to_status THEN
    RETURN jsonb_build_object('outcome', 'noop', 'previous_status', v_current_status);
  END IF;

  v_valid_targets := CASE v_current_status
    WHEN 'queued' THEN ARRAY['processing', 'completed', 'error']
    WHEN 'processing' THEN ARRAY['completed', 'error']
    WHEN 'error' THEN ARRAY['completed']
    ELSE ARRAY[]::TEXT[]
  END;

  IF NOT (p_to_status = ANY(v_valid_targets)) THEN
    RETURN jsonb_build_object(
      'outcome', 'invalid',
      'error', format('Invalid transition: %s -> %s', v_current_status, p_to_status),
      'previous_status', v_current_status
    );
  END IF;

  -- A job that completes, including one recovered from error, carries no error.
  UPDATE public.jobs SET
    status = p_to_status,
    finished_at = COALESCE((p_extra_fields->>'finished_at')::timestamptz, finished_at),
    started_at = COALESCE((p_extra_fields->>'started_at')::timestamptz, started_at),
    inngest_event_id = COALESCE(p_extra_fields->>'inngest_event_id', inngest_event_id),
    error_message = CASE
      WHEN p_to_status = 'completed' THEN NULL
      WHEN p_extra_fields ? 'error_message' THEN p_extra_fields->>'error_message'
      ELSE error_message
    END,
    error_type = CASE
      WHEN p_to_status = 'completed' THEN NULL
      WHEN p_extra_fields ? 'error_type' THEN p_extra_fields->>'error_type'
      ELSE error_type
    END,
    error_detail = CASE
      WHEN p_to_status = 'completed' THEN NULL
      WHEN p_extra_fields ? 'error_detail' THEN left(p_extra_fields->>'error_detail', 500)
      ELSE error_detail
    END,
    updated_at = now()
  WHERE id = p_job_id AND status = v_current_status;

  GET DIAGNOSTICS v_rows_updated = ROW_COUNT;

  IF v_rows_updated = 0 THEN
    RETURN jsonb_build_object('outcome', 'conflict', 'previous_status', v_current_status);
  END IF;

  INSERT INTO public.job_events (job_id, from_status, to_status, metadata)
  VALUES (p_job_id, v_current_status, p_to_status,
    p_metadata || jsonb_build_object('context', COALESCE(p_context, 'unknown'))
  );

  RETURN jsonb_build_object('outcome', 'applied', 'previous_status', v_current_status);
END;
$$;


ALTER FUNCTION "public"."transition_job_status"("p_job_id" "uuid", "p_to_status" "text", "p_extra_fields" "jsonb", "p_metadata" "jsonb", "p_context" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."undo_created_person_action"("p_transcript_id" "uuid", "p_person_id" "uuid", "p_expected_name" "text", "p_expected_color" "text", "p_speaker_id" "uuid", "p_changes" "jsonb") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
  v_person public.people;
  v_speaker public.speakers;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;
  IF p_changes IS NULL OR jsonb_typeof(p_changes) <> 'array' OR jsonb_array_length(p_changes) = 0 THEN
    RAISE EXCEPTION 'changes must be a non-empty array' USING ERRCODE = 'SP003';
  END IF;
  PERFORM public.require_completed_transcript(p_transcript_id, v_user);
  SELECT * INTO v_person FROM public.people WHERE id = p_person_id AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN
    -- Resend: already undone while the speaker is unlinked and every segment
    -- is back where the undo sends it, in the shape the undo was made for.
    -- Speaker writes leave revisions alone; a split or rejoin since does not.
    IF EXISTS (
         SELECT 1 FROM public.speakers
         WHERE id = p_speaker_id AND transcript_id = p_transcript_id AND user_id = v_user
           AND person_id IS NULL
       )
       AND NOT EXISTS (
         SELECT 1 FROM jsonb_to_recordset(p_changes) AS c(segment_id uuid, speaker_id uuid, expected_revision integer)
         LEFT JOIN public.segments AS sg ON sg.id = c.segment_id AND sg.transcript_id = p_transcript_id
         WHERE sg.id IS NULL OR sg.speaker_id IS DISTINCT FROM c.speaker_id
            OR sg.revision IS DISTINCT FROM c.expected_revision
       ) THEN
      RETURN;
    END IF;
    RAISE EXCEPTION 'person changed since it was created' USING ERRCODE = 'SP002';
  END IF;
  IF v_person.name IS DISTINCT FROM p_expected_name
     OR v_person.preferred_color IS DISTINCT FROM p_expected_color
     OR v_person.organisation_id IS NOT NULL OR v_person.hidden THEN
    RAISE EXCEPTION 'person changed since it was created' USING ERRCODE = 'SP002';
  END IF;
  SELECT * INTO v_speaker FROM public.speakers WHERE id = p_speaker_id
    AND transcript_id = p_transcript_id AND user_id = v_user AND person_id = p_person_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'speaker link changed since it was read' USING ERRCODE = 'SP002'; END IF;
  IF EXISTS (SELECT 1 FROM public.speakers WHERE person_id = p_person_id AND id <> p_speaker_id) THEN
    RAISE EXCEPTION 'person has another link' USING ERRCODE = 'SP002';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.segments AS sg WHERE sg.speaker_id = p_speaker_id
    AND sg.id NOT IN (SELECT c.segment_id FROM jsonb_to_recordset(p_changes) AS c(segment_id uuid))
  ) THEN RAISE EXCEPTION 'new speaker has other segments' USING ERRCODE = 'SP002'; END IF;
  PERFORM 1 FROM public.apply_segment_speaker_changes(p_transcript_id, p_changes);
  DELETE FROM public.people WHERE id = p_person_id;
END;
$$;


ALTER FUNCTION "public"."undo_created_person_action"("p_transcript_id" "uuid", "p_person_id" "uuid", "p_expected_name" "text", "p_expected_color" "text", "p_speaker_id" "uuid", "p_changes" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."undo_created_tag"("p_transcript_id" "uuid", "p_tag_id" "uuid") RETURNS "text"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;
  PERFORM 1 FROM public.tags WHERE id = p_tag_id AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN RETURN 'gone'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.transcript_tags
    WHERE tag_id = p_tag_id AND transcript_id IS DISTINCT FROM p_transcript_id
  ) THEN
    DELETE FROM public.transcript_tags WHERE transcript_id = p_transcript_id AND tag_id = p_tag_id;
    RETURN 'kept';
  END IF;
  DELETE FROM public.tags WHERE id = p_tag_id;
  RETURN 'deleted';
END;
$$;


ALTER FUNCTION "public"."undo_created_tag"("p_transcript_id" "uuid", "p_tag_id" "uuid") OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."transcripts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "title" "text",
    "status" "text" DEFAULT 'created'::"text" NOT NULL,
    "source_object_key" "text",
    "duration_seconds" integer,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "waveform_object_key" "text",
    "waveform_status" "text" DEFAULT 'skipped'::"text" NOT NULL,
    "waveform_points_per_second" real,
    "waveform_version" smallint,
    "upload_intent_id" "text",
    "project_id" "uuid",
    "language" "text" DEFAULT 'en'::"text" NOT NULL,
    "detect_speakers" boolean DEFAULT true NOT NULL,
    "keep_filler_words" boolean DEFAULT true,
    "mask_profanity" boolean DEFAULT false NOT NULL,
    "engine" "text" DEFAULT 'deepgram'::"text" NOT NULL,
    "engine_model" "text",
    CONSTRAINT "chk_transcripts_status" CHECK (("status" = ANY (ARRAY['created'::"text", 'queued'::"text", 'processing'::"text", 'completed'::"text", 'error'::"text"]))),
    CONSTRAINT "transcripts_engine_check" CHECK (("engine" = ANY (ARRAY['deepgram'::"text", 'soniox'::"text", 'assemblyai'::"text"]))),
    CONSTRAINT "transcripts_filler_words_always_kept" CHECK ((("engine" <> 'assemblyai'::"text") OR ("keep_filler_words" IS TRUE))),
    CONSTRAINT "transcripts_filler_words_supported" CHECK ((("keep_filler_words" IS NOT TRUE) OR (("engine" = 'deepgram'::"text") AND ("language" = 'en'::"text")) OR ("engine" = 'assemblyai'::"text"))),
    CONSTRAINT "transcripts_language_check" CHECK (("language" = ANY (ARRAY['en'::"text", 'es'::"text", 'fr'::"text", 'de'::"text", 'pt'::"text", 'it'::"text", 'nl'::"text", 'ja'::"text", 'hi'::"text", 'ru'::"text", 'multi'::"text"]))),
    CONSTRAINT "transcripts_profanity_supported" CHECK ((("mask_profanity" = false) OR ("engine" = 'deepgram'::"text") OR (("engine" = 'assemblyai'::"text") AND ("language" <> 'ru'::"text")))),
    CONSTRAINT "transcripts_source_object_key_in_folder" CHECK ((("source_object_key" IS NULL) OR "starts_with"("source_object_key", (((("user_id")::"text" || '/'::"text") || ("id")::"text") || '/'::"text")))),
    CONSTRAINT "transcripts_waveform_object_key_in_folder" CHECK ((("waveform_object_key" IS NULL) OR ("waveform_object_key" = (((("user_id")::"text" || '/'::"text") || ("id")::"text") || '/waveform.json'::"text")))),
    CONSTRAINT "transcripts_waveform_points_per_second_positive" CHECK (("waveform_points_per_second" > (0)::double precision)),
    CONSTRAINT "transcripts_waveform_status_check" CHECK (("waveform_status" = ANY (ARRAY['pending'::"text", 'processing'::"text", 'ready'::"text", 'error'::"text", 'skipped'::"text"]))),
    CONSTRAINT "transcripts_waveform_version_positive" CHECK (("waveform_version" > 0))
);


ALTER TABLE "public"."transcripts" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_transcript_title_guarded"("p_transcript_id" "uuid", "p_expected_title" "text", "p_title" "text") RETURNS "public"."transcripts"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
DECLARE v_row public.transcripts;
BEGIN
  IF (SELECT public.current_user_id()) IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;
  UPDATE public.transcripts SET title = p_title
  WHERE id = p_transcript_id AND user_id = (SELECT public.current_user_id())
    AND (title IS NOT DISTINCT FROM p_expected_title OR title IS NOT DISTINCT FROM p_title)
  RETURNING * INTO v_row;
  IF NOT FOUND THEN RAISE EXCEPTION 'title changed since it was read' USING ERRCODE = 'SP002'; END IF;
  RETURN v_row;
END;
$$;


ALTER FUNCTION "public"."update_transcript_title_guarded"("p_transcript_id" "uuid", "p_expected_title" "text", "p_title" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_updated_at_column"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."update_updated_at_column"() OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."app_users" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workos_user_id" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "app_users_workos_user_id_shape" CHECK (("workos_user_id" ~ '^user_[A-Za-z0-9_]+$'::"text"))
);


ALTER TABLE "public"."app_users" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."failed_events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "event_name" "text" NOT NULL,
    "event_data" "jsonb" NOT NULL,
    "error_message" "text" NOT NULL,
    "error_stack" "text",
    "transcript_id" "uuid",
    "job_id" "uuid",
    "failed_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "resolved_at" timestamp with time zone,
    "resolved_by" "text",
    "resolution_notes" "text"
);


ALTER TABLE "public"."failed_events" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."job_events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "job_id" "uuid" NOT NULL,
    "from_status" "text",
    "to_status" "text" NOT NULL,
    "metadata" "jsonb" DEFAULT '{}'::"jsonb",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."job_events" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."jobs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "transcript_id" "uuid" NOT NULL,
    "inngest_event_id" "text",
    "type" "text" DEFAULT 'transcription'::"text" NOT NULL,
    "status" "text" DEFAULT 'queued'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "started_at" timestamp with time zone,
    "finished_at" timestamp with time zone,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "idempotency_key" "text",
    "result_object_key" "text",
    "error_message" "text",
    "error_type" "text",
    "error_detail" "text",
    CONSTRAINT "chk_jobs_status" CHECK (("status" = ANY (ARRAY['queued'::"text", 'processing'::"text", 'completed'::"text", 'error'::"text"]))),
    CONSTRAINT "jobs_error_detail_length" CHECK (("char_length"("error_detail") <= 500)),
    CONSTRAINT "jobs_result_object_key_in_folder" CHECK ((("result_object_key" IS NULL) OR ("result_object_key" ~ (((('^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/'::"text" || ("transcript_id")::"text") || '/'::"text") || ("id")::"text") || '\.json\.gz$'::"text"))))
);


ALTER TABLE "public"."jobs" OWNER TO "postgres";


CREATE OR REPLACE VIEW "public"."person_appearances" WITH ("security_invoker"='true') AS
 SELECT "sp"."user_id",
    "sp"."person_id",
    "sp"."transcript_id",
    ("count"(*))::integer AS "segment_count"
   FROM ("public"."speakers" "sp"
     JOIN "public"."segments" "sg" ON ((("sg"."transcript_id" = "sp"."transcript_id") AND ("sg"."speaker_id" = "sp"."id"))))
  WHERE ("sp"."person_id" IS NOT NULL)
  GROUP BY "sp"."user_id", "sp"."person_id", "sp"."transcript_id";


ALTER VIEW "public"."person_appearances" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."projects" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "parent_id" "uuid",
    "name" "text" NOT NULL,
    "deleting_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "projects_name_length" CHECK ((("char_length"("name") >= 1) AND ("char_length"("name") <= 80))),
    CONSTRAINT "projects_name_trimmed" CHECK (("name" = "btrim"("name")))
);


ALTER TABLE "public"."projects" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."transcript_tags" (
    "transcript_id" "uuid" NOT NULL,
    "tag_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."transcript_tags" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."watchlist" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "transcript_id" "uuid" NOT NULL,
    "term" "text" NOT NULL,
    "canonical" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."watchlist" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."webhook_receipts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "provider" "text" DEFAULT 'deepgram'::"text" NOT NULL,
    "request_id" "text" NOT NULL,
    "transcript_id" "uuid",
    "status" "text" DEFAULT 'processing'::"text" NOT NULL,
    "attempt_id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "claimed_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "processed_at" timestamp with time zone,
    "last_error" "text",
    "received_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "webhook_receipts_status_check" CHECK (("status" = ANY (ARRAY['processing'::"text", 'completed'::"text", 'failed'::"text"])))
);


ALTER TABLE "public"."webhook_receipts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."words" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "segment_id" "uuid" NOT NULL,
    "start_ms" integer NOT NULL,
    "end_ms" integer NOT NULL,
    "text" "text" NOT NULL,
    "confidence" real,
    "order_index" integer DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "speaker" integer,
    "speaker_confidence" real,
    "punctuated_text" "text",
    "paragraph_index" integer,
    "sentence_end" boolean DEFAULT false NOT NULL
);


ALTER TABLE "public"."words" OWNER TO "postgres";


ALTER TABLE ONLY "public"."app_users"
    ADD CONSTRAINT "app_users_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."app_users"
    ADD CONSTRAINT "app_users_workos_user_id_key" UNIQUE ("workos_user_id");



ALTER TABLE ONLY "public"."failed_events"
    ADD CONSTRAINT "failed_events_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."job_events"
    ADD CONSTRAINT "job_events_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."jobs"
    ADD CONSTRAINT "jobs_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."organisations"
    ADD CONSTRAINT "organisations_id_user_unique" UNIQUE ("id", "user_id");



ALTER TABLE ONLY "public"."organisations"
    ADD CONSTRAINT "organisations_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."people"
    ADD CONSTRAINT "people_id_user_unique" UNIQUE ("id", "user_id");



ALTER TABLE ONLY "public"."people"
    ADD CONSTRAINT "people_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."projects"
    ADD CONSTRAINT "projects_id_user_unique" UNIQUE ("id", "user_id");



ALTER TABLE ONLY "public"."projects"
    ADD CONSTRAINT "projects_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."segments"
    ADD CONSTRAINT "segments_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."speakers"
    ADD CONSTRAINT "speakers_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."speakers"
    ADD CONSTRAINT "speakers_transcript_diarization_unique" UNIQUE ("transcript_id", "diarization_index");



ALTER TABLE ONLY "public"."speakers"
    ADD CONSTRAINT "speakers_transcript_id_id_unique" UNIQUE ("transcript_id", "id");



ALTER TABLE ONLY "public"."speakers"
    ADD CONSTRAINT "speakers_transcript_ordinal_unique" UNIQUE ("transcript_id", "ordinal");



ALTER TABLE ONLY "public"."tags"
    ADD CONSTRAINT "tags_id_user_unique" UNIQUE ("id", "user_id");



ALTER TABLE ONLY "public"."tags"
    ADD CONSTRAINT "tags_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."transcript_tags"
    ADD CONSTRAINT "transcript_tags_pkey" PRIMARY KEY ("transcript_id", "tag_id");



ALTER TABLE ONLY "public"."transcripts"
    ADD CONSTRAINT "transcripts_id_user_unique" UNIQUE ("id", "user_id");



ALTER TABLE ONLY "public"."transcripts"
    ADD CONSTRAINT "transcripts_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."webhook_receipts"
    ADD CONSTRAINT "uq_webhook_receipt" UNIQUE ("provider", "request_id");



ALTER TABLE ONLY "public"."watchlist"
    ADD CONSTRAINT "watchlist_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."webhook_receipts"
    ADD CONSTRAINT "webhook_receipts_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."words"
    ADD CONSTRAINT "words_pkey" PRIMARY KEY ("id");



CREATE INDEX "idx_failed_events_job" ON "public"."failed_events" USING "btree" ("job_id") WHERE ("job_id" IS NOT NULL);



CREATE INDEX "idx_failed_events_transcript" ON "public"."failed_events" USING "btree" ("transcript_id") WHERE ("transcript_id" IS NOT NULL);



CREATE INDEX "idx_failed_events_unresolved" ON "public"."failed_events" USING "btree" ("failed_at" DESC) WHERE ("resolved_at" IS NULL);



CREATE INDEX "idx_job_events_created_at" ON "public"."job_events" USING "btree" ("created_at");



CREATE INDEX "idx_job_events_job_id" ON "public"."job_events" USING "btree" ("job_id");



CREATE UNIQUE INDEX "idx_jobs_idempotency_key" ON "public"."jobs" USING "btree" ("transcript_id", "idempotency_key") WHERE ("idempotency_key" IS NOT NULL);



CREATE INDEX "idx_jobs_inngest_event_id" ON "public"."jobs" USING "btree" ("inngest_event_id");



CREATE UNIQUE INDEX "idx_jobs_one_active_per_transcript" ON "public"."jobs" USING "btree" ("transcript_id") WHERE (("type" = 'transcription'::"text") AND ("status" = ANY (ARRAY['queued'::"text", 'processing'::"text"])));



CREATE INDEX "idx_jobs_transcript_id" ON "public"."jobs" USING "btree" ("transcript_id");



CREATE INDEX "idx_jobs_type_status_created_at" ON "public"."jobs" USING "btree" ("type", "status", "created_at");



CREATE INDEX "idx_jobs_type_status_started_at" ON "public"."jobs" USING "btree" ("type", "status", "started_at");



CREATE INDEX "idx_segments_speaker_id" ON "public"."segments" USING "btree" ("speaker_id");



CREATE INDEX "idx_segments_transcript_id" ON "public"."segments" USING "btree" ("transcript_id");



CREATE INDEX "idx_segments_transcript_order" ON "public"."segments" USING "btree" ("transcript_id", "start_ms", "id");



CREATE INDEX "idx_segments_transcript_speaker" ON "public"."segments" USING "btree" ("transcript_id", "speaker_id") WHERE ("speaker_id" IS NOT NULL);



CREATE INDEX "idx_transcripts_status" ON "public"."transcripts" USING "btree" ("status");



CREATE INDEX "idx_transcripts_user_id" ON "public"."transcripts" USING "btree" ("user_id");



CREATE UNIQUE INDEX "idx_transcripts_user_id_upload_intent_id" ON "public"."transcripts" USING "btree" ("user_id", "upload_intent_id") WHERE ("upload_intent_id" IS NOT NULL);



CREATE INDEX "idx_watchlist_transcript_id" ON "public"."watchlist" USING "btree" ("transcript_id");



CREATE INDEX "idx_webhook_receipts_transcript" ON "public"."webhook_receipts" USING "btree" ("transcript_id");



CREATE INDEX "idx_words_segment_id" ON "public"."words" USING "btree" ("segment_id");



CREATE UNIQUE INDEX "organisations_user_name_unique" ON "public"."organisations" USING "btree" ("user_id", "lower"("name"));



CREATE INDEX "people_user_organisation_idx" ON "public"."people" USING "btree" ("user_id", "organisation_id");



CREATE UNIQUE INDEX "projects_sibling_name_unique" ON "public"."projects" USING "btree" ("user_id", "parent_id", "lower"("name")) NULLS NOT DISTINCT;



CREATE INDEX "speakers_person_id_idx" ON "public"."speakers" USING "btree" ("person_id") WHERE ("person_id" IS NOT NULL);



CREATE UNIQUE INDEX "tags_user_name_unique" ON "public"."tags" USING "btree" ("user_id", "lower"("name"));



CREATE INDEX "transcript_tags_tag_id_idx" ON "public"."transcript_tags" USING "btree" ("tag_id");



CREATE INDEX "transcript_tags_user_id_idx" ON "public"."transcript_tags" USING "btree" ("user_id");



CREATE INDEX "transcripts_project_id_idx" ON "public"."transcripts" USING "btree" ("project_id") WHERE ("project_id" IS NOT NULL);



CREATE OR REPLACE TRIGGER "projects_delete_invalidation" AFTER DELETE ON "public"."projects" REFERENCING OLD TABLE AS "deleted_rows" FOR EACH STATEMENT EXECUTE FUNCTION "public"."broadcast_projects_v1_deletes"();



CREATE OR REPLACE TRIGGER "projects_validate_delete" BEFORE DELETE ON "public"."projects" FOR EACH ROW EXECUTE FUNCTION "public"."projects_before_delete"();



CREATE OR REPLACE TRIGGER "projects_validate_insert" BEFORE INSERT ON "public"."projects" FOR EACH ROW EXECUTE FUNCTION "public"."projects_before_insert"();



CREATE OR REPLACE TRIGGER "projects_validate_update" BEFORE UPDATE ON "public"."projects" FOR EACH ROW EXECUTE FUNCTION "public"."projects_before_update"();



CREATE OR REPLACE TRIGGER "protect_transcript_server_columns_trigger" BEFORE INSERT OR UPDATE ON "public"."transcripts" FOR EACH ROW EXECUTE FUNCTION "public"."protect_transcript_server_columns"();



CREATE OR REPLACE TRIGGER "refuse_completed_transcript_restart" BEFORE INSERT ON "public"."jobs" FOR EACH ROW EXECUTE FUNCTION "public"."refuse_completed_transcript_restart"();



CREATE OR REPLACE TRIGGER "transcripts_delete_invalidation" AFTER DELETE ON "public"."transcripts" REFERENCING OLD TABLE AS "deleted_rows" FOR EACH STATEMENT EXECUTE FUNCTION "public"."broadcast_projects_v1_deletes"();



CREATE OR REPLACE TRIGGER "transcripts_project_guard_trigger" BEFORE INSERT OR DELETE OR UPDATE OF "project_id", "source_object_key", "waveform_object_key" ON "public"."transcripts" FOR EACH ROW EXECUTE FUNCTION "public"."transcripts_project_guard"();



CREATE OR REPLACE TRIGGER "trg_derive_transcript_status" AFTER INSERT OR DELETE ON "public"."jobs" FOR EACH ROW EXECUTE FUNCTION "public"."derive_transcript_status"();



CREATE OR REPLACE TRIGGER "trg_derive_transcript_status_update" AFTER UPDATE OF "status" ON "public"."jobs" FOR EACH ROW EXECUTE FUNCTION "public"."derive_transcript_status"();



CREATE OR REPLACE TRIGGER "trg_log_job_insert" AFTER INSERT ON "public"."jobs" FOR EACH ROW EXECUTE FUNCTION "public"."log_job_insert"();



CREATE OR REPLACE TRIGGER "update_jobs_updated_at" BEFORE UPDATE ON "public"."jobs" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_organisations_updated_at" BEFORE UPDATE ON "public"."organisations" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_people_updated_at" BEFORE UPDATE ON "public"."people" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_projects_updated_at" BEFORE UPDATE ON "public"."projects" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_segments_updated_at" BEFORE UPDATE ON "public"."segments" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_speakers_updated_at" BEFORE UPDATE ON "public"."speakers" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_tags_updated_at" BEFORE UPDATE ON "public"."tags" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_transcripts_updated_at" BEFORE UPDATE ON "public"."transcripts" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_watchlist_updated_at" BEFORE UPDATE ON "public"."watchlist" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_words_updated_at" BEFORE UPDATE ON "public"."words" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



ALTER TABLE ONLY "public"."failed_events"
    ADD CONSTRAINT "failed_events_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."failed_events"
    ADD CONSTRAINT "failed_events_transcript_id_fkey" FOREIGN KEY ("transcript_id") REFERENCES "public"."transcripts"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."job_events"
    ADD CONSTRAINT "job_events_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."jobs"
    ADD CONSTRAINT "jobs_transcript_id_fkey" FOREIGN KEY ("transcript_id") REFERENCES "public"."transcripts"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."organisations"
    ADD CONSTRAINT "organisations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."app_users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."people"
    ADD CONSTRAINT "people_organisation_owner_fk" FOREIGN KEY ("organisation_id", "user_id") REFERENCES "public"."organisations"("id", "user_id") ON DELETE SET NULL ("organisation_id");



ALTER TABLE ONLY "public"."people"
    ADD CONSTRAINT "people_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."app_users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."projects"
    ADD CONSTRAINT "projects_parent_fk" FOREIGN KEY ("parent_id", "user_id") REFERENCES "public"."projects"("id", "user_id");



ALTER TABLE ONLY "public"."projects"
    ADD CONSTRAINT "projects_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."app_users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."segments"
    ADD CONSTRAINT "segments_detected_speaker_fk" FOREIGN KEY ("transcript_id", "diarization_index") REFERENCES "public"."speakers"("transcript_id", "diarization_index");



ALTER TABLE ONLY "public"."segments"
    ADD CONSTRAINT "segments_transcript_id_fkey" FOREIGN KEY ("transcript_id") REFERENCES "public"."transcripts"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."segments"
    ADD CONSTRAINT "segments_transcript_speaker_fk" FOREIGN KEY ("transcript_id", "speaker_id") REFERENCES "public"."speakers"("transcript_id", "id") ON DELETE SET NULL ("speaker_id");



ALTER TABLE ONLY "public"."speakers"
    ADD CONSTRAINT "speakers_person_owner_fk" FOREIGN KEY ("person_id", "user_id") REFERENCES "public"."people"("id", "user_id") ON DELETE SET NULL ("person_id");



ALTER TABLE ONLY "public"."speakers"
    ADD CONSTRAINT "speakers_transcript_owner_fk" FOREIGN KEY ("transcript_id", "user_id") REFERENCES "public"."transcripts"("id", "user_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."tags"
    ADD CONSTRAINT "tags_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."app_users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."transcript_tags"
    ADD CONSTRAINT "transcript_tags_tag_owner_fk" FOREIGN KEY ("tag_id", "user_id") REFERENCES "public"."tags"("id", "user_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."transcript_tags"
    ADD CONSTRAINT "transcript_tags_transcript_owner_fk" FOREIGN KEY ("transcript_id", "user_id") REFERENCES "public"."transcripts"("id", "user_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."transcripts"
    ADD CONSTRAINT "transcripts_project_fk" FOREIGN KEY ("project_id", "user_id") REFERENCES "public"."projects"("id", "user_id") ON DELETE SET NULL ("project_id");



ALTER TABLE ONLY "public"."transcripts"
    ADD CONSTRAINT "transcripts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."app_users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."watchlist"
    ADD CONSTRAINT "watchlist_transcript_id_fkey" FOREIGN KEY ("transcript_id") REFERENCES "public"."transcripts"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."webhook_receipts"
    ADD CONSTRAINT "webhook_receipts_transcript_id_fkey" FOREIGN KEY ("transcript_id") REFERENCES "public"."transcripts"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."words"
    ADD CONSTRAINT "words_segment_id_fkey" FOREIGN KEY ("segment_id") REFERENCES "public"."segments"("id") ON DELETE CASCADE;



CREATE POLICY "Service role has full access to failed_events" ON "public"."failed_events" TO "service_role" USING (true) WITH CHECK (true);



CREATE POLICY "Service role has full access to webhook_receipts" ON "public"."webhook_receipts" TO "service_role" USING (true) WITH CHECK (true);



CREATE POLICY "Users can add own transcript watchlist terms" ON "public"."watchlist" FOR INSERT TO "authenticated" WITH CHECK (("transcript_id" IN ( SELECT "t"."id"
   FROM "public"."transcripts" "t"
  WHERE ("t"."user_id" = ( SELECT "public"."current_user_id"() AS "uid")))));



CREATE POLICY "Users can create own projects" ON "public"."projects" FOR INSERT WITH CHECK (("user_id" = ( SELECT "public"."current_user_id"() AS "current_user_id")));



CREATE POLICY "Users can create own transcripts" ON "public"."transcripts" FOR INSERT WITH CHECK (("user_id" = ( SELECT "public"."current_user_id"() AS "current_user_id")));



CREATE POLICY "Users can delete own projects" ON "public"."projects" FOR DELETE USING (("user_id" = ( SELECT "public"."current_user_id"() AS "current_user_id")));



CREATE POLICY "Users can edit own transcript segments" ON "public"."segments" FOR UPDATE TO "authenticated" USING (("transcript_id" IN ( SELECT "t"."id"
   FROM "public"."transcripts" "t"
  WHERE ("t"."user_id" = ( SELECT "public"."current_user_id"() AS "uid"))))) WITH CHECK (("transcript_id" IN ( SELECT "t"."id"
   FROM "public"."transcripts" "t"
  WHERE ("t"."user_id" = ( SELECT "public"."current_user_id"() AS "uid")))));



CREATE POLICY "Users can read own app user" ON "public"."app_users" FOR SELECT TO "authenticated" USING (("id" = ( SELECT "public"."current_user_id"() AS "current_user_id")));



CREATE POLICY "Users can read own transcript jobs" ON "public"."jobs" FOR SELECT TO "authenticated" USING (("transcript_id" IN ( SELECT "t"."id"
   FROM "public"."transcripts" "t"
  WHERE ("t"."user_id" = ( SELECT "public"."current_user_id"() AS "uid")))));



CREATE POLICY "Users can read own transcript segments" ON "public"."segments" FOR SELECT TO "authenticated" USING (("transcript_id" IN ( SELECT "t"."id"
   FROM "public"."transcripts" "t"
  WHERE ("t"."user_id" = ( SELECT "public"."current_user_id"() AS "uid")))));



CREATE POLICY "Users can read own transcript watchlist" ON "public"."watchlist" FOR SELECT TO "authenticated" USING (("transcript_id" IN ( SELECT "t"."id"
   FROM "public"."transcripts" "t"
  WHERE ("t"."user_id" = ( SELECT "public"."current_user_id"() AS "uid")))));



CREATE POLICY "Users can read own transcript words" ON "public"."words" FOR SELECT TO "authenticated" USING (("segment_id" IN ( SELECT "s"."id"
   FROM ("public"."segments" "s"
     JOIN "public"."transcripts" "t" ON (("t"."id" = "s"."transcript_id")))
  WHERE ("t"."user_id" = ( SELECT "public"."current_user_id"() AS "uid")))));



CREATE POLICY "Users can update own projects" ON "public"."projects" FOR UPDATE USING (("user_id" = ( SELECT "public"."current_user_id"() AS "current_user_id"))) WITH CHECK (("user_id" = ( SELECT "public"."current_user_id"() AS "current_user_id")));



CREATE POLICY "Users can update own transcripts" ON "public"."transcripts" FOR UPDATE USING (("user_id" = ( SELECT "public"."current_user_id"() AS "current_user_id")));



CREATE POLICY "Users can view own organisations" ON "public"."organisations" FOR SELECT TO "authenticated" USING (("user_id" = ( SELECT "public"."current_user_id"() AS "uid")));



CREATE POLICY "Users can view own people" ON "public"."people" FOR SELECT TO "authenticated" USING (("user_id" = ( SELECT "public"."current_user_id"() AS "uid")));



CREATE POLICY "Users can view own projects" ON "public"."projects" FOR SELECT USING (("user_id" = ( SELECT "public"."current_user_id"() AS "current_user_id")));



CREATE POLICY "Users can view own tags" ON "public"."tags" FOR SELECT TO "authenticated" USING (("user_id" = ( SELECT "public"."current_user_id"() AS "current_user_id")));



CREATE POLICY "Users can view own transcript speakers" ON "public"."speakers" FOR SELECT TO "authenticated" USING (("user_id" = ( SELECT "public"."current_user_id"() AS "uid")));



CREATE POLICY "Users can view own transcript tags" ON "public"."transcript_tags" FOR SELECT TO "authenticated" USING (("user_id" = ( SELECT "public"."current_user_id"() AS "current_user_id")));



CREATE POLICY "Users can view own transcripts" ON "public"."transcripts" FOR SELECT USING (("user_id" = ( SELECT "public"."current_user_id"() AS "current_user_id")));



ALTER TABLE "public"."app_users" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."failed_events" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."job_events" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."jobs" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."organisations" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."people" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."projects" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."segments" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."speakers" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."tags" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."transcript_tags" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."transcripts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."watchlist" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."webhook_receipts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."words" ENABLE ROW LEVEL SECURITY;




ALTER PUBLICATION "supabase_realtime" OWNER TO "postgres";


ALTER PUBLICATION "supabase_realtime" ADD TABLE ONLY "public"."jobs";



ALTER PUBLICATION "supabase_realtime" ADD TABLE ONLY "public"."projects";



ALTER PUBLICATION "supabase_realtime" ADD TABLE ONLY "public"."speakers";



ALTER PUBLICATION "supabase_realtime" ADD TABLE ONLY "public"."transcripts";






GRANT USAGE ON SCHEMA "public" TO "postgres";
GRANT USAGE ON SCHEMA "public" TO "anon";
GRANT USAGE ON SCHEMA "public" TO "authenticated";
GRANT USAGE ON SCHEMA "public" TO "service_role";































































































































































REVOKE ALL ON FUNCTION "public"."add_transcript_tag"("p_transcript_id" "uuid", "p_tag_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."add_transcript_tag"("p_transcript_id" "uuid", "p_tag_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."apply_segment_speaker_changes"("p_transcript_id" "uuid", "p_changes" "jsonb") FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."begin_project_delete"("p_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."begin_project_delete"("p_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."broadcast_projects_v1_deletes"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."check_merge_request"("p_user_id" "uuid", "p_survivor_id" "uuid", "p_person_ids" "uuid"[]) FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."correct_segments_to_person"("p_transcript_id" "uuid", "p_changes" "jsonb", "p_person_id" "uuid", "p_new_person_name" "text", "p_new_person_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."correct_segments_to_person"("p_transcript_id" "uuid", "p_changes" "jsonb", "p_person_id" "uuid", "p_new_person_name" "text", "p_new_person_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."create_local_speaker"("p_transcript_id" "uuid", "p_custom_label" "text", "p_changes" "jsonb", "p_speaker_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."create_local_speaker"("p_transcript_id" "uuid", "p_custom_label" "text", "p_changes" "jsonb", "p_speaker_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."speaker_palette"() FROM PUBLIC;



GRANT SELECT ON TABLE "public"."people" TO "authenticated";



REVOKE ALL ON FUNCTION "public"."create_person"("p_name" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."create_person"("p_name" "text") TO "authenticated";



GRANT SELECT ON TABLE "public"."speakers" TO "authenticated";
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."speakers" TO "service_role";



REVOKE ALL ON FUNCTION "public"."create_transcript_speaker"("p_transcript_id" "uuid", "p_user_id" "uuid", "p_custom_label" "text", "p_speaker_id" "uuid") FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."create_transcript_tag"("p_transcript_id" "uuid", "p_tag_id" "uuid", "p_name" "text", "p_color" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."create_transcript_tag"("p_transcript_id" "uuid", "p_tag_id" "uuid", "p_name" "text", "p_color" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."current_user_id"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."current_user_id"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."current_user_id"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."delete_organisation"("p_organisation_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."delete_organisation"("p_organisation_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."delete_person"("p_person_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."delete_person"("p_person_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."delete_tag"("p_tag_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."delete_tag"("p_tag_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."delete_transcript"("p_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."delete_transcript"("p_id" "uuid") TO "authenticated";



-- Added by hand: derive_transcript_status() predates the default revoke and keeps its PUBLIC
-- grant, as on hosted. A trigger function can't be called directly, so it
-- exposes nothing. Rebuilt in hosted's order: PUBLIC, owner, then the rest.
REVOKE ALL ON FUNCTION "public"."derive_transcript_status"() FROM "postgres";
GRANT ALL ON FUNCTION "public"."derive_transcript_status"() TO PUBLIC;
GRANT ALL ON FUNCTION "public"."derive_transcript_status"() TO "postgres";
GRANT ALL ON FUNCTION "public"."derive_transcript_status"() TO "anon";
GRANT ALL ON FUNCTION "public"."derive_transcript_status"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."derive_transcript_status"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."editor_create_person"("p_user_id" "uuid", "p_name" "text", "p_person_id" "uuid") FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."editor_people_context"("p_transcript_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."editor_people_context"("p_transcript_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."finish_project_delete"("p_id" "uuid", "p_transcript_ids" "uuid"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."finish_project_delete"("p_id" "uuid", "p_transcript_ids" "uuid"[]) TO "authenticated";



REVOKE ALL ON FUNCTION "public"."get_editor_segment_snapshot"("p_transcript_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_editor_segment_snapshot"("p_transcript_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."list_person_appearances"("p_person_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."list_person_appearances"("p_person_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."lock_speaker_identity_writes"("p_user_id" "uuid") FROM PUBLIC;



-- Added by hand: log_job_insert() predates the default revoke and keeps its PUBLIC
-- grant, as on hosted. A trigger function can't be called directly, so it
-- exposes nothing. Rebuilt in hosted's order: PUBLIC, owner, then the rest.
REVOKE ALL ON FUNCTION "public"."log_job_insert"() FROM "postgres";
GRANT ALL ON FUNCTION "public"."log_job_insert"() TO PUBLIC;
GRANT ALL ON FUNCTION "public"."log_job_insert"() TO "postgres";
GRANT ALL ON FUNCTION "public"."log_job_insert"() TO "anon";
GRANT ALL ON FUNCTION "public"."log_job_insert"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."log_job_insert"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."merge_people"("p_survivor_id" "uuid", "p_person_ids" "uuid"[], "p_expected_preview" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."merge_people"("p_survivor_id" "uuid", "p_person_ids" "uuid"[], "p_expected_preview" "jsonb") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."merge_people_preview"("p_survivor_id" "uuid", "p_person_ids" "uuid"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."merge_people_preview"("p_survivor_id" "uuid", "p_person_ids" "uuid"[]) TO "authenticated";



REVOKE ALL ON FUNCTION "public"."merge_tags"("p_from" "uuid", "p_into" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."merge_tags"("p_from" "uuid", "p_into" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."people_directory"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."people_directory"() TO "authenticated";



REVOKE ALL ON FUNCTION "public"."project_branch_ids"("p_user" "uuid", "p_id" "uuid") FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."project_branch_inventory"("p_user" "uuid", "p_project_ids" "uuid"[]) FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."project_branch_transcript_count"("p_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."project_branch_transcript_count"("p_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."project_people"("p_project_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."project_people"("p_project_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."project_speaker_summaries"("p_project_ids" "uuid"[], "p_include_descendants" boolean, "p_preview_limit" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."project_speaker_summaries"("p_project_ids" "uuid"[], "p_include_descendants" boolean, "p_preview_limit" integer) TO "authenticated";



REVOKE ALL ON FUNCTION "public"."projects_before_delete"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."projects_before_insert"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."projects_before_update"() FROM PUBLIC;



-- Added by hand: protect_transcript_server_columns() predates the default revoke and keeps its PUBLIC
-- grant, as on hosted. A trigger function can't be called directly, so it
-- exposes nothing. Rebuilt in hosted's order: PUBLIC, owner, then the rest.
REVOKE ALL ON FUNCTION "public"."protect_transcript_server_columns"() FROM "postgres";
GRANT ALL ON FUNCTION "public"."protect_transcript_server_columns"() TO PUBLIC;
GRANT ALL ON FUNCTION "public"."protect_transcript_server_columns"() TO "postgres";
GRANT ALL ON FUNCTION "public"."protect_transcript_server_columns"() TO "anon";
GRANT ALL ON FUNCTION "public"."protect_transcript_server_columns"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."protect_transcript_server_columns"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."reassign_segments"("p_transcript_id" "uuid", "p_changes" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."reassign_segments"("p_transcript_id" "uuid", "p_changes" "jsonb") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."refuse_completed_transcript_restart"() FROM PUBLIC;



GRANT SELECT ON TABLE "public"."segments" TO "authenticated";
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."segments" TO "service_role";



GRANT UPDATE("text") ON TABLE "public"."segments" TO "authenticated";



GRANT UPDATE("is_edited") ON TABLE "public"."segments" TO "authenticated";



REVOKE ALL ON FUNCTION "public"."rejoin_segments"("p_segment_id" "uuid", "p_expected_revision" integer, "p_next_segment_id" "uuid", "p_expected_next_revision" integer, "p_next_first_word_id" "uuid", "p_text" "text", "p_expected_text" "text", "p_expected_next_text" "text", "p_expected_speaker_id" "uuid", "p_expected_next_speaker_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."rejoin_segments"("p_segment_id" "uuid", "p_expected_revision" integer, "p_next_segment_id" "uuid", "p_expected_next_revision" integer, "p_next_first_word_id" "uuid", "p_text" "text", "p_expected_text" "text", "p_expected_next_text" "text", "p_expected_speaker_id" "uuid", "p_expected_next_speaker_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."remove_person_from_transcript"("p_person_id" "uuid", "p_transcript_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."remove_person_from_transcript"("p_person_id" "uuid", "p_transcript_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."remove_transcript_tag"("p_transcript_id" "uuid", "p_tag_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."remove_transcript_tag"("p_transcript_id" "uuid", "p_tag_id" "uuid") TO "authenticated";



GRANT SELECT ON TABLE "public"."organisations" TO "authenticated";



REVOKE ALL ON FUNCTION "public"."rename_organisation"("p_organisation_id" "uuid", "p_expected_name" "text", "p_name" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."rename_organisation"("p_organisation_id" "uuid", "p_expected_name" "text", "p_name" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."rename_person_guarded"("p_person_id" "uuid", "p_expected_name" "text", "p_name" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."rename_person_guarded"("p_person_id" "uuid", "p_expected_name" "text", "p_name" "text") TO "authenticated";



GRANT SELECT ON TABLE "public"."tags" TO "authenticated";



REVOKE ALL ON FUNCTION "public"."rename_tag"("p_tag_id" "uuid", "p_expected_name" "text", "p_name" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."rename_tag"("p_tag_id" "uuid", "p_expected_name" "text", "p_name" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."require_completed_transcript"("p_transcript_id" "uuid", "p_user_id" "uuid") FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."restore_created_person"("p_transcript_id" "uuid", "p_person_id" "uuid", "p_name" "text", "p_preferred_color" "text", "p_speaker_id" "uuid", "p_changes" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."restore_created_person"("p_transcript_id" "uuid", "p_person_id" "uuid", "p_name" "text", "p_preferred_color" "text", "p_speaker_id" "uuid", "p_changes" "jsonb") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."save_transcript_segments"("p_transcript_id" "uuid", "p_job_id" "uuid", "p_payload" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."save_transcript_segments"("p_transcript_id" "uuid", "p_job_id" "uuid", "p_payload" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."set_person_color"("p_person_id" "uuid", "p_expected_color" "text", "p_color" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."set_person_color"("p_person_id" "uuid", "p_expected_color" "text", "p_color" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."set_person_hidden"("p_person_id" "uuid", "p_hidden" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."set_person_hidden"("p_person_id" "uuid", "p_hidden" boolean) TO "authenticated";



REVOKE ALL ON FUNCTION "public"."set_person_organisation"("p_person_id" "uuid", "p_expected_organisation_id" "uuid", "p_organisation_id" "uuid", "p_new_organisation_name" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."set_person_organisation"("p_person_id" "uuid", "p_expected_organisation_id" "uuid", "p_organisation_id" "uuid", "p_new_organisation_name" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."set_segment_texts_guarded"("p_edits" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."set_segment_texts_guarded"("p_edits" "jsonb") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."set_speaker_custom_label"("p_speaker_id" "uuid", "p_expected_custom_label" "text", "p_custom_label" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."set_speaker_custom_label"("p_speaker_id" "uuid", "p_expected_custom_label" "text", "p_custom_label" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."set_tag_color"("p_tag_id" "uuid", "p_expected_color" "text", "p_color" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."set_tag_color"("p_tag_id" "uuid", "p_expected_color" "text", "p_color" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."sorted_distinct"("p_values" "anyarray") FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."split_segment"("p_segment_id" "uuid", "p_expected_revision" integer, "p_split_word_id" "uuid", "p_first_text" "text", "p_second_text" "text", "p_new_segment_id" "uuid", "p_expected_text" "text", "p_expected_speaker_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."split_segment"("p_segment_id" "uuid", "p_expected_revision" integer, "p_split_word_id" "uuid", "p_first_text" "text", "p_second_text" "text", "p_new_segment_id" "uuid", "p_expected_text" "text", "p_expected_speaker_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."transcript_delete_inventory"("p_ids" "uuid"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."transcript_delete_inventory"("p_ids" "uuid"[]) TO "authenticated";



REVOKE ALL ON FUNCTION "public"."transcript_folder_objects"("p_user" "uuid", "p_transcript_ids" "uuid"[]) FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."transcripts_project_guard"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."transition_job_status"("p_job_id" "uuid", "p_to_status" "text", "p_extra_fields" "jsonb", "p_metadata" "jsonb", "p_context" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."transition_job_status"("p_job_id" "uuid", "p_to_status" "text", "p_extra_fields" "jsonb", "p_metadata" "jsonb", "p_context" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."undo_created_person_action"("p_transcript_id" "uuid", "p_person_id" "uuid", "p_expected_name" "text", "p_expected_color" "text", "p_speaker_id" "uuid", "p_changes" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."undo_created_person_action"("p_transcript_id" "uuid", "p_person_id" "uuid", "p_expected_name" "text", "p_expected_color" "text", "p_speaker_id" "uuid", "p_changes" "jsonb") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."undo_created_tag"("p_transcript_id" "uuid", "p_tag_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."undo_created_tag"("p_transcript_id" "uuid", "p_tag_id" "uuid") TO "authenticated";



GRANT SELECT ON TABLE "public"."transcripts" TO "authenticated";
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."transcripts" TO "service_role";



GRANT INSERT("user_id") ON TABLE "public"."transcripts" TO "authenticated";



GRANT INSERT("title"),UPDATE("title") ON TABLE "public"."transcripts" TO "authenticated";



GRANT UPDATE("source_object_key") ON TABLE "public"."transcripts" TO "authenticated";



GRANT INSERT("upload_intent_id") ON TABLE "public"."transcripts" TO "authenticated";



GRANT INSERT("project_id"),UPDATE("project_id") ON TABLE "public"."transcripts" TO "authenticated";



GRANT INSERT("language") ON TABLE "public"."transcripts" TO "authenticated";



GRANT INSERT("detect_speakers") ON TABLE "public"."transcripts" TO "authenticated";



GRANT INSERT("keep_filler_words") ON TABLE "public"."transcripts" TO "authenticated";



GRANT INSERT("mask_profanity") ON TABLE "public"."transcripts" TO "authenticated";



GRANT INSERT("engine") ON TABLE "public"."transcripts" TO "authenticated";



REVOKE ALL ON FUNCTION "public"."update_transcript_title_guarded"("p_transcript_id" "uuid", "p_expected_title" "text", "p_title" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."update_transcript_title_guarded"("p_transcript_id" "uuid", "p_expected_title" "text", "p_title" "text") TO "authenticated";



-- Added by hand: update_updated_at_column() predates the default revoke and keeps its PUBLIC
-- grant, as on hosted. A trigger function can't be called directly, so it
-- exposes nothing. Rebuilt in hosted's order: PUBLIC, owner, then the rest.
REVOKE ALL ON FUNCTION "public"."update_updated_at_column"() FROM "postgres";
GRANT ALL ON FUNCTION "public"."update_updated_at_column"() TO PUBLIC;
GRANT ALL ON FUNCTION "public"."update_updated_at_column"() TO "postgres";
GRANT ALL ON FUNCTION "public"."update_updated_at_column"() TO "anon";
GRANT ALL ON FUNCTION "public"."update_updated_at_column"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."update_updated_at_column"() TO "service_role";


















GRANT SELECT ON TABLE "public"."app_users" TO "authenticated";
GRANT SELECT,INSERT,UPDATE ON TABLE "public"."app_users" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."failed_events" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."job_events" TO "service_role";



-- Added by hand: the view is read only through the People functions.
REVOKE ALL ON TABLE "public"."person_appearances" FROM PUBLIC, "anon", "authenticated", "service_role";

GRANT SELECT ON TABLE "public"."jobs" TO "authenticated";
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."jobs" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."projects" TO "authenticated";
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."projects" TO "service_role";



GRANT SELECT ON TABLE "public"."transcript_tags" TO "authenticated";



GRANT SELECT,INSERT ON TABLE "public"."watchlist" TO "authenticated";
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."watchlist" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."webhook_receipts" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."words" TO "service_role";
GRANT SELECT ON TABLE "public"."words" TO "authenticated";
























































--
-- Dumped schema changes for auth and storage
--

CREATE POLICY "Users can delete own files" ON "storage"."objects" FOR DELETE USING ((("bucket_id" = 'media'::"text") AND ((( SELECT "public"."current_user_id"() AS "current_user_id"))::"text" = ("storage"."foldername"("name"))[1])));



CREATE POLICY "Users can delete own waveforms" ON "storage"."objects" FOR DELETE USING ((("bucket_id" = 'waveforms'::"text") AND ((( SELECT "public"."current_user_id"() AS "current_user_id"))::"text" = ("storage"."foldername"("name"))[1])));



CREATE POLICY "Users can read own files" ON "storage"."objects" FOR SELECT USING ((("bucket_id" = 'media'::"text") AND ((( SELECT "public"."current_user_id"() AS "current_user_id"))::"text" = ("storage"."foldername"("name"))[1])));



CREATE POLICY "Users can read own waveforms" ON "storage"."objects" FOR SELECT USING ((("bucket_id" = 'waveforms'::"text") AND ((( SELECT "public"."current_user_id"() AS "current_user_id"))::"text" = ("storage"."foldername"("name"))[1])));



CREATE POLICY "Users can update own files" ON "storage"."objects" FOR UPDATE USING ((("bucket_id" = 'media'::"text") AND ((( SELECT "public"."current_user_id"() AS "current_user_id"))::"text" = ("storage"."foldername"("name"))[1])));



CREATE POLICY "Users can upload to own folder" ON "storage"."objects" FOR INSERT WITH CHECK ((("bucket_id" = 'media'::"text") AND ((( SELECT "public"."current_user_id"() AS "current_user_id"))::"text" = ("storage"."foldername"("name"))[1])));




--
-- Added by hand: what the squash leaves out
--

INSERT INTO "storage"."buckets" ("id", "name", "public", "file_size_limit", "allowed_mime_types") VALUES
  ('media', 'media', false, 524288000, ARRAY['audio/aac', 'audio/flac', 'audio/m4a', 'audio/mp3', 'audio/mp4', 'audio/mpeg', 'audio/ogg', 'audio/wav', 'audio/webm', 'audio/x-flac', 'audio/x-m4a', 'audio/x-wav', 'video/mp4', 'video/quicktime', 'video/webm', 'video/x-m4v', 'video/x-msvideo']),
  ('waveforms', 'waveforms', false, 1048576, ARRAY['application/json']),
  ('transcription-results', 'transcription-results', false, 10485760, ARRAY['application/gzip']);

CREATE POLICY "Users can receive own Projects v1 delete invalidations" ON "realtime"."messages"
  AS PERMISSIVE
  FOR SELECT
  TO "authenticated"
  USING ((("extension" = 'broadcast'::"text") AND ("realtime"."topic"() = ('projects-v1:'::"text" || (( SELECT "public"."current_user_id"() AS "uid"))::"text"))));
