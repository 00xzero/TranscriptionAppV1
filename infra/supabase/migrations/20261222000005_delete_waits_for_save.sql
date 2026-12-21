-- A save may run for 2 minutes and holds the transcript's row. The delete route
-- removes the files before it calls delete_transcript, so giving up on that row
-- after 8 s would leave a transcript whose audio is gone. With the save's own
-- limit, a delete outlasts any save that began before it. Both limits are
-- needed: the API's login role also caps waiting for a lock at 8 s.
ALTER FUNCTION public.delete_transcript(uuid) SET statement_timeout TO '2min';
ALTER FUNCTION public.delete_transcript(uuid) SET lock_timeout TO '2min';
