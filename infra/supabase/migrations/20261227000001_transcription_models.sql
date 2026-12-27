-- The model a transcript was asked to be made with, when not its engine's main
-- one. engine_model stays what the engine says really made it.
ALTER TABLE public.transcripts ADD COLUMN model text;

ALTER TABLE public.transcripts ADD CONSTRAINT transcripts_model_supported CHECK (
  model IS NULL
  OR (engine = 'deepgram' AND model = 'nova-3-medical' AND language IN ('en', 'multi'))
  OR (engine = 'deepgram' AND model = 'nova-3-pharma' AND language = 'en')
  OR (engine = 'deepgram' AND model = 'whisper-large' AND language <> 'multi')
  OR (engine = 'assemblyai' AND model = 'universal-2' AND language NOT IN ('multi', 'ja'))
);

-- Set with the row and never changed, like the other options.
GRANT INSERT (model) ON public.transcripts TO authenticated;

-- What a model can't do is recorded off. Whisper tells no speakers apart, masks
-- nothing and has no filler words setting; Universal-2 has one, in English only.
ALTER TABLE public.transcripts
  DROP CONSTRAINT transcripts_filler_words_always_kept,
  DROP CONSTRAINT transcripts_filler_words_supported,
  DROP CONSTRAINT transcripts_profanity_supported,
  ADD CONSTRAINT transcripts_speakers_supported CHECK (
    NOT detect_speakers OR model IS DISTINCT FROM 'whisper-large'
  ),
  ADD CONSTRAINT transcripts_filler_words_always_kept CHECK (
    engine <> 'assemblyai' OR model IS NOT NULL OR keep_filler_words IS TRUE
  ),
  ADD CONSTRAINT transcripts_filler_words_supported CHECK (
    keep_filler_words IS NOT TRUE
    OR (engine = 'deepgram' AND language = 'en' AND model IS DISTINCT FROM 'whisper-large')
    OR (engine = 'assemblyai' AND (model IS NULL OR language = 'en'))
  ),
  ADD CONSTRAINT transcripts_profanity_supported CHECK (
    NOT mask_profanity
    OR (engine = 'deepgram' AND model IS DISTINCT FROM 'whisper-large')
    OR (engine = 'assemblyai' AND language <> 'ru')
  );

-- Soniox transcripts named no model while v5 was the only one. They keep saying
-- v5 now that v6 is what "Soniox" means.
ALTER TABLE public.transcripts DISABLE TRIGGER USER;
UPDATE public.transcripts SET engine_model = 'stt-async-v5'
WHERE engine = 'soniox' AND engine_model IS NULL AND status = 'completed';
ALTER TABLE public.transcripts ENABLE TRIGGER USER;
