-- The editor's reload reads a transcript's segments and speakers in one
-- statement, so a segment never arrives before the speaker it names. NULL
-- when the transcript isn't there or isn't the caller's, as before.
CREATE OR REPLACE FUNCTION public.get_editor_segment_snapshot(p_transcript_id uuid) RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  SELECT jsonb_build_object(
    'segments', COALESCE((
      SELECT jsonb_agg(to_jsonb(s) ORDER BY s.start_ms, s.id)
      FROM public.segments s
      WHERE s.transcript_id = t.id
    ), '[]'::jsonb),
    'speakers', COALESCE((
      SELECT jsonb_agg(to_jsonb(sp) ORDER BY sp.ordinal)
      FROM public.speakers sp
      WHERE sp.transcript_id = t.id
    ), '[]'::jsonb)
  )
  FROM public.transcripts t
  WHERE t.id = p_transcript_id;
$$;
