-- Which transcripts a person speaks in. It no longer counts their segments:
-- nothing read the count, and stopping at the first segment is far less work.
-- Dropping a column needs the view made again, with its grants.
DROP VIEW public.person_appearances;
CREATE VIEW public.person_appearances WITH (security_invoker = true) AS
SELECT DISTINCT sp.user_id, sp.person_id, sp.transcript_id
FROM public.speakers AS sp
WHERE sp.person_id IS NOT NULL AND EXISTS (
  SELECT 1 FROM public.segments AS sg
  WHERE sg.transcript_id = sp.transcript_id AND sg.speaker_id = sp.id);

-- Read only through the People functions.
REVOKE ALL ON TABLE public.person_appearances FROM PUBLIC, anon, authenticated, service_role;

-- An organisation's people are counted among the caller's own only.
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
          (SELECT count(*)::integer FROM public.people AS p
           WHERE p.organisation_id = o.id AND p.user_id = v_user) AS person_count
        FROM public.organisations AS o
        WHERE o.user_id = v_user
      ) AS entry
    ), '[]'::jsonb)
  );
END;
$$;
