-- Segments and words carry their owner, as the other tables do, so reading a
-- transcript's words checks one column instead of listing every segment the
-- account owns. The word columns nothing reads go in the same rewrite; each
-- engine's full result stays in the transcription-results bucket.

-- The backfill rewrites both tables; hosted stops a statement after 2 minutes.
-- The CLI warns that this is outside a transaction, but it sends the file as
-- one, so the limit holds and a failure leaves nothing behind.
SET LOCAL statement_timeout = '10min';

-- Columns first, so the backfill writes smaller rows and fires no trigger.
DROP TRIGGER update_words_updated_at ON public.words;
ALTER TABLE public.words
  DROP COLUMN confidence,
  DROP COLUMN speaker,
  DROP COLUMN speaker_confidence,
  DROP COLUMN paragraph_index,
  DROP COLUMN sentence_end,
  DROP COLUMN created_at,
  DROP COLUMN updated_at;

-- The copy leaves updated_at as it was: the trigger is off only inside this
-- migration's transaction, which holds the table lock.
ALTER TABLE public.segments ADD COLUMN user_id uuid;
ALTER TABLE public.segments DISABLE TRIGGER update_segments_updated_at;
UPDATE public.segments AS s SET user_id = t.user_id
FROM public.transcripts AS t WHERE t.id = s.transcript_id;
ALTER TABLE public.segments ENABLE TRIGGER update_segments_updated_at;

ALTER TABLE public.words ADD COLUMN user_id uuid;
UPDATE public.words AS w SET user_id = s.user_id
FROM public.segments AS s WHERE s.id = w.segment_id;

-- The owner keys replace the single ones: a second foreign key between the
-- same tables would make PostgREST's segments -> words embed ambiguous.
ALTER TABLE public.segments
  ALTER COLUMN user_id SET NOT NULL,
  DROP CONSTRAINT segments_transcript_id_fkey,
  ADD CONSTRAINT segments_id_user_unique UNIQUE (id, user_id),
  ADD CONSTRAINT segments_transcript_owner_fk FOREIGN KEY (transcript_id, user_id)
    REFERENCES public.transcripts (id, user_id) ON DELETE CASCADE;
ALTER TABLE public.words
  ALTER COLUMN user_id SET NOT NULL,
  DROP CONSTRAINT words_segment_id_fkey,
  ADD CONSTRAINT words_segment_owner_fk FOREIGN KEY (segment_id, user_id)
    REFERENCES public.segments (id, user_id) ON DELETE CASCADE;

ALTER POLICY "Users can read own transcript segments" ON public.segments
  USING (user_id = (SELECT public.current_user_id()));
ALTER POLICY "Users can read own transcript words" ON public.words
  USING (user_id = (SELECT public.current_user_id()));

