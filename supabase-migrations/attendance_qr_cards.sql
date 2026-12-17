-- ============================================================================
-- Migration: QR attendance cards and the scanner behind the camera buttons
--
-- Ported from EdZee db/migrations/0031_attendance_qr_and_devices.sql (QR part),
-- 0088_attendance_scan_power.sql (who may scan and print) and
-- 0093_attendance_qr_in_the_registers.sql (the camera buttons, the school
-- switch, identify-before-marking). Adapted to EduBerry:
--   - the signing key and the internal helpers live in a private schema,
--     attendance_private, that no client role can use (EdZee's `edzee`);
--   - who may scan is a role check (no powers table): admins, principals,
--     coordinators and teachers, not banned; smart boards and students never;
--   - a scan is recorded online, at the server's time (EduBerry has no offline
--     outbox): a staff check-in is the staff member's own punch,
--     staff_attendance_punch, made now, with the fence waived ('exempt');
--   - face and fingerprint devices (ZKTeco/eSSL, the router), the device
--     consent of 0034, bus QR and the notification catalogue are not ported.
--
-- Run once, as the table owner, in one transaction. Safe to run again.
--
-- 1. Every mark says how it was taken: attendance_records,
--    staff_attendance_records and support_staff_attendance get a `method`
--    ('manual', 'gps' or 'qr'), stamped by a trigger, never by the client.
--    Rows already there read 'manual' (unknown); new phone punches are 'gps'.
--    support_staff_attendance gets check_in_time and check_out_time for QR.
-- 2. QR cards: `EZ1.<card id>.<signature>`, the card id random (not the
--    person's id), the signature an HMAC-SHA-256 under a key that never leaves
--    this database. One live card per person; a reissued card refuses the old
--    one; someone who leaves (banned, support staff made inactive) has theirs
--    withdrawn.
-- 3. A scan is a row inserted into attendance_scans. A trigger checks the
--    school's QR switch, the scanner, the card, and marks what the scanner
--    picked (requested) or, with nothing picked, the usual thing: staff and
--    support staff check in, then out; a student is present in the class
--    register the scan came from. The same person within a minute counts once.
-- 4. The school's switch: site_settings 'attendance_qr' {"enabled": false}
--    hides every camera button and refuses every scan. On by default, as in
--    EdZee.
--
-- The app code that calls these (src/lib/attendanceQr.ts) degrades quietly
-- without them (no camera buttons, no card on the profile), but apply this
-- before deploying it.
-- ============================================================================

BEGIN;

-- ── The private schema and the signing key ──────────────────────────────────

CREATE SCHEMA IF NOT EXISTS attendance_private;
REVOKE ALL ON SCHEMA attendance_private FROM public, anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS attendance_private.qr_key (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  key bytea NOT NULL DEFAULT extensions.gen_random_bytes(32),
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO attendance_private.qr_key DEFAULT VALUES ON CONFLICT (id) DO NOTHING;
REVOKE ALL ON attendance_private.qr_key FROM public, anon, authenticated, service_role;

-- The card's signature: the first 12 bytes of HMAC-SHA-256, base64url.
CREATE OR REPLACE FUNCTION attendance_private.qr_sign(p_card text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT translate(rtrim(encode(substring(extensions.hmac(convert_to(p_card, 'UTF8'), k.key, 'sha256') FROM 1 FOR 12), 'base64'), '='), '+/', '-_')
    FROM attendance_private.qr_key k;
$$;

-- The person's name if they are still at the school, else null.
CREATE OR REPLACE FUNCTION attendance_private.person_name(p_kind text, p_person uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE p_kind
    WHEN 'support' THEN (SELECT s.full_name FROM public.support_staff s WHERE s.id = p_person AND s.is_active)
    WHEN 'student' THEN (SELECT p.full_name FROM public.profiles p WHERE p.id = p_person AND p.role = 'student' AND NOT coalesce(p.is_banned, false))
    WHEN 'staff'   THEN (SELECT p.full_name FROM public.profiles p WHERE p.id = p_person
                           AND p.role NOT IN ('student', 'smartboard') AND NOT coalesce(p.is_banned, false))
  END;
$$;

-- ── How each mark was taken ─────────────────────────────────────────────────

ALTER TABLE public.attendance_records ADD COLUMN IF NOT EXISTS method text NOT NULL DEFAULT 'manual';
ALTER TABLE public.staff_attendance_records ADD COLUMN IF NOT EXISTS method text NOT NULL DEFAULT 'manual';
ALTER TABLE public.support_staff_attendance
  ADD COLUMN IF NOT EXISTS method text NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS check_in_time timestamptz,
  ADD COLUMN IF NOT EXISTS check_out_time timestamptz;
ALTER TABLE public.attendance_location_attempts ADD COLUMN IF NOT EXISTS method text NOT NULL DEFAULT 'gps';

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['attendance_records', 'staff_attendance_records', 'support_staff_attendance', 'attendance_location_attempts'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = t || '_method_check' AND conrelid = ('public.' || t)::regclass) THEN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (method IN (''manual'', ''gps'', ''qr''))', t, t || '_method_check');
    END IF;
  END LOOP;
END $$;
COMMENT ON COLUMN public.attendance_records.method IS 'How the mark was taken: manual or qr (attendance_qr_cards.sql); rows before it read manual';
COMMENT ON COLUMN public.staff_attendance_records.method IS 'How the day was first recorded (its check-in, or an admin''s mark): manual, gps or qr; rows before attendance_qr_cards.sql read manual';
COMMENT ON COLUMN public.support_staff_attendance.check_in_time IS 'From a QR scan (attendance_qr_cards.sql); hand marks have none';

-- The method a write carries: a scan sets it for its own transaction; else a
-- staff punch (its session flag) is gps and anything else manual. A client
-- can't set it. Only a new mark changes it: a punch's check-out keeps the
-- check-in's method, and the recompute re-scoring a punch (status changed,
-- no marked_by, no flag) keeps it too.
CREATE OR REPLACE FUNCTION public.attendance_stamp_method() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v text := nullif(current_setting('app.attendance_method', true), '');
  v_punch boolean := tg_table_name = 'staff_attendance_records'
                     AND coalesce(current_setting('app.attendance_write', true), '') = 'on';
BEGIN
  IF tg_op = 'INSERT' THEN
    new.method := coalesce(v, CASE WHEN v_punch THEN 'gps' ELSE 'manual' END);
  ELSIF new.status IS NOT DISTINCT FROM old.status THEN
    new.method := old.method;
  ELSIF v IS NOT NULL THEN
    new.method := v;
  ELSIF v_punch OR (tg_table_name = 'staff_attendance_records' AND new.marked_by IS NULL) THEN
    new.method := old.method;
  ELSE
    new.method := 'manual';
  END IF;
  RETURN new;
END $$;
REVOKE ALL ON FUNCTION public.attendance_stamp_method() FROM public, anon, authenticated;
DROP TRIGGER IF EXISTS stamp_method ON public.attendance_records;
CREATE TRIGGER stamp_method BEFORE INSERT OR UPDATE ON public.attendance_records
  FOR EACH ROW EXECUTE FUNCTION public.attendance_stamp_method();
DROP TRIGGER IF EXISTS stamp_method ON public.staff_attendance_records;
CREATE TRIGGER stamp_method BEFORE INSERT OR UPDATE ON public.staff_attendance_records
  FOR EACH ROW EXECUTE FUNCTION public.attendance_stamp_method();
DROP TRIGGER IF EXISTS stamp_method ON public.support_staff_attendance;
CREATE TRIGGER stamp_method BEFORE INSERT OR UPDATE ON public.support_staff_attendance
  FOR EACH ROW EXECUTE FUNCTION public.attendance_stamp_method();

CREATE OR REPLACE FUNCTION public.attendance_stamp_attempt_method() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  new.method := coalesce(nullif(current_setting('app.attendance_method', true), ''), 'gps');
  RETURN new;
END $$;
REVOKE ALL ON FUNCTION public.attendance_stamp_attempt_method() FROM public, anon, authenticated;
DROP TRIGGER IF EXISTS stamp_method ON public.attendance_location_attempts;
CREATE TRIGGER stamp_method BEFORE INSERT ON public.attendance_location_attempts
  FOR EACH ROW EXECUTE FUNCTION public.attendance_stamp_attempt_method();

-- ── The school's switch, and who may scan or print ──────────────────────────

CREATE OR REPLACE FUNCTION public.attendance_qr_enabled() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT (s.value ->> 'enabled')::boolean FROM public.site_settings s WHERE s.key = 'attendance_qr'), true);
$$;
REVOKE ALL ON FUNCTION public.attendance_qr_enabled() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.attendance_qr_enabled() TO authenticated, service_role;

-- Whether the signed-in person may scan attendance QR cards: the switch on,
-- and an admin, principal, coordinator or teacher who is not banned.
CREATE OR REPLACE FUNCTION public.can_scan_attendance() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() IS NOT NULL
     AND public.attendance_qr_enabled()
     AND EXISTS (SELECT 1 FROM public.profiles p
                  WHERE p.id = auth.uid() AND NOT coalesce(p.is_banned, false)
                    AND p.role IN ('admin', 'principal', 'coordinator', 'teacher'));
$$;
REVOKE ALL ON FUNCTION public.can_scan_attendance() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.can_scan_attendance() TO authenticated, service_role;

-- A staff or support staff card checks its holder in and out, so printing
-- someone else's is for an admin or the principal (EdZee 0088).
CREATE OR REPLACE FUNCTION public.can_print_staff_cards() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles p
                  WHERE p.id = auth.uid() AND NOT coalesce(p.is_banned, false) AND p.role IN ('admin', 'principal'));
