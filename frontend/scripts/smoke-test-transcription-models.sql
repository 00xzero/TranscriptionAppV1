-- Local-only behavioural coverage for transcripts.engine and model: a browser
-- may choose them, but a model only with its own engine, in a language it follows, and never
-- recorded as doing what it can't (core/transcription/engines/capabilities.ts).
-- Run with psql -v ON_ERROR_STOP=1; all fixtures are rolled back.
BEGIN;

CREATE FUNCTION pg_temp.assert_true(value boolean, message text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF value IS DISTINCT FROM true THEN RAISE EXCEPTION 'assertion failed: %', message; END IF; END;
$$;
CREATE FUNCTION pg_temp.accepted(p_engine text, p_model text, p_language text, p_speakers boolean, p_fillers boolean, p_mask boolean)
RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.transcripts (user_id, title, engine, model, language, detect_speakers, keep_filler_words, mask_profanity, capture_source)
  VALUES ('f1000000-0000-4000-8000-000000000001', 'Model', p_engine, p_model, p_language, p_speakers, p_fillers, p_mask, 'file');
  RETURN true;
EXCEPTION WHEN check_violation THEN RETURN false;
END;
$$;

INSERT INTO public.app_users (id, workos_user_id) VALUES
  ('f1000000-0000-4000-8000-000000000001', 'user_f1000000000040008000000000000001');

SELECT pg_temp.assert_true(
  has_column_privilege('authenticated', 'public.transcripts', 'model', 'INSERT')
  AND NOT has_column_privilege('authenticated', 'public.transcripts', 'model', 'UPDATE'),
  'a browser sets the model with the row and never changes it');

SELECT pg_temp.assert_true(
  pg_temp.accepted(engine, model, language, speakers, fillers, mask) = expected,
  format('%s %s in %s (speakers %s, fillers %s, mask %s) should be %s', engine, model, language, speakers, fillers, mask,
    CASE WHEN expected THEN 'accepted' ELSE 'refused' END))
FROM (VALUES
  -- engine, model, language, speakers, fillers, mask, accepted
  ('deepgram', NULL, 'en', true, true, true, true),
  ('assemblyai', NULL, 'ru', true, true, false, true),
  ('assemblyai', NULL, 'en', true, false, false, false),
  ('deepgram', 'nova-3-medical', 'multi', true, false, true, true),
  ('deepgram', 'nova-3-medical', 'en', true, true, true, true),
  ('deepgram', 'nova-3-medical', 'fr', true, false, false, false),
  ('deepgram', 'nova-3-pharma', 'en', true, true, true, true),
  ('deepgram', 'nova-3-pharma', 'multi', true, false, false, false),
  ('deepgram', 'whisper-large', 'ja', false, false, false, true),
  ('deepgram', 'whisper-large', 'multi', false, false, false, false),
  ('deepgram', 'whisper-large', 'en', true, false, false, false),
  ('deepgram', 'whisper-large', 'en', false, true, false, false),
  ('deepgram', 'whisper-large', 'en', false, false, true, false),
  ('assemblyai', 'universal-2', 'en', true, false, true, true),
  ('assemblyai', 'universal-2', 'en', true, true, true, true),
  ('assemblyai', 'universal-2', 'es', true, false, true, true),
  ('assemblyai', 'universal-2', 'es', true, true, false, false),
  ('assemblyai', 'universal-2', 'ru', true, false, true, false),
  ('assemblyai', 'universal-2', 'ja', true, false, false, false),
  ('assemblyai', 'universal-2', 'multi', true, false, false, false),
  ('soniox', 'whisper-large', 'en', false, false, false, false),
  ('deepgram', 'universal-2', 'en', true, true, false, false),
  ('deepgram', 'nova-9', 'en', true, true, false, false),
  ('elevenlabs', NULL, 'en', true, true, false, true),
  ('elevenlabs', NULL, 'multi', false, false, false, true),
  ('elevenlabs', NULL, 'ja', true, true, false, true),
  ('elevenlabs', NULL, 'ja', true, false, false, false),
  ('elevenlabs', NULL, 'en', true, true, true, false),
  ('elevenlabs', 'universal-2', 'en', true, true, false, false),
  ('speechmatics', NULL, 'en', true, true, false, true),
  ('speechmatics', NULL, 'hi', false, false, false, true),
  ('speechmatics', NULL, 'ja', true, true, false, true),
  ('speechmatics', NULL, 'ja', true, false, false, false),
  ('speechmatics', NULL, 'multi', true, false, false, false),
  ('speechmatics', NULL, 'en', true, true, true, false),
  ('speechmatics', 'melia-1', 'multi', true, false, false, true),
  ('speechmatics', 'melia-1', 'multi', true, true, false, false),
  ('speechmatics', 'melia-1', 'en', true, false, false, false),
  ('deepgram', 'melia-1', 'multi', true, false, false, false),
  ('soniox', NULL, 'multi', true, false, false, true),
  ('revoice', NULL, 'en', true, false, false, false)
) AS cases (engine, model, language, speakers, fillers, mask, expected);

-- Speechmatics takes uploads only; the others take recordings too.
CREATE FUNCTION pg_temp.captured(p_engine text, p_source text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.transcripts (user_id, title, engine, capture_source)
  VALUES ('f1000000-0000-4000-8000-000000000001', 'Captured', p_engine, p_source);
  RETURN true;
EXCEPTION WHEN check_violation THEN RETURN false;
END;
$$;
SELECT pg_temp.assert_true(
  pg_temp.captured('speechmatics', 'file') AND pg_temp.captured('elevenlabs', 'recording') AND pg_temp.captured('elevenlabs', NULL),
  'an upload with Speechmatics and a recording with another engine are accepted');
SELECT pg_temp.assert_true(
  NOT pg_temp.captured('speechmatics', 'recording') AND NOT pg_temp.captured('speechmatics', NULL),
  'with Speechmatics, a recording is refused, and so is a row that does not say what it is');

ROLLBACK;
SELECT 'transcription models smoke test passed' AS result;
