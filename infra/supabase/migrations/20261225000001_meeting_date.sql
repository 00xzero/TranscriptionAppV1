-- The day a transcript's meeting took place. NULL means the day the row was
-- added, in the reader's own time zone, so existing rows need no backfill (the
-- database can't know that zone).
ALTER TABLE public.transcripts ADD COLUMN meeting_date date;

-- No day that hasn't begun anywhere yet: UTC+14 is ahead of UTC, hence the
-- day's slack. The browser refuses by the reader's own calendar. The floor
-- keeps out dates no app can read back, such as '-infinity'.
ALTER TABLE public.transcripts ADD CONSTRAINT transcripts_meeting_date_plausible
  CHECK (meeting_date >= DATE '1900-01-01' AND meeting_date <= (now() AT TIME ZONE 'UTC')::date + 1);

-- Set with the row by a recording; changed later only through the function.
GRANT INSERT (meeting_date) ON public.transcripts TO authenticated;

-- Guarded as update_transcript_title_guarded is: it names the date it
-- replaces, and passes when the date asked for is already there, so a save
-- whose answer was lost can be sent again.
CREATE FUNCTION public.set_transcript_meeting_date(p_transcript_id uuid, p_expected_date date, p_meeting_date date)
  RETURNS public.transcripts
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = ''
  AS $$
DECLARE v_row public.transcripts;
BEGIN
  IF (SELECT public.current_user_id()) IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;
  UPDATE public.transcripts SET meeting_date = p_meeting_date
  WHERE id = p_transcript_id AND user_id = (SELECT public.current_user_id())
    AND (meeting_date IS NOT DISTINCT FROM p_expected_date OR meeting_date IS NOT DISTINCT FROM p_meeting_date)
  RETURNING * INTO v_row;
  IF NOT FOUND THEN RAISE EXCEPTION 'meeting date changed since it was read' USING ERRCODE = 'SP002'; END IF;
  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.set_transcript_meeting_date(uuid, date, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_transcript_meeting_date(uuid, date, date) TO authenticated;

-- Whether the audio was recorded in the app or chosen as a file. NULL on rows
-- made before this was kept: nothing stored tells the two apart for certain
-- (both send an upload intent, and media preparation may rename the file), so
-- none is guessed. Set with the row and never changed.
ALTER TABLE public.transcripts ADD COLUMN capture_source text
  CONSTRAINT transcripts_capture_source_check CHECK (capture_source IN ('recording', 'file'));
GRANT INSERT (capture_source) ON public.transcripts TO authenticated;
