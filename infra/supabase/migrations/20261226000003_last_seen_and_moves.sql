-- "Last seen" by the day of the meeting, and moves that can be undone.

-- A person's last meeting is on the newest day of the transcripts they speak
-- in. A transcript without a meeting date took place on the day it was added in
-- the reader's time zone, which the database can't know, so it answers with
-- both candidates and the app takes the later day (core/people/directory.ts).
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
          seen.transcript_count, seen.last_meeting_date, seen.last_undated_at
        FROM public.people AS p
        LEFT JOIN public.organisations AS o ON o.id = p.organisation_id
        CROSS JOIN LATERAL (
          SELECT count(*)::integer AS transcript_count,
            max(t.meeting_date) AS last_meeting_date,
            max(t.created_at) FILTER (WHERE t.meeting_date IS NULL) AS last_undated_at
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
          (SELECT count(*)::integer FROM public.people AS p
           WHERE p.organisation_id = o.id AND p.user_id = v_user) AS person_count
        FROM public.organisations AS o
        WHERE o.user_id = v_user
      ) AS entry
    ), '[]'::jsonb)
  );
END;
$$;

-- As before, with each transcript's meeting date.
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
        'meeting_date', t.meeting_date, 'created_at', t.created_at,
        'talk_ms', talk.person_ms, 'transcript_talk_ms', talk.total_ms)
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

DROP FUNCTION public.move_transcripts_to_project(uuid[], uuid);

-- Moves transcripts into a project, or to Unfiled (null), and sorts every id
-- asked for into one of three lists:
--   moved          with the project each came from (null is Unfiled), which is
--                  all an Undo may be built from
--   already_there  in that project before the call
--   missing        deleted, or not the caller's to see
-- It runs as the caller, so the row policy, the project_id column grant and the
-- project triggers decide, as for a plain update: a missing or marked project
-- refuses the whole call. One JSON value and not rows: the API would cut rows
-- at 1,000.
CREATE FUNCTION public.move_transcripts(p_ids uuid[], p_project_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER
    SET search_path TO ''
    AS $$
DECLARE
  v_found jsonb;
BEGIN
  -- Without this, someone not signed in would hear that every id is missing.
  IF (SELECT public.current_user_id()) IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501';
  END IF;

  -- Locked before they are read, so the project each is said to come from is
  -- the one it leaves, whatever another tab does meanwhile.
  SELECT coalesce(jsonb_object_agg(held.id, held.project_id), '{}'::jsonb) INTO v_found
  FROM (
    SELECT id, project_id FROM public.transcripts
    WHERE id = ANY(p_ids)
    ORDER BY id
    FOR NO KEY UPDATE
  ) AS held;

  UPDATE public.transcripts SET project_id = p_project_id
  WHERE id = ANY(p_ids) AND v_found ? id::text AND project_id IS DISTINCT FROM p_project_id;

  RETURN (
    SELECT jsonb_build_object(
      'moved', coalesce(jsonb_agg(jsonb_build_object('id', asked.id, 'from_project_id', asked.from_id))
        FILTER (WHERE asked.found AND asked.from_id IS DISTINCT FROM p_project_id), '[]'::jsonb),
      'already_there', coalesce(jsonb_agg(asked.id)
        FILTER (WHERE asked.found AND asked.from_id IS NOT DISTINCT FROM p_project_id), '[]'::jsonb),
      'missing', coalesce(jsonb_agg(asked.id) FILTER (WHERE NOT asked.found), '[]'::jsonb))
    FROM (
      SELECT DISTINCT id, v_found ? id::text AS found, (v_found ->> id::text)::uuid AS from_id
      FROM unnest(p_ids) AS id
      WHERE id IS NOT NULL
    ) AS asked
  );
END;
$$;

-- Undoes a move: takes back to p_to those still in p_from, where the move put
-- them, and leaves alone any that has gone elsewhere since. Null is Unfiled for
-- either. Every id asked for is in one of three lists:
--   returned   in p_to now, moved by this call or there already, so a call
--              whose answer was lost can be sent again
--   elsewhere  in some other project by now
--   missing    deleted, or not the caller's to see
CREATE FUNCTION public.return_transcripts_to_project(p_ids uuid[], p_from uuid, p_to uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER
    SET search_path TO ''
    AS $$
DECLARE
  v_found jsonb;
BEGIN
  IF (SELECT public.current_user_id()) IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(jsonb_object_agg(held.id, held.project_id), '{}'::jsonb) INTO v_found
  FROM (
    SELECT id, project_id FROM public.transcripts
    WHERE id = ANY(p_ids)
    ORDER BY id
    FOR NO KEY UPDATE
  ) AS held;

  UPDATE public.transcripts SET project_id = p_to
  WHERE id = ANY(p_ids) AND v_found ? id::text
    AND project_id IS NOT DISTINCT FROM p_from AND project_id IS DISTINCT FROM p_to;

  RETURN (
    SELECT jsonb_build_object(
      'returned', coalesce(jsonb_agg(asked.id) FILTER (WHERE asked.found AND asked.back), '[]'::jsonb),
      'elsewhere', coalesce(jsonb_agg(asked.id) FILTER (WHERE asked.found AND NOT asked.back), '[]'::jsonb),
      'missing', coalesce(jsonb_agg(asked.id) FILTER (WHERE NOT asked.found), '[]'::jsonb))
    FROM (
      SELECT DISTINCT id, v_found ? id::text AS found,
        (v_found ->> id::text)::uuid IS NOT DISTINCT FROM p_from
          OR (v_found ->> id::text)::uuid IS NOT DISTINCT FROM p_to AS back
      FROM unnest(p_ids) AS id
      WHERE id IS NOT NULL
    ) AS asked
  );
END;
$$;

REVOKE ALL ON FUNCTION public.move_transcripts(uuid[], uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.return_transcripts_to_project(uuid[], uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.move_transcripts(uuid[], uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.return_transcripts_to_project(uuid[], uuid, uuid) TO authenticated;
