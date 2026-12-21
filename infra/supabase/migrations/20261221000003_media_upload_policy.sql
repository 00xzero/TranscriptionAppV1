-- Media uploads go only into a transcript of one's own that has no media
-- linked yet. Capture uploads with upsert, so a retry over an existing file is
-- an UPDATE: both policies carry the same rule, UPDATE on the file as it is
-- and as it will be. Storage checks them when an upload starts, so once media
-- is linked no new upload into that folder can start from the browser; one
-- already under way can still finish. Media preparation replaces files with
-- the admin client and is unaffected.

DROP POLICY "Users can upload to own folder" ON storage.objects;
DROP POLICY "Users can update own files" ON storage.objects;

-- Folder names are compared as text, so a malformed one is refused rather
-- than failing a uuid cast.
CREATE POLICY "Users can upload to own folder" ON storage.objects FOR INSERT
  WITH CHECK (bucket_id = 'media' AND EXISTS (
    SELECT 1 FROM public.transcripts AS t
    WHERE t.user_id = (SELECT public.current_user_id())
      AND t.user_id::text = (storage.foldername(name))[1]
      AND t.id::text = (storage.foldername(name))[2]
      AND t.source_object_key IS NULL));

CREATE POLICY "Users can update own files" ON storage.objects FOR UPDATE
  USING (bucket_id = 'media' AND EXISTS (
    SELECT 1 FROM public.transcripts AS t
    WHERE t.user_id = (SELECT public.current_user_id())
      AND t.user_id::text = (storage.foldername(name))[1]
      AND t.id::text = (storage.foldername(name))[2]
      AND t.source_object_key IS NULL))
  WITH CHECK (bucket_id = 'media' AND EXISTS (
    SELECT 1 FROM public.transcripts AS t
    WHERE t.user_id = (SELECT public.current_user_id())
      AND t.user_id::text = (storage.foldername(name))[1]
      AND t.id::text = (storage.foldername(name))[2]
      AND t.source_object_key IS NULL));
