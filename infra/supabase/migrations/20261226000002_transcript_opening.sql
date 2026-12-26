-- What search's preview shows of a transcript nothing was searched for in: who
-- spoke, in the order they first speak, for how long, and its first lines.
-- Row security keeps it to the caller's own.
CREATE FUNCTION public.transcript_opening(p_transcript_id uuid) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY INVOKER
  SET search_path = ''
  AS $$
  SELECT jsonb_build_object(
    'speakers', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', sp.id, 'transcript_id', sp.transcript_id, 'ordinal', sp.ordinal, 'custom_label', sp.custom_label,
        'person_id', sp.person_id, 'talk_ms', spoken.talk_ms)
        ORDER BY spoken.first_ms, spoken.first_id)
      FROM (
        SELECT s.speaker_id, min(s.start_ms) AS first_ms, (array_agg(s.id ORDER BY s.start_ms, s.id))[1] AS first_id,
          sum(GREATEST(s.end_ms - s.start_ms, 0)) AS talk_ms
        FROM public.segments AS s
        WHERE s.transcript_id = p_transcript_id AND s.speaker_id IS NOT NULL
        GROUP BY s.speaker_id
      ) AS spoken
      JOIN public.speakers AS sp ON sp.id = spoken.speaker_id), '[]'),
    'lines', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', first.id, 'start_ms', first.start_ms, 'speaker_id', first.speaker_id, 'text', first.text)
        ORDER BY first.start_ms, first.id)
      FROM (
        SELECT s.id, s.start_ms, s.speaker_id, s.text FROM public.segments AS s
        WHERE s.transcript_id = p_transcript_id ORDER BY s.start_ms, s.id LIMIT 4
      ) AS first), '[]'))
$$;

REVOKE ALL ON FUNCTION public.transcript_opening(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.transcript_opening(uuid) TO authenticated;
