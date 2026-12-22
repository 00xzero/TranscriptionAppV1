-- One private signal per owner whenever their transcripts or projects change:
-- "this list changed", with no row data. Their open tabs reload that list.
-- It replaces the deletes-only signal and the row changes tabs used to follow
-- through the supabase_realtime publication.
--
-- realtime.send writes to realtime.messages in the same transaction, so a
-- signal goes out only once its change is visible, and never for one rolled
-- back. It turns its own failure into a warning, so it can't fail the write.

CREATE FUNCTION public.broadcast_list_change() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_owners uuid[];
  v_owner uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    -- Both sides: if a row ever moves to another owner, both lists changed.
    v_owners := ARRAY(SELECT user_id FROM changed_rows UNION SELECT user_id FROM rows_before);
  ELSE
    v_owners := ARRAY(SELECT DISTINCT user_id FROM changed_rows);
  END IF;

  FOREACH v_owner IN ARRAY v_owners LOOP
    PERFORM realtime.send(
      jsonb_build_object('table', TG_TABLE_NAME),
      'changed',
      'projects-v1:' || v_owner::text,
      true
    );
  END LOOP;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.broadcast_list_change() FROM PUBLIC;

DROP TRIGGER transcripts_delete_invalidation ON public.transcripts;
DROP TRIGGER projects_delete_invalidation ON public.projects;
DROP FUNCTION public.broadcast_projects_v1_deletes();

-- Postgres allows a transition table only on a trigger for a single event.
CREATE TRIGGER transcripts_inserted_signal AFTER INSERT ON public.transcripts
  REFERENCING NEW TABLE AS changed_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.broadcast_list_change();
CREATE TRIGGER transcripts_updated_signal AFTER UPDATE ON public.transcripts
  REFERENCING OLD TABLE AS rows_before NEW TABLE AS changed_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.broadcast_list_change();
CREATE TRIGGER transcripts_deleted_signal AFTER DELETE ON public.transcripts
  REFERENCING OLD TABLE AS changed_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.broadcast_list_change();

CREATE TRIGGER projects_inserted_signal AFTER INSERT ON public.projects
  REFERENCING NEW TABLE AS changed_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.broadcast_list_change();
CREATE TRIGGER projects_updated_signal AFTER UPDATE ON public.projects
  REFERENCING OLD TABLE AS rows_before NEW TABLE AS changed_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.broadcast_list_change();
CREATE TRIGGER projects_deleted_signal AFTER DELETE ON public.projects
  REFERENCING OLD TABLE AS changed_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.broadcast_list_change();

-- Same rule as before under a name that fits: receive only, and only one's own
-- topic. Made again, not renamed: hosted's postgres role doesn't own
-- realtime.messages and may create and drop policies there, but not rename one.
DROP POLICY "Users can receive own Projects v1 delete invalidations" ON realtime.messages;
CREATE POLICY "Users can receive own list change signals" ON realtime.messages
  FOR SELECT TO authenticated
  USING (
    extension = 'broadcast'
    AND realtime.topic() = 'projects-v1:' || (SELECT public.current_user_id() AS uid)::text
  );

-- Nothing reads row changes any more. Signals use Realtime's own publication.
ALTER PUBLICATION supabase_realtime DROP TABLE public.transcripts, public.projects;
