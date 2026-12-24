-- The column holds the engine's own id for the job, never an Inngest event's.
-- One request belongs to one job: Deepgram's errors name only the request.
ALTER TABLE public.jobs RENAME COLUMN inngest_event_id TO engine_request_id;
DROP INDEX public.idx_jobs_inngest_event_id;
CREATE UNIQUE INDEX idx_jobs_engine_request_id ON public.jobs (engine_request_id);

-- Every job is a transcription, so the column said nothing.
DROP INDEX public.idx_jobs_one_active_per_transcript;
DROP INDEX public.idx_jobs_type_status_created_at;
DROP INDEX public.idx_jobs_type_status_started_at;
-- startTranscription recognises a conflict by this index's name.
CREATE UNIQUE INDEX idx_jobs_one_active_per_transcript ON public.jobs (transcript_id)
  WHERE status IN ('queued', 'processing');
CREATE INDEX idx_jobs_status_created_at ON public.jobs (status, created_at);
CREATE INDEX idx_jobs_status_started_at ON public.jobs (status, started_at);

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
        WHERE transcript_id = v_transcript_id
        ORDER BY created_at DESC LIMIT 1
      )
    END
  INTO v_new_status
  FROM public.jobs
  WHERE transcript_id = v_transcript_id;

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

CREATE OR REPLACE FUNCTION "public"."refuse_completed_transcript_restart"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_status text;
BEGIN
  IF NEW.status IN ('queued', 'processing') THEN
    SELECT status INTO v_status FROM public.transcripts
    WHERE id = NEW.transcript_id FOR NO KEY UPDATE;
    IF v_status = 'completed' THEN
      RAISE EXCEPTION 'completed transcripts cannot be restarted' USING ERRCODE = 'SP004';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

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
    'finished_at', 'started_at', 'engine_request_id',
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

ALTER TABLE public.jobs DROP COLUMN type;
