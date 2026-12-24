-- Soniox and AssemblyAI keep a job for 30 days unless it is deleted there. The
-- row that holds its id goes with the transcript, so a copy still to be deleted
-- is written down here first. A background job (delete-engine-copies) deletes
-- it at the engine and removes the row only once the engine confirms it. It
-- names no person and no transcript.
CREATE TABLE public.engine_copies_to_delete (
  engine text NOT NULL CHECK (engine IN ('soniox', 'assemblyai')),
  request_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- When to try next: moved on after each failure.
  due_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (engine, request_id)
);
CREATE INDEX idx_engine_copies_to_delete_due_at ON public.engine_copies_to_delete (due_at);

ALTER TABLE public.engine_copies_to_delete ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Service role has full access to engine_copies_to_delete" ON public.engine_copies_to_delete
  TO service_role USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.engine_copies_to_delete TO service_role;

-- In the delete's own transaction, whatever deletes the transcript: itself, its
-- project or its account. Every job goes in, also one whose copy was deleted
-- already, since deleting it twice is harmless. An id starting with `reused:`
-- is ours, not an engine's (core/transcription/attempt.ts).
CREATE FUNCTION public.queue_engine_copies_of_transcript() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO ''
  AS $$
BEGIN
  IF OLD.engine <> 'deepgram' THEN
    INSERT INTO public.engine_copies_to_delete (engine, request_id)
    SELECT OLD.engine, j.engine_request_id
    FROM public.jobs AS j
    WHERE j.transcript_id = OLD.id
      AND j.engine_request_id IS NOT NULL
      AND NOT starts_with(j.engine_request_id, 'reused:')
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION public.queue_engine_copies_of_transcript() FROM PUBLIC;

CREATE TRIGGER transcripts_queue_engine_copies BEFORE DELETE ON public.transcripts
  FOR EACH ROW EXECUTE FUNCTION public.queue_engine_copies_of_transcript();