$$;
REVOKE ALL ON FUNCTION public.can_print_staff_cards() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.can_print_staff_cards() TO authenticated, service_role;

-- ── QR cards ────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.attendance_qr_cards (
  id text PRIMARY KEY,
  person_kind text NOT NULL CHECK (person_kind IN ('student', 'staff', 'support')),
  person_id uuid NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT now(),
  issued_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  replaced_at timestamptz,
  revoked_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS attendance_qr_cards_live ON public.attendance_qr_cards (person_kind, person_id)
  WHERE replaced_at IS NULL AND revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS attendance_qr_cards_issued_by_idx ON public.attendance_qr_cards (issued_by);
COMMENT ON TABLE public.attendance_qr_cards IS
  'One live QR card per person; the QR holds the card id, never the person''s id (attendance_qr_cards.sql)';
ALTER TABLE public.attendance_qr_cards ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS attendance_qr_cards_read ON public.attendance_qr_cards;
CREATE POLICY attendance_qr_cards_read ON public.attendance_qr_cards FOR SELECT TO authenticated
  USING (person_id = (SELECT auth.uid()) OR (SELECT public.get_user_role()) IN ('admin', 'principal', 'coordinator', 'teacher'));
REVOKE ALL ON public.attendance_qr_cards FROM anon, authenticated;
GRANT SELECT ON public.attendance_qr_cards TO authenticated;
GRANT ALL ON public.attendance_qr_cards TO service_role;

-- The caller's own card, or someone else's for staff who mark attendance
-- (students' cards: admins, principals, coordinators, teachers; staff and
-- support staff cards: admins and principals). Made on first ask.
CREATE OR REPLACE FUNCTION public.attendance_qr_token(p_kind text, p_person uuid)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_card text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in first' USING errcode = '42501'; END IF;
  IF p_person IS DISTINCT FROM auth.uid() THEN
    IF coalesce(public.get_user_role(), '') NOT IN ('admin', 'principal', 'coordinator', 'teacher') THEN
      RAISE EXCEPTION 'Only staff who mark attendance can print other people''s QR cards' USING errcode = '42501';
    END IF;
    IF p_kind IN ('staff', 'support') AND NOT public.can_print_staff_cards() THEN
      RAISE EXCEPTION 'Only an admin or the principal prints staff QR cards.' USING errcode = '42501';
    END IF;
  END IF;
  IF attendance_private.person_name(p_kind, p_person) IS NULL THEN
    RAISE EXCEPTION 'There is no such person, or they have left' USING errcode = '22023';
  END IF;
  SELECT c.id INTO v_card FROM public.attendance_qr_cards c
   WHERE c.person_kind = p_kind AND c.person_id = p_person AND c.replaced_at IS NULL AND c.revoked_at IS NULL;
  IF v_card IS NULL THEN
    v_card := translate(rtrim(encode(extensions.gen_random_bytes(12), 'base64'), '='), '+/', '-_');
    INSERT INTO public.attendance_qr_cards (id, person_kind, person_id, issued_by) VALUES (v_card, p_kind, p_person, auth.uid());
  END IF;
  RETURN 'EZ1.' || v_card || '.' || attendance_private.qr_sign(v_card);
END $$;
REVOKE ALL ON FUNCTION public.attendance_qr_token(text, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.attendance_qr_token(text, uuid) TO authenticated;

-- A lost card: a new one, and the old one is refused from now on.
CREATE OR REPLACE FUNCTION public.attendance_qr_reissue(p_kind text, p_person uuid)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF coalesce(public.get_user_role(), '') NOT IN ('admin', 'principal') THEN
    RAISE EXCEPTION 'Only an admin or the principal can replace a QR card' USING errcode = '42501';
  END IF;
  UPDATE public.attendance_qr_cards SET replaced_at = now()
   WHERE person_kind = p_kind AND person_id = p_person AND replaced_at IS NULL AND revoked_at IS NULL;
  RETURN public.attendance_qr_token(p_kind, p_person);
END $$;
REVOKE ALL ON FUNCTION public.attendance_qr_reissue(text, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.attendance_qr_reissue(text, uuid) TO authenticated;

-- The live card a token names, or an error a scanner can show.
CREATE OR REPLACE FUNCTION attendance_private.card_for(p_token text) RETURNS public.attendance_qr_cards
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  parts text[] := string_to_array(trim(coalesce(p_token, '')), '.');
  card public.attendance_qr_cards%ROWTYPE;
BEGIN
  IF array_length(parts, 1) IS DISTINCT FROM 3 OR parts[1] <> 'EZ1'
     OR parts[3] IS DISTINCT FROM attendance_private.qr_sign(parts[2]) THEN
    RAISE EXCEPTION 'Not an attendance QR from this school' USING errcode = 'P0001';
  END IF;
  SELECT * INTO card FROM public.attendance_qr_cards WHERE id = parts[2];
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Not an attendance QR from this school' USING errcode = 'P0001';
  END IF;
  IF card.replaced_at IS NOT NULL THEN
    RAISE EXCEPTION 'This card was replaced on %. Use the new card.',
      to_char(card.replaced_at AT TIME ZONE public.attendance_timezone(), 'FMDD Mon YYYY') USING errcode = 'P0001';
  END IF;
  IF card.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'This card was withdrawn on %.',
      to_char(card.revoked_at AT TIME ZONE public.attendance_timezone(), 'FMDD Mon YYYY') USING errcode = 'P0001';
  END IF;
  RETURN card;
END $$;

-- Someone who leaves has their card withdrawn the same day.
CREATE OR REPLACE FUNCTION public.attendance_qr_withdraw_leaver() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_left boolean;
BEGIN
  IF tg_table_name = 'support_staff' THEN
    v_left := new.is_active IS false AND old.is_active IS DISTINCT FROM false;
  ELSE
    v_left := coalesce(new.is_banned, false) AND NOT coalesce(old.is_banned, false);
  END IF;
  IF v_left THEN
    UPDATE public.attendance_qr_cards SET revoked_at = now()
     WHERE person_id = new.id AND replaced_at IS NULL AND revoked_at IS NULL;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.attendance_qr_withdraw_leaver() FROM public, anon, authenticated;
DROP TRIGGER IF EXISTS attendance_qr_withdraw_leaver ON public.support_staff;
CREATE TRIGGER attendance_qr_withdraw_leaver AFTER UPDATE OF is_active ON public.support_staff
  FOR EACH ROW EXECUTE FUNCTION public.attendance_qr_withdraw_leaver();
DROP TRIGGER IF EXISTS attendance_qr_withdraw_leaver ON public.profiles;
CREATE TRIGGER attendance_qr_withdraw_leaver AFTER UPDATE OF is_banned ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.attendance_qr_withdraw_leaver();

-- ── Who a card belongs to, before anything is marked ────────────────────────

CREATE OR REPLACE FUNCTION public.attendance_qr_identify(p_token text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  card public.attendance_qr_cards%ROWTYPE;
  v_today date := (now() AT TIME ZONE public.attendance_timezone())::date;
  v_name text;
  v_out jsonb;
BEGIN
  IF NOT public.attendance_qr_enabled() THEN
    RAISE EXCEPTION 'QR attendance is off for this school. An admin turns it on in Attendance rules and reports.' USING errcode = '42501';
  END IF;
  IF NOT public.can_scan_attendance() THEN
    RAISE EXCEPTION 'Only admins, principals, coordinators and teachers scan attendance QR cards.' USING errcode = '42501';
  END IF;
  card := attendance_private.card_for(p_token);
  v_name := attendance_private.person_name(card.person_kind, card.person_id);
  IF v_name IS NULL THEN
    RAISE EXCEPTION 'This person has left the school' USING errcode = 'P0001';
  END IF;

  v_out := jsonb_build_object('kind', card.person_kind, 'id', card.person_id, 'name', v_name, 'date', v_today,
    -- An admin or the principal may also set a staff member's day by hand.
    'can_mark_staff', coalesce(public.get_user_role(), '') IN ('admin', 'principal'));

  IF card.person_kind = 'student' THEN
    -- This year's classes (last year's stay as history after promotion).
    RETURN v_out || jsonb_build_object(
      'avatar_url', (SELECT p.avatar_url FROM public.profiles p WHERE p.id = card.person_id),
      'homerooms', coalesce((
        SELECT jsonb_agg(jsonb_build_object('id', h.id, 'name', h.name, 'status', a.status,
                                            'on_leave', a.leave_application_id IS NOT NULL) ORDER BY h.name)
          FROM public.homeroom_members m
          JOIN public.homerooms h ON h.id = m.homeroom_id
          LEFT JOIN public.academic_years y ON y.id = h.academic_year_id
          LEFT JOIN public.attendance_records a ON a.homeroom_id = h.id AND a.student_id = m.student_id AND a.date = v_today
         WHERE m.student_id = card.person_id
           AND (h.academic_year_id IS NULL OR y.is_active
                OR NOT EXISTS (SELECT 1 FROM public.homeroom_members m2
                                 JOIN public.homerooms h2 ON h2.id = m2.homeroom_id
                                 LEFT JOIN public.academic_years y2 ON y2.id = h2.academic_year_id
                                WHERE m2.student_id = card.person_id AND (h2.academic_year_id IS NULL OR y2.is_active)))),
        '[]'::jsonb));
  ELSIF card.person_kind = 'staff' THEN
    RETURN v_out || (
      SELECT jsonb_build_object('avatar_url', p.avatar_url,
               'detail', coalesce(nullif(trim(p.display_role), ''), initcap(p.role)),
               'today', (SELECT jsonb_build_object('status', r.status, 'check_in', r.check_in_time, 'check_out', r.check_out_time,
                                                   'check_in_2', r.check_in_time_2, 'check_out_2', r.check_out_time_2)
                           FROM public.staff_attendance_records r WHERE r.staff_id = p.id AND r.date = v_today))
        FROM public.profiles p WHERE p.id = card.person_id);
  ELSE
    RETURN v_out || (
      SELECT jsonb_build_object('avatar_url', NULL,
               'detail', coalesce(nullif(trim(s.designation), ''), 'Support staff'),
               'today', (SELECT jsonb_build_object('status', a.status, 'check_in', a.check_in_time, 'check_out', a.check_out_time)
                           FROM public.support_staff_attendance a WHERE a.support_staff_id = s.id AND a.date = v_today))
        FROM public.support_staff s WHERE s.id = card.person_id);
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.attendance_qr_identify(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.attendance_qr_identify(text) TO authenticated;

-- ── Scans ───────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.attendance_scans (
  client_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token text,
  scanned_at timestamptz NOT NULL DEFAULT now(),
  received_at timestamptz NOT NULL DEFAULT now(),
  place text,
  method text NOT NULL DEFAULT 'qr' CHECK (method IN ('qr')),
  scanned_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  card_id text,
  person_kind text,
  person_id uuid,
  person_name text,
  requested text CHECK (requested IN ('present', 'absent', 'late', 'half_day', 'check_in', 'check_out')),
  homeroom_id uuid REFERENCES public.homerooms(id) ON DELETE SET NULL,
  result text NOT NULL DEFAULT 'marked' CHECK (result IN ('marked', 'duplicate')),
  action text,
  status text,
  message text
);
CREATE INDEX IF NOT EXISTS attendance_scans_person_time ON public.attendance_scans (person_kind, person_id, scanned_at);
CREATE INDEX IF NOT EXISTS attendance_scans_scanned_by_idx ON public.attendance_scans (scanned_by);
CREATE INDEX IF NOT EXISTS attendance_scans_homeroom_idx ON public.attendance_scans (homeroom_id);
COMMENT ON TABLE public.attendance_scans IS
  'Every QR scan and what it did; inserting one is the scan (attendance_qr_cards.sql)';
COMMENT ON COLUMN public.attendance_scans.requested IS 'What the scanner picked after seeing who it was; null does the usual thing';
COMMENT ON COLUMN public.attendance_scans.homeroom_id IS 'The class register the scan was made from: a student is marked in that class only';
ALTER TABLE public.attendance_scans ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS attendance_scans_insert ON public.attendance_scans;
CREATE POLICY attendance_scans_insert ON public.attendance_scans FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.can_scan_attendance()));
DROP POLICY IF EXISTS attendance_scans_read ON public.attendance_scans;
CREATE POLICY attendance_scans_read ON public.attendance_scans FOR SELECT TO authenticated
  USING (scanned_by = (SELECT auth.uid()) OR person_id = (SELECT auth.uid()) OR (SELECT public.get_user_role()) IN ('admin', 'principal'));
REVOKE ALL ON public.attendance_scans FROM anon, authenticated;
GRANT SELECT ON public.attendance_scans TO authenticated;
GRANT INSERT (client_id, token, place, requested, homeroom_id) ON public.attendance_scans TO authenticated;
GRANT ALL ON public.attendance_scans TO service_role;

-- A staff member checked in or out by their card: their own punch, now, with
-- every rule of a punch (slots, the five-minute gap, cutoffs), and the fence
-- waived ('exempt') since a person at the scanner saw them.
CREATE OR REPLACE FUNCTION attendance_private.staff_punch(p_person uuid, p_action text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_date date := (now() AT TIME ZONE public.attendance_timezone())::date;
  v_old_sub text := current_setting('request.jwt.claim.sub', true);
  v_old_claims text := current_setting('request.jwt.claims', true);
  p record;
BEGIN
  PERFORM set_config('app.attendance_method', 'qr', true);
  PERFORM set_config('request.jwt.claim.sub', p_person::text, true);
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', p_person, 'role', 'authenticated')::text, true);
  SELECT * INTO p FROM public.staff_attendance_punch(p_action, p_failure => 'qr', p_user_agent => 'QR scan');
  PERFORM set_config('request.jwt.claim.sub', coalesce(v_old_sub, ''), true);
  PERFORM set_config('request.jwt.claims', coalesce(v_old_claims, ''), true);

  IF NOT p.success THEN
    PERFORM set_config('app.attendance_method', '', true);
    IF p.error_code = 'too_soon' THEN
      RETURN jsonb_build_object('action', 'duplicate', 'message', 'Already recorded a moment ago');
    ELSIF p.error_code = 'already_checked_in' THEN
      RETURN jsonb_build_object('action', 'duplicate', 'message', 'Already checked in today');
    ELSIF p.error_code = 'already_checked_out' THEN
      RETURN jsonb_build_object('action', 'duplicate', 'message', 'Already checked out today');
    END IF;
    RAISE EXCEPTION '%', CASE p.error_code
      WHEN 'already_complete' THEN 'Already checked in and out twice today'
      WHEN 'not_checked_in' THEN 'Not checked in today'
      ELSE 'Could not record this punch (' || coalesce(p.error_code, 'unknown') || ')' END
      USING errcode = 'P0001';
  END IF;

  -- The punch left app.attendance_write on, which the location columns need.
  UPDATE public.staff_attendance_records SET
    check_in_verdict    = CASE WHEN p.punch_slot = 'in'   THEN 'exempt' ELSE check_in_verdict END,
    check_out_verdict   = CASE WHEN p.punch_slot = 'out'  THEN 'exempt' ELSE check_out_verdict END,
    check_in_verdict_2  = CASE WHEN p.punch_slot = 'in2'  THEN 'exempt' ELSE check_in_verdict_2 END,
    check_out_verdict_2 = CASE WHEN p.punch_slot = 'out2' THEN 'exempt' ELSE check_out_verdict_2 END
   WHERE staff_id = p_person AND date = v_date;
  UPDATE public.attendance_location_attempts SET verdict = 'exempt' WHERE id = p.attempt_id;
  PERFORM set_config('app.attendance_write', 'off', true);
  PERFORM set_config('app.attendance_method', '', true);
  RETURN jsonb_build_object('action', CASE WHEN p_action = 'checkin' THEN 'check_in' ELSE 'check_out' END, 'status', p.status);
END $$;

-- A support staff member checked in or out by their card, scored with the
-- school-wide and everyone's cutoffs (support staff are in no team).
CREATE OR REPLACE FUNCTION attendance_private.support_punch(p_person uuid, p_action text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_tz text := public.attendance_timezone();
  v_at timestamptz := now();
  v_date date := (now() AT TIME ZONE v_tz)::date;
  v_local time := (now() AT TIME ZONE v_tz)::time;
  v_status text;
  rec record;
  c record;
BEGIN
  SELECT * INTO rec FROM public.support_staff_attendance WHERE support_staff_id = p_person AND date = v_date;
  IF p_action IS NULL THEN
    p_action := CASE WHEN rec.check_in_time IS NULL THEN 'checkin' ELSE 'checkout' END;
  END IF;
  IF rec.check_in_time IS NOT NULL AND v_at < coalesce(rec.check_out_time, rec.check_in_time) + interval '5 minutes' THEN
    RETURN jsonb_build_object('action', 'duplicate', 'message', 'Already recorded a moment ago');
  END IF;
  SELECT * INTO c FROM public.attendance_effective_cutoffs(p_person, v_date);
  PERFORM set_config('app.attendance_method', 'qr', true);

  IF p_action = 'checkin' THEN
    IF rec.check_in_time IS NOT NULL THEN
      PERFORM set_config('app.attendance_method', '', true);
      RETURN jsonb_build_object('action', 'duplicate', 'message', 'Already checked in today');
    END IF;
    v_status := CASE
      WHEN public.attendance_day_off_kind(p_person, v_date) IS NOT NULL THEN 'present'
      WHEN c.late_cutoff IS NOT NULL AND public.attendance_minute_of_day(v_local) > public.attendance_minute_of_day(c.late_cutoff) THEN 'late'
      ELSE 'present' END;
    INSERT INTO public.support_staff_attendance (support_staff_id, date, status, check_in_time, marked_by)
    VALUES (p_person, v_date, v_status, v_at, auth.uid())
    ON CONFLICT (support_staff_id, date) DO UPDATE SET check_in_time = excluded.check_in_time,
      -- A hand mark already made (on leave, absent) gives way to the person arriving.
      status = CASE WHEN support_staff_attendance.status IN ('absent', 'on_leave') THEN excluded.status ELSE support_staff_attendance.status END
    RETURNING status INTO v_status;
    PERFORM set_config('app.attendance_method', '', true);
    RETURN jsonb_build_object('action', 'check_in', 'status', v_status);
  END IF;

  IF rec.check_in_time IS NULL THEN
    PERFORM set_config('app.attendance_method', '', true);
    RAISE EXCEPTION 'Not checked in today' USING errcode = 'P0001';
  END IF;
  IF rec.check_out_time IS NOT NULL THEN
    PERFORM set_config('app.attendance_method', '', true);
    RETURN jsonb_build_object('action', 'duplicate', 'message', 'Already checked out today');
  END IF;
  v_status := CASE
    WHEN public.attendance_day_off_kind(p_person, v_date) IS NULL AND c.checkout_cutoff IS NOT NULL
     AND public.attendance_minute_of_day(v_local) < public.attendance_minute_of_day(c.checkout_cutoff) THEN 'half_day'
    ELSE rec.status END;
  UPDATE public.support_staff_attendance SET check_out_time = v_at, status = v_status
   WHERE support_staff_id = p_person AND date = v_date;
  PERFORM set_config('app.attendance_method', '', true);
  RETURN jsonb_build_object('action', 'check_out', 'status', v_status);
END $$;

-- What a scan marks: the scanner's pick (requested), or with none the usual
-- thing (staff in then out, a student present in the register's class).
CREATE OR REPLACE FUNCTION attendance_private.scan_mark(
  p_kind text, p_person uuid, p_requested text, p_homeroom uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_date date := (now() AT TIME ZONE public.attendance_timezone())::date;
  v_status text := coalesce(p_requested, 'present');
  rec record;
  n integer;
BEGIN
  IF p_kind = 'student' THEN
    IF p_homeroom IS NULL THEN
      RAISE EXCEPTION 'Students are marked from their class register' USING errcode = 'P0001';
    END IF;
    IF v_status NOT IN ('present', 'absent', 'late', 'half_day') THEN
      RAISE EXCEPTION 'A student is marked present, absent, late or half day' USING errcode = 'P0001';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.homeroom_members m WHERE m.homeroom_id = p_homeroom AND m.student_id = p_person) THEN
      RAISE EXCEPTION 'Not in this class' USING errcode = 'P0001';
    END IF;
    PERFORM set_config('app.attendance_method', 'qr', true);
    -- Like the register's own save, a choice replaces the day's mark (an
    -- approved leave stays linked).
    INSERT INTO public.attendance_records (homeroom_id, student_id, date, status, marked_by)
    VALUES (p_homeroom, p_person, v_date, v_status::public.attendance_status, auth.uid())
    ON CONFLICT (homeroom_id, student_id, date) DO UPDATE SET status = excluded.status, marked_by = excluded.marked_by;
    GET DIAGNOSTICS n = ROW_COUNT;
    PERFORM set_config('app.attendance_method', '', true);
    RETURN jsonb_build_object('action', 'marked', 'status', v_status);
  END IF;

  IF p_requested IS NULL OR p_requested IN ('check_in', 'check_out') THEN
    IF p_kind = 'support' THEN
      RETURN attendance_private.support_punch(p_person, CASE p_requested WHEN 'check_in' THEN 'checkin' WHEN 'check_out' THEN 'checkout' END);
    END IF;
    IF p_requested IS NULL THEN
      SELECT * INTO rec FROM public.staff_attendance_records WHERE staff_id = p_person AND date = v_date;
      RETURN attendance_private.staff_punch(p_person, CASE
        WHEN rec.check_in_time IS NULL THEN 'checkin'
        WHEN rec.check_out_time IS NULL THEN 'checkout'
        WHEN rec.check_in_time_2 IS NULL THEN 'checkin'
        ELSE 'checkout' END);
    END IF;
    RETURN attendance_private.staff_punch(p_person, CASE p_requested WHEN 'check_in' THEN 'checkin' ELSE 'checkout' END);
  END IF;

  -- A day's status by hand, as the staff report's buttons set it.
  IF coalesce(public.get_user_role(), '') NOT IN ('admin', 'principal') THEN
    RAISE EXCEPTION 'Only an admin or the principal sets a staff member''s day. Check them in or out instead.' USING errcode = '42501';
  END IF;
  PERFORM set_config('app.attendance_method', 'qr', true);
  IF p_kind = 'staff' THEN
    INSERT INTO public.staff_attendance_records (staff_id, date, status, marked_by)
    VALUES (p_person, v_date, p_requested::public.staff_attendance_status, auth.uid())
    ON CONFLICT (staff_id, date) DO UPDATE SET status = excluded.status, marked_by = excluded.marked_by;
  ELSE
    INSERT INTO public.support_staff_attendance (support_staff_id, date, status, marked_by)
    VALUES (p_person, v_date, p_requested, auth.uid())
    ON CONFLICT (support_staff_id, date) DO UPDATE SET status = excluded.status, marked_by = excluded.marked_by;
  END IF;
  PERFORM set_config('app.attendance_method', '', true);
  RETURN jsonb_build_object('action', 'marked', 'status', p_requested);
END $$;

-- The scan itself: the switch, the scanner, the card, then the mark.
CREATE OR REPLACE FUNCTION public.attendance_scan_apply() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  card public.attendance_qr_cards%ROWTYPE;
  r jsonb;
BEGIN
  -- Online only: the scan happens now, whatever the phone's clock said.
  new.scanned_at := now();
  new.received_at := now();
  new.method := 'qr';
  new.scanned_by := auth.uid();
  new.place := nullif(trim(new.place), '');
  IF NOT public.attendance_qr_enabled() THEN
    RAISE EXCEPTION 'QR attendance is off for this school. An admin turns it on in Attendance rules and reports.' USING errcode = '42501';
  END IF;
  IF NOT public.can_scan_attendance() THEN
    RAISE EXCEPTION 'Only admins, principals, coordinators and teachers scan attendance QR cards.' USING errcode = '42501';
  END IF;

  card := attendance_private.card_for(new.token);
  new.card_id := card.id;
  new.person_kind := card.person_kind;
  new.person_id := card.person_id;
  IF new.homeroom_id IS NOT NULL AND card.person_kind <> 'student' THEN
    RAISE EXCEPTION 'This is a staff card. The class register marks its students.' USING errcode = 'P0001';
  END IF;
  new.person_name := attendance_private.person_name(new.person_kind, new.person_id);
  IF new.person_name IS NULL THEN
    RAISE EXCEPTION 'This person has left the school' USING errcode = 'P0001';
  END IF;

  -- With nothing picked, the same person within a minute counts once. A pick
  -- a moment later is a correction, not a repeat.
  IF new.requested IS NULL AND EXISTS (
    SELECT 1 FROM public.attendance_scans s
     WHERE s.person_kind = new.person_kind AND s.person_id = new.person_id AND s.result = 'marked'
       AND s.scanned_at > new.scanned_at - interval '1 minute') THEN
    new.result := 'duplicate';
    new.message := 'Already counted a moment ago';
    RETURN new;
  END IF;

  r := attendance_private.scan_mark(new.person_kind, new.person_id, new.requested, new.homeroom_id);
  new.result := CASE WHEN r ->> 'action' = 'duplicate' THEN 'duplicate' ELSE 'marked' END;
  new.action := r ->> 'action';
  new.status := r ->> 'status';
  new.message := r ->> 'message';
  RETURN new;
END $$;
REVOKE ALL ON FUNCTION public.attendance_scan_apply() FROM public, anon, authenticated;
DROP TRIGGER IF EXISTS apply_scan ON public.attendance_scans;
CREATE TRIGGER apply_scan BEFORE INSERT ON public.attendance_scans
  FOR EACH ROW EXECUTE FUNCTION public.attendance_scan_apply();

-- Nothing in the private schema is callable by a client (no USAGE either).
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA attendance_private FROM public, anon, authenticated, service_role;

COMMIT;
