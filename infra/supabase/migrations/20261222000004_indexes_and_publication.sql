-- idx_segments_transcript_order starts with the same column, and nothing
-- looks transcripts up by status alone.
DROP INDEX public.idx_segments_transcript_id;
DROP INDEX public.idx_transcripts_status;

-- The app subscribes to transcripts and projects only.
ALTER PUBLICATION supabase_realtime DROP TABLE public.jobs, public.speakers;
