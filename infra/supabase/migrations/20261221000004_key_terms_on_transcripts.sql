-- Key terms live on the transcript row, written with it in one insert, and
-- the watchlist table goes.

-- The create route's rule (KeyTermSchema in contracts/api.ts), exactly: at
-- most 100 terms; each at most 100 UTF-16 units (JavaScript's length: one per
-- character, two above U+FFFF) and at most 6 words, split on the characters
-- JavaScript's \s matches. A flat array with no null terms. A CHECK can't loop
-- over an array, hence the function; Postgres runs a CHECK as the role writing
-- the row, so both roles that write transcripts may call it.
CREATE FUNCTION public.key_terms_valid(p_terms text[]) RETURNS boolean
  LANGUAGE sql IMMUTABLE
  SET search_path = ''
  AS $$
  SELECT coalesce(array_ndims(p_terms), 1) = 1
     AND cardinality(p_terms) <= 100
     AND NOT EXISTS (
       SELECT 1 FROM unnest(p_terms) AS t(term)
       WHERE term IS NULL
          OR char_length(term)
             + (SELECT count(*) FROM regexp_matches(term, '[\U00010000-\U0010FFFF]', 'g')) > 100
          OR (SELECT count(*) FROM regexp_matches(term,
               '[^\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+', 'g')) > 6)
$$;

REVOKE ALL ON FUNCTION public.key_terms_valid(text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.key_terms_valid(text[]) TO authenticated, service_role;

ALTER TABLE public.transcripts ADD COLUMN key_terms text[] NOT NULL DEFAULT '{}';

-- Existing terms, copied exactly, duplicates included. The watchlist was read
-- without an order; this one is chosen (terms saved together share
-- created_at). The copy leaves updated_at as it was: the trigger is off only
-- inside this migration's transaction, which holds the table lock.
ALTER TABLE public.transcripts DISABLE TRIGGER update_transcripts_updated_at;
UPDATE public.transcripts AS t
SET key_terms = w.terms
FROM (
  SELECT transcript_id, array_agg(term ORDER BY created_at, ctid) AS terms
  FROM public.watchlist
  GROUP BY transcript_id
) AS w
WHERE w.transcript_id = t.id;
ALTER TABLE public.transcripts ENABLE TRIGGER update_transcripts_updated_at;

-- Checked on every row, existing ones included: a term over the limits stops
-- the migration and leaves everything as it was.
ALTER TABLE public.transcripts
  ADD CONSTRAINT transcripts_key_terms_valid CHECK (public.key_terms_valid(key_terms));

GRANT INSERT (key_terms) ON public.transcripts TO authenticated;

-- Its policies, grants, index and trigger go with it.
DROP TABLE public.watchlist;
