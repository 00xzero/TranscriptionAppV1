-- ElevenLabs, the fourth engine. Its profanity masking writes labels into the
-- text, so it is never recorded as masking (transcripts_profanity_supported
-- refuses it already).
ALTER TABLE public.transcripts
  DROP CONSTRAINT transcripts_engine_check,
  DROP CONSTRAINT transcripts_filler_words_always_kept,
  DROP CONSTRAINT transcripts_filler_words_supported,
  ADD CONSTRAINT transcripts_engine_check CHECK (engine IN ('deepgram', 'soniox', 'assemblyai', 'elevenlabs')),
  ADD CONSTRAINT transcripts_filler_words_always_kept CHECK (
    keep_filler_words IS TRUE
    OR ((engine <> 'assemblyai' OR model IS NOT NULL) AND (engine <> 'elevenlabs' OR language <> 'ja'))
  ),
  ADD CONSTRAINT transcripts_filler_words_supported CHECK (
    keep_filler_words IS NOT TRUE
    OR (engine = 'deepgram' AND language = 'en' AND model IS DISTINCT FROM 'whisper-large')
    OR (engine = 'assemblyai' AND (model IS NULL OR language = 'en'))
    OR engine = 'elevenlabs'
  );

ALTER TABLE public.engine_copies_to_delete
  DROP CONSTRAINT engine_copies_to_delete_engine_check,
  ADD CONSTRAINT engine_copies_to_delete_engine_check CHECK (engine IN ('soniox', 'assemblyai', 'elevenlabs'));

-- ElevenLabs gives a job two ids: the transcript's, which is engine_request_id,
-- and the only one its callback names if the job fails, which is this.
ALTER TABLE public.jobs ADD COLUMN engine_failure_id text;

-- As it was, and it may set the new column.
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
    'finished_at', 'started_at', 'engine_request_id', 'engine_failure_id',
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
    engine_request_id = COALESCE(p_extra_fields->>'engine_request_id', engine_request_id),
    engine_failure_id = COALESCE(p_extra_fields->>'engine_failure_id', engine_failure_id),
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