-- Writes the owner, and no longer stores the dropped word fields the payload
-- still carries. The API's 8 s limit would refuse a recording of several
-- hours; PostgREST applies the function's own limit instead. An API request
-- can't run past 60 s, so this and the deletes that wait for it stay below.
CREATE OR REPLACE FUNCTION "public"."save_transcript_segments"("p_transcript_id" "uuid", "p_job_id" "uuid", "p_payload" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    SET "statement_timeout" TO '45s'
    AS $$
DECLARE
    v_user_id UUID;
    v_transcript_status TEXT;
    v_job_status TEXT;
    v_num INT;
    v_speaker_id UUID;
    v_ordinal INT;
    v_segment_count INT := 0;
    v_word_count INT := 0;
    v_max_end_ms INT := 0;
BEGIN
    SELECT user_id INTO v_user_id FROM public.transcripts WHERE id = p_transcript_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'transcript not found' USING ERRCODE = 'SP001'; END IF;
    PERFORM public.lock_speaker_identity_writes(v_user_id);

    -- The row lock serialises ordinal allocation with create_transcript_speaker,
    -- and the checks below with completion.
    SELECT t.user_id, t.status INTO v_user_id, v_transcript_status
    FROM public.transcripts AS t
    WHERE t.id = p_transcript_id
    FOR NO KEY UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'transcript not found' USING ERRCODE = 'SP001';
    END IF;

    -- One active job per transcript, so a processing job is the running attempt.
    SELECT j.status INTO v_job_status
    FROM public.jobs AS j
    WHERE j.id = p_job_id AND j.transcript_id = p_transcript_id;

    IF v_transcript_status = 'completed' OR v_job_status IS DISTINCT FROM 'processing' THEN
        RAISE EXCEPTION 'only the running attempt may save segments' USING ERRCODE = 'SP005';
    END IF;

    -- 1. Delete existing transcript content for this transcript.
    --    words.segment_id FK has ON DELETE CASCADE, so word rows go with them.
    DELETE FROM public.segments WHERE transcript_id = p_transcript_id;

    -- 2. Resolve each diarization index, from the speaker list or from any
    --    segment, to a transcript speaker. A re-run reuses the speaker already
    --    holding that index. A new speaker takes ordinal = index + 1, unless an
    --    earlier speaker (a legacy row or one made by a correction) already
    --    holds that ordinal; then the next free one.
    DROP TABLE IF EXISTS tmp_speaker_mapping;
    CREATE TEMP TABLE tmp_speaker_mapping (
        speaker_num INT PRIMARY KEY,
        speaker_id UUID NOT NULL
    ) ON COMMIT DROP;

    FOR v_num IN
        SELECT n.num
        FROM (
            SELECT x.num
            FROM jsonb_to_recordset(COALESCE(p_payload->'speakers', '[]'::jsonb)) AS x(num INT)
            UNION
            SELECT s.speaker_num
            FROM jsonb_to_recordset(COALESCE(p_payload->'segments', '[]'::jsonb)) AS s(speaker_num INT)
        ) AS n
        WHERE n.num IS NOT NULL
        ORDER BY n.num
    LOOP
        SELECT sp.id INTO v_speaker_id
        FROM public.speakers AS sp
        WHERE sp.transcript_id = p_transcript_id
          AND sp.diarization_index = v_num;

        IF NOT FOUND THEN
            IF EXISTS (
                SELECT 1 FROM public.speakers AS sp
                WHERE sp.transcript_id = p_transcript_id AND sp.ordinal = v_num + 1
            ) THEN
                SELECT COALESCE(max(sp.ordinal), -1) + 1 INTO v_ordinal
                FROM public.speakers AS sp
                WHERE sp.transcript_id = p_transcript_id;
            ELSE
                v_ordinal := v_num + 1;
            END IF;

            INSERT INTO public.speakers (transcript_id, user_id, ordinal, diarization_index)
            VALUES (p_transcript_id, v_user_id, v_ordinal, v_num)
            RETURNING id INTO v_speaker_id;
        END IF;

        INSERT INTO tmp_speaker_mapping (speaker_num, speaker_id)
        VALUES (v_num, v_speaker_id);
    END LOOP;

    -- 3. Insert segments. speaker_num is the join key; LEFT JOIN keeps a
    --    segment with no speaker_num, unassigned.
    WITH inserted_segments AS (
        INSERT INTO public.segments (
            id,
            transcript_id,
            user_id,
            speaker_id,
            start_ms,
            end_ms,
            text,
            is_filler,
            algo_version,
            diarization_index
        )
        SELECT
            s.id,
            p_transcript_id,
            v_user_id,
            m.speaker_id,
            s.start_ms,
            s.end_ms,
            s.text,
            s.is_filler,
            s.algo_version,
            s.speaker_num
        FROM jsonb_to_recordset(COALESCE(p_payload->'segments', '[]'::jsonb))
            AS s(
                id UUID,
                speaker_num INT,
                start_ms INT,
                end_ms INT,
                text TEXT,
                is_filler BOOLEAN,
                algo_version TEXT
            )
        LEFT JOIN tmp_speaker_mapping AS m ON m.speaker_num = s.speaker_num
        RETURNING id, end_ms
    )
    SELECT COUNT(*)::INT, COALESCE(MAX(end_ms), 0)::INT
    INTO v_segment_count, v_max_end_ms
    FROM inserted_segments;

    -- 4. Insert words for all segments in a single statement. The payload's
    --    other word fields stay in the stored engine result only.
    WITH inserted_words AS (
        INSERT INTO public.words (
            segment_id,
            user_id,
            start_ms,
            end_ms,
            text,
            punctuated_text,
            order_index
        )
        SELECT
            (seg->>'id')::UUID,
            v_user_id,
            w.start_ms,
            w.end_ms,
            w.text,
            w.punctuated_text,
            w.order_index
        FROM jsonb_array_elements(COALESCE(p_payload->'segments', '[]'::jsonb)) AS seg
        CROSS JOIN LATERAL jsonb_to_recordset(COALESCE(seg->'words', '[]'::jsonb))
            AS w(
                start_ms INT,
                end_ms INT,
                text TEXT,
                punctuated_text TEXT,
                order_index INT
            )
        RETURNING 1
    )
    SELECT COUNT(*)::INT INTO v_word_count FROM inserted_words;

    RETURN jsonb_build_object(
        'segment_count', v_segment_count,
        'word_count', v_word_count,
        'duration_ms', v_max_end_ms
    );
END;
$$;

-- Writes the owner of the new segment.
CREATE OR REPLACE FUNCTION "public"."split_segment"("p_segment_id" "uuid", "p_expected_revision" integer, "p_split_word_id" "uuid", "p_first_text" "text", "p_second_text" "text", "p_new_segment_id" "uuid", "p_expected_text" "text", "p_expected_speaker_id" "uuid") RETURNS SETOF "public"."segments"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
  v_transcript_id uuid;
  v_segment public.segments;
  v_new public.segments;
  v_split_order integer;
  v_first_end integer;
  v_new_start integer;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_segment_id IS NULL OR p_expected_revision IS NULL
     OR p_split_word_id IS NULL OR p_new_segment_id IS NULL THEN
    RAISE EXCEPTION 'segment, revision, split word and new segment id are required'
      USING ERRCODE = 'SP003';
  END IF;

  SELECT sg.transcript_id INTO v_transcript_id
  FROM public.segments AS sg
  JOIN public.transcripts AS t ON t.id = sg.transcript_id
  WHERE sg.id = p_segment_id AND t.user_id = v_user;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'segment not found' USING ERRCODE = 'SP001';
  END IF;

  PERFORM public.require_completed_transcript(v_transcript_id, v_user);

  SELECT * INTO v_segment
  FROM public.segments
  WHERE id = p_segment_id AND transcript_id = v_transcript_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'segment not found' USING ERRCODE = 'SP001';
  END IF;

  -- Replay. The new id is only ever made by this call, so finding it means the
  -- split happened; it counts as this call's result only while both halves
  -- still hold what it wrote. Text and speaker edits leave revisions alone, so
  -- they are checked too. The lookup stays inside the caller's transcript.
  IF EXISTS (SELECT 1 FROM public.segments WHERE id = p_new_segment_id) THEN
    SELECT * INTO v_new
    FROM public.segments
    WHERE id = p_new_segment_id AND transcript_id = v_transcript_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'new segment id is already in use' USING ERRCODE = 'SP003';
    END IF;
    IF v_new.revision = 0
       AND v_segment.revision = p_expected_revision + 1
       AND v_segment.text IS NOT DISTINCT FROM p_first_text
       AND v_new.text IS NOT DISTINCT FROM p_second_text
       AND v_segment.speaker_id IS NOT DISTINCT FROM p_expected_speaker_id
       AND v_new.speaker_id IS NOT DISTINCT FROM p_expected_speaker_id
       AND EXISTS (
         SELECT 1 FROM public.words AS w
         WHERE w.id = p_split_word_id AND w.segment_id = p_new_segment_id
       ) THEN
      RETURN QUERY
      SELECT * FROM public.segments AS sg
      WHERE sg.id IN (p_segment_id, p_new_segment_id)
      ORDER BY sg.start_ms, sg.id;
      RETURN;
    END IF;
    RAISE EXCEPTION 'segment changed since it was split' USING ERRCODE = 'SP002';
  END IF;

  IF v_segment.revision <> p_expected_revision
     OR v_segment.text IS DISTINCT FROM p_expected_text
     OR v_segment.speaker_id IS DISTINCT FROM p_expected_speaker_id THEN
    RAISE EXCEPTION 'segment changed since it was read' USING ERRCODE = 'SP002';
  END IF;

  IF p_first_text IS NULL OR p_second_text IS NULL
     OR p_first_text !~ '\S' OR p_second_text !~ '\S' THEN
    RAISE EXCEPTION 'both halves need text' USING ERRCODE = 'SP003';
  END IF;

  SELECT w.order_index INTO v_split_order
  FROM public.words AS w
  WHERE w.id = p_split_word_id AND w.segment_id = p_segment_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'split word is not in this segment' USING ERRCODE = 'SP003';
  END IF;

  -- Words are in (order_index, id) order, as the editor reads them.
  SELECT max(w.end_ms) INTO v_first_end
  FROM public.words AS w
  WHERE w.segment_id = p_segment_id
    AND (w.order_index, w.id) < (v_split_order, p_split_word_id);
  IF v_first_end IS NULL THEN
    RAISE EXCEPTION 'the first half needs a spoken word' USING ERRCODE = 'SP003';
  END IF;

  SELECT min(w.start_ms) INTO v_new_start
  FROM public.words AS w
  WHERE w.segment_id = p_segment_id
    AND (w.order_index, w.id) >= (v_split_order, p_split_word_id);

  -- The halves must stay side by side in display order, (start_ms, id). With
  -- equal start times the random new id would otherwise decide which comes
  -- first, and a segment starting between them would end up in the middle.
  IF (v_new_start, p_new_segment_id) <= (v_segment.start_ms, v_segment.id)
     OR EXISTS (
       SELECT 1 FROM public.segments AS sg
       WHERE sg.transcript_id = v_transcript_id
         AND sg.id <> p_segment_id
         AND (sg.start_ms, sg.id) > (v_segment.start_ms, v_segment.id)
         AND (sg.start_ms, sg.id) < (v_new_start, p_new_segment_id)
     ) THEN
    RAISE EXCEPTION 'the halves would not stay in order' USING ERRCODE = 'SP003';
  END IF;

  INSERT INTO public.segments (
    id, transcript_id, user_id, speaker_id, diarization_index, start_ms, end_ms,
    text, is_edited, is_filler, algo_version, revision
  )
  VALUES (
    p_new_segment_id, v_transcript_id, v_user, v_segment.speaker_id, v_segment.diarization_index,
    v_new_start, v_segment.end_ms, p_second_text, true, v_segment.is_filler,
    v_segment.algo_version, 0
  );

  UPDATE public.words AS w
  SET segment_id = p_new_segment_id
  WHERE w.segment_id = p_segment_id
    AND (w.order_index, w.id) >= (v_split_order, p_split_word_id);

  UPDATE public.segments
  SET text = p_first_text, is_edited = true, revision = revision + 1, end_ms = v_first_end
  WHERE id = p_segment_id;

  RETURN QUERY
  SELECT * FROM public.segments AS sg
  WHERE sg.id IN (p_segment_id, p_new_segment_id)
  ORDER BY sg.start_ms, sg.id;
END;
$$;
