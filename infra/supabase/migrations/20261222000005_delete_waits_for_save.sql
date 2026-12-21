-- A save may run for 45 s and holds the transcript's row. The delete routes
-- remove the files before they call these functions, so giving up on that row
-- after 8 s would leave a transcript whose audio is gone. 55 s outlasts any
-- save that began first, with time left to delete, and stays under the 60 s an
-- API request may take. Both limits are needed: the API's login role also caps
-- waiting for a lock at 8 s.
ALTER FUNCTION public.delete_transcript(uuid) SET statement_timeout TO '55s';
ALTER FUNCTION public.delete_transcript(uuid) SET lock_timeout TO '55s';
ALTER FUNCTION public.finish_project_delete(uuid, uuid[]) SET statement_timeout TO '55s';
ALTER FUNCTION public.finish_project_delete(uuid, uuid[]) SET lock_timeout TO '55s';
