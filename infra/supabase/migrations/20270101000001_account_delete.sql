-- Deleting an account. Marking it locks it everywhere at once; the
-- delete-accounts job then removes what it owns, and its row last.

ALTER TABLE public.app_users ADD COLUMN deleting_at timestamptz;
GRANT DELETE ON TABLE public.app_users TO service_role;

-- As before, but nobody is signed in to an account that is being deleted. Every
-- policy and function asks this, so they all refuse it.
CREATE OR REPLACE FUNCTION public.current_user_id() RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT id FROM public.app_users
  WHERE workos_user_id = (SELECT auth.jwt() ->> 'sub') AND deleting_at IS NULL
$$;

-- Deletes the next few transcripts of a marked account or, once none is left,
-- everything else it owns. True when nothing remains. Each call is one short
-- transaction. The limits are delete_project_transcripts's: a save may hold a
-- transcript for 45 s.
CREATE FUNCTION public.delete_account_rows(p_user_id uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    SET statement_timeout TO '55s'
    SET lock_timeout TO '55s'
    AS $$
DECLARE
  v_ids uuid[];
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.app_users WHERE id = p_user_id AND deleting_at IS NOT NULL) THEN
    RAISE EXCEPTION 'account is not being deleted' USING ERRCODE = 'AC001';
  END IF;

  SELECT array_agg(t.id) INTO v_ids
  FROM (
    SELECT id FROM public.transcripts WHERE user_id = p_user_id ORDER BY id LIMIT 4 FOR UPDATE
  ) AS t;

  IF v_ids IS NOT NULL THEN
    -- Some name their transcript only in the event. Once it has gone, nothing
    -- says whose they were.
    DELETE FROM public.failed_events
    WHERE transcript_id = ANY(v_ids) OR event_data ->> 'transcriptId' = ANY(v_ids::text[]);
    DELETE FROM public.transcripts WHERE id = ANY(v_ids);
    RETURN false;
  END IF;

  PERFORM public.lock_speaker_identity_writes(p_user_id);
  DELETE FROM public.projects WHERE user_id = p_user_id;
  DELETE FROM public.people WHERE user_id = p_user_id;
  DELETE FROM public.organisations WHERE user_id = p_user_id;
  DELETE FROM public.tags WHERE user_id = p_user_id;
  RETURN true;
END;
$$;

-- The next files of a marked account, in the shape of transcript_delete_inventory.
CREATE FUNCTION public.account_files_to_delete(p_user_id uuid)
    RETURNS TABLE(media_keys text[], waveform_keys text[], result_keys text[])
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.app_users WHERE id = p_user_id AND deleting_at IS NOT NULL) THEN
    RAISE EXCEPTION 'account is not being deleted' USING ERRCODE = 'AC001';
  END IF;

  RETURN QUERY
  SELECT
    COALESCE(array_agg(f.name) FILTER (WHERE f.bucket_id = 'media'), '{}'::text[]),
    COALESCE(array_agg(f.name) FILTER (WHERE f.bucket_id = 'waveforms'), '{}'::text[]),
    COALESCE(array_agg(f.name) FILTER (WHERE f.bucket_id = 'transcription-results'), '{}'::text[])
  FROM (
    SELECT o.bucket_id, o.name
    FROM storage.objects AS o
    WHERE o.bucket_id IN ('media', 'waveforms', 'transcription-results')
      -- Everything under '<account>/', as a range ('/' + 1 = '0') so the index serves it.
      AND o.name COLLATE "C" >= p_user_id::text || '/'
      AND o.name COLLATE "C" < p_user_id::text || '0'
    LIMIT 300
  ) AS f;
END;
$$;

REVOKE ALL ON FUNCTION public.delete_account_rows(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.account_files_to_delete(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_account_rows(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.account_files_to_delete(uuid) TO service_role;
