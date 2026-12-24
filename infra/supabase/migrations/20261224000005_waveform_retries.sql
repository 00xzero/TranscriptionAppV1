-- How often a waveform that failed was asked for again (retry-waveforms).
-- Written by the server only: browsers can insert and update just the columns
-- they were granted.
ALTER TABLE public.transcripts ADD COLUMN waveform_retries smallint NOT NULL DEFAULT 0
  CONSTRAINT transcripts_waveform_retries_not_negative CHECK (waveform_retries >= 0);
