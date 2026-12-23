-- Three functions for the library's lists. Nothing that exists changes.

-- Deletes one batch of a marked project's transcripts, so that a large project
-- goes a few at a time and not in one statement. The caller removes the batch's
-- files first. Ids already gone are skipped, so sending a batch again is safe:
-- nothing can enter a marked branch (transcripts_project_guard), so what is
-- left only shrinks. finish_project_delete then deletes the emptied branch.
--
-- At most 4 ids: a 10-hour transcript takes about 2 s when none of it is cached,
-- and a batch that first waited for a save (up to 45 s) must still finish within
-- the limits, which are finish_project_delete's. The route's batch size is the
-- same number (lib/transcripts/delete.server.ts).
CREATE FUNCTION public.delete_project_transcripts(p_id uuid, p_transcript_ids uuid[]) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    SET statement_timeout TO '55s'
    SET lock_timeout TO '55s'
    AS $$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
  v_ids uuid[];
  v_transcript_ids uuid[];
  v_deleted integer;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501';
  END IF;
  IF cardinality(p_transcript_ids) > 4 THEN
    RAISE EXCEPTION 'too many transcripts in one batch' USING ERRCODE = 'SP003';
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

  -- Lock before looking at the folders, so no link or save can land between
  -- the check and the delete.
  PERFORM 1
  FROM public.transcripts
  WHERE user_id = v_user AND project_id = ANY(v_ids) AND id = ANY(p_transcript_ids)
  ORDER BY id
  FOR UPDATE;

  SELECT array_agg(t.id) INTO v_transcript_ids
  FROM public.transcripts AS t
  WHERE t.user_id = v_user AND t.project_id = ANY(v_ids) AND t.id = ANY(p_transcript_ids);

  IF EXISTS (SELECT 1 FROM public.transcript_folder_objects(v_user, v_transcript_ids)) THEN
    RAISE EXCEPTION 'project files still exist' USING ERRCODE = 'PJ005';
  END IF;

  DELETE FROM public.transcripts
  WHERE user_id = v_user AND id = ANY(v_transcript_ids);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

-- Moves transcripts into a project in one statement and returns the ids it
-- moved; one missing from the answer is no longer the caller's to see. It runs
-- as the caller, so the row policy, the project_id column grant and the
-- project triggers decide, as for a plain update. One array and not rows: the
-- API would cut rows at 1,000.
CREATE FUNCTION public.move_transcripts_to_project(p_ids uuid[], p_project_id uuid) RETURNS uuid[]
    LANGUAGE sql SECURITY INVOKER
    SET search_path TO ''
    AS $$
  WITH moved AS (
    UPDATE public.transcripts SET project_id = p_project_id
    WHERE id = ANY(p_ids)
    RETURNING id
  )
  SELECT coalesce(array_agg(id), '{}'::uuid[]) FROM moved;
$$;

-- Every tag the caller owns and the transcripts carrying each, read in one
-- statement so the two always agree. The order is fixed: the app compares each
-- answer with the one before to tell that nothing changed. Row policies decide
-- what is read.
CREATE FUNCTION public.tags_snapshot() RETURNS jsonb
    LANGUAGE sql STABLE SECURITY INVOKER
    SET search_path TO ''
    AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'tag', to_jsonb(t),
    'transcript_ids', coalesce(l.transcript_ids, '[]'::jsonb)
  ) ORDER BY t.created_at, t.id), '[]'::jsonb)
  FROM public.tags AS t
  LEFT JOIN (
    SELECT tag_id, jsonb_agg(transcript_id ORDER BY transcript_id) AS transcript_ids
    FROM public.transcript_tags
    GROUP BY tag_id
  ) AS l ON l.tag_id = t.id;
$$;

REVOKE ALL ON FUNCTION public.delete_project_transcripts(uuid, uuid[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.move_transcripts_to_project(uuid[], uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.tags_snapshot() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_project_transcripts(uuid, uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.move_transcripts_to_project(uuid[], uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.tags_snapshot() TO authenticated;
