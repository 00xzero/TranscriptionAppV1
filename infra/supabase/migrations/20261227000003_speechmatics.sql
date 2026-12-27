-- Speechmatics, the fifth engine. Its main model, Enhanced, follows one
-- language; its other one, Melia, is offered for mixed languages alone and
-- never writes filler words. It masks nothing (transcripts_profanity_supported
-- refuses it already).
ALTER TABLE public.transcripts
  DROP CONSTRAINT transcripts_engine_check,
  DROP CONSTRAINT transcripts_model_supported,
  DROP CONSTRAINT transcripts_filler_words_always_kept,
  DROP CONSTRAINT transcripts_filler_words_supported,
  ADD CONSTRAINT transcripts_engine_check CHECK (engine IN ('deepgram', 'soniox', 'assemblyai', 'elevenlabs', 'speechmatics')),
  ADD CONSTRAINT transcripts_model_supported CHECK (
    (model IS NULL AND (engine <> 'speechmatics' OR language <> 'multi'))
    OR (engine = 'deepgram' AND model = 'nova-3-medical' AND language IN ('en', 'multi'))
    OR (engine = 'deepgram' AND model = 'nova-3-pharma' AND language = 'en')
    OR (engine = 'deepgram' AND model = 'whisper-large' AND language <> 'multi')
    OR (engine = 'assemblyai' AND model = 'universal-2' AND language NOT IN ('multi', 'ja'))
    -- Not "=": without a model that is unknown, which a check lets through.
    OR (engine = 'speechmatics' AND model IS NOT DISTINCT FROM 'melia-1' AND language = 'multi')
  ),
  ADD CONSTRAINT transcripts_filler_words_always_kept CHECK (
    keep_filler_words IS TRUE
    OR ((engine <> 'assemblyai' OR model IS NOT NULL) AND (engine NOT IN ('elevenlabs', 'speechmatics') OR language <> 'ja'))
  ),
  ADD CONSTRAINT transcripts_filler_words_supported CHECK (
    keep_filler_words IS NOT TRUE
    OR (engine = 'deepgram' AND language = 'en' AND model IS DISTINCT FROM 'whisper-large')
    OR (engine = 'assemblyai' AND (model IS NULL OR language = 'en'))
    OR engine = 'elevenlabs'
    OR (engine = 'speechmatics' AND model IS NULL)
  ),
  -- It is offered for uploads only, whatever format a browser records in. A row
  -- that doesn't say which it is, is refused too.
  ADD CONSTRAINT transcripts_uploads_only CHECK (engine <> 'speechmatics' OR capture_source IS NOT DISTINCT FROM 'file');

ALTER TABLE public.engine_copies_to_delete
  DROP CONSTRAINT engine_copies_to_delete_engine_check,
  ADD CONSTRAINT engine_copies_to_delete_engine_check CHECK (engine IN ('soniox', 'assemblyai', 'elevenlabs', 'speechmatics'));
