-- Capture links an upload to its transcript through one guarded function; the
-- browser can no longer write source_object_key itself.

CREATE FUNCTION public.link_transcript_source(
  p_transcript_id uuid,
  p_key text,
  p_title text DEFAULT NULL,
  p_expected_title text DEFAULT NULL
) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = ''
  AS $$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
  v_folder text := v_user::text || '/' || p_transcript_id::text || '/';
  v_key text;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;
  -- A file directly inside the transcript's own folder: not the folder itself,
  -- and not inside a subfolder.
  IF p_key IS NULL OR NOT starts_with(p_key, v_folder) OR p_key = v_folder
     OR strpos(substr(p_key, length(v_folder) + 1), '/') > 0 THEN
    RAISE EXCEPTION 'invalid media key' USING ERRCODE = 'SP003';
  END IF;

  -- The first link, only once the file is stored. A recovered title replaces
  -- the title capture read before its upload, never a rename made since.
  UPDATE public.transcripts
  SET source_object_key = p_key,
      title = CASE WHEN p_title IS NOT NULL AND title IS NOT DISTINCT FROM p_expected_title
                   THEN p_title ELSE title END
  WHERE id = p_transcript_id AND user_id = v_user AND source_object_key IS NULL
    AND EXISTS (SELECT 1 FROM storage.objects AS o WHERE o.bucket_id = 'media' AND o.name = p_key);
  IF FOUND THEN RETURN; END IF;

  SELECT source_object_key INTO v_key
  FROM public.transcripts WHERE id = p_transcript_id AND user_id = v_user;
  IF NOT FOUND THEN RAISE EXCEPTION 'transcript not found' USING ERRCODE = 'SP001'; END IF;
  -- Its own earlier link, whose answer was lost: nothing is written again.
  IF v_key = p_key THEN RETURN; END IF;
  IF v_key IS NULL THEN RAISE EXCEPTION 'media not uploaded' USING ERRCODE = 'SP001'; END IF;
  RAISE EXCEPTION 'this transcript already has other media' USING ERRCODE = 'SP002';
END;
$$;

REVOKE ALL ON FUNCTION public.link_transcript_source(uuid, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.link_transcript_source(uuid, text, text, text) TO authenticated;

REVOKE UPDATE (source_object_key) ON public.transcripts FROM authenticated;

-- With the column grant gone no browser write reaches source_object_key, so
-- the trigger keeps only its waveform rules.
CREATE OR REPLACE FUNCTION public.protect_transcript_server_columns() RETURNS trigger
    LANGUAGE plpgsql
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

    RETURN NEW;
END;
$$;
