-- People writes that recognise their own earlier success, so one sent again
-- after a lost answer neither adds a second person nor reports a conflict.

DROP FUNCTION public.create_person(text);

-- The id stands for one intent to create, so a repeat is recognised while the
-- person exists, and answers with them as they are now, renamed or not.
CREATE FUNCTION public.create_person(p_name text, p_person_id uuid) RETURNS public.people
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
  v_person public.people;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;
  IF p_person_id IS NULL THEN RAISE EXCEPTION 'choose a person id' USING ERRCODE = 'SP003'; END IF;
  BEGIN
    PERFORM public.editor_create_person(v_user, p_name, p_person_id);
  EXCEPTION WHEN unique_violation THEN NULL;  -- only the id can collide
  END;
  SELECT * INTO v_person FROM public.people WHERE id = p_person_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'people changed while this one was created' USING ERRCODE = 'SP002';
  END IF;
  IF v_person.user_id <> v_user THEN RAISE EXCEPTION 'person id in use' USING ERRCODE = 'SP003'; END IF;
  RETURN v_person;
END;
$$;
REVOKE ALL ON FUNCTION public.create_person(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_person(text, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION "public"."set_person_color"("p_person_id" "uuid", "p_expected_color" "text", "p_color" "text") RETURNS "public"."people"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
  v_person public.people;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;
  IF p_color IS NULL OR NOT (p_color = ANY (public.speaker_palette())) THEN
    RAISE EXCEPTION 'choose a palette colour' USING ERRCODE = 'SP003';
  END IF;
  SELECT * INTO v_person FROM public.people
  WHERE id = p_person_id AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'person not found' USING ERRCODE = 'SP001'; END IF;
  IF v_person.preferred_color = p_color THEN RETURN v_person; END IF;
  IF v_person.preferred_color IS DISTINCT FROM p_expected_color THEN
    RAISE EXCEPTION 'colour changed since it was read' USING ERRCODE = 'SP002';
  END IF;
  UPDATE public.people SET preferred_color = p_color
  WHERE id = p_person_id RETURNING * INTO v_person;
  RETURN v_person;
END;
$$;

CREATE OR REPLACE FUNCTION "public"."set_person_organisation"("p_person_id" "uuid", "p_expected_organisation_id" "uuid", "p_organisation_id" "uuid" DEFAULT NULL::"uuid", "p_new_organisation_name" "text" DEFAULT NULL::"text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $_$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
  v_name text := regexp_replace(p_new_organisation_name, '^\s+|\s+$', '', 'g');
  v_person public.people;
  v_organisation public.organisations;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;
  IF p_organisation_id IS NOT NULL AND p_new_organisation_name IS NOT NULL THEN
    RAISE EXCEPTION 'choose an existing or a new organisation, not both' USING ERRCODE = 'SP003';
  END IF;
  -- Mirrors TEXT_LIMITS.organisationName in frontend/contracts/limits.ts.
  IF p_new_organisation_name IS NOT NULL AND char_length(v_name) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'organisation names must be 1 to 50 characters' USING ERRCODE = 'SP003';
  END IF;

  SELECT * INTO v_person FROM public.people
  WHERE id = p_person_id AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'person not found' USING ERRCODE = 'SP001'; END IF;

  -- Read without a lock: deleting an organisation locks it, then its people.
  -- One that is gone is a change since it was read; SP001 here means the
  -- person is gone.
  IF p_organisation_id IS NOT NULL THEN
    SELECT * INTO v_organisation FROM public.organisations
    WHERE id = p_organisation_id AND user_id = v_user;
    IF NOT FOUND THEN RAISE EXCEPTION 'organisation not found' USING ERRCODE = 'SP002'; END IF;
  ELSIF v_name IS NOT NULL THEN
    SELECT * INTO v_organisation FROM public.organisations
    WHERE user_id = v_user AND lower(name) = lower(v_name);
  END IF;

  -- Already as asked: a repeat after a lost answer. A new name that matches no
  -- organisation is never one, though both sides are then null.
  IF v_person.organisation_id IS DISTINCT FROM v_organisation.id
    OR (v_name IS NOT NULL AND v_organisation.id IS NULL)
  THEN
    IF v_person.organisation_id IS DISTINCT FROM p_expected_organisation_id THEN
      RAISE EXCEPTION 'organisation changed since it was read' USING ERRCODE = 'SP002';
    END IF;
    IF v_name IS NOT NULL AND v_organisation.id IS NULL THEN
      INSERT INTO public.organisations (user_id, name) VALUES (v_user, v_name) ON CONFLICT DO NOTHING;
      SELECT * INTO v_organisation FROM public.organisations
      WHERE user_id = v_user AND lower(name) = lower(v_name);
      IF NOT FOUND THEN
        RAISE EXCEPTION 'organisations changed while this one was added' USING ERRCODE = 'SP002';
      END IF;
    END IF;
    BEGIN
      UPDATE public.people SET organisation_id = v_organisation.id
      WHERE id = p_person_id RETURNING * INTO v_person;
    EXCEPTION WHEN foreign_key_violation THEN
      RAISE EXCEPTION 'organisation deleted meanwhile' USING ERRCODE = 'SP002';
    END;
  END IF;

  RETURN jsonb_build_object(
    'person', to_jsonb(v_person),
    'organisation', CASE WHEN v_organisation.id IS NULL THEN NULL ELSE to_jsonb(v_organisation) END
  );
END;
$_$;

CREATE OR REPLACE FUNCTION "public"."rename_organisation"("p_organisation_id" "uuid", "p_expected_name" "text", "p_name" "text") RETURNS "public"."organisations"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $_$
DECLARE
  v_user uuid := (SELECT public.current_user_id());
  v_name text := regexp_replace(p_name, '^\s+|\s+$', '', 'g');
  v_organisation public.organisations;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;
  -- Mirrors TEXT_LIMITS.organisationName in frontend/contracts/limits.ts.
  IF v_name IS NULL OR char_length(v_name) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'organisation names must be 1 to 50 characters' USING ERRCODE = 'SP003';
  END IF;
  SELECT * INTO v_organisation FROM public.organisations
  WHERE id = p_organisation_id AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'organisation not found' USING ERRCODE = 'SP001'; END IF;
  IF v_organisation.name = v_name THEN RETURN v_organisation; END IF;
  IF v_organisation.name IS DISTINCT FROM p_expected_name THEN
    RAISE EXCEPTION 'organisation name changed since it was read' USING ERRCODE = 'SP002';
  END IF;
  UPDATE public.organisations SET name = v_name
  WHERE id = p_organisation_id RETURNING * INTO v_organisation;
  RETURN v_organisation;
END;
$_$;
