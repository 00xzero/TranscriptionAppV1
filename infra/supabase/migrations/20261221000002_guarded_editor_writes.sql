-- The editor writes segment text and titles only through its guarded
-- functions. Both already filter by owner and name every object in full, so
-- they can run as their owner once the browser's direct grants are gone.

ALTER FUNCTION public.set_segment_texts_guarded(jsonb) SECURITY DEFINER;
ALTER FUNCTION public.update_transcript_title_guarded(uuid, text, text) SECURITY DEFINER;

REVOKE UPDATE (text, is_edited) ON public.segments FROM authenticated;
DROP POLICY "Users can edit own transcript segments" ON public.segments;

-- INSERT (title) stays for creates; UPDATE (project_id) stays for moves.
REVOKE UPDATE (title) ON public.transcripts FROM authenticated;
