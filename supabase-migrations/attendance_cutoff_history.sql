-- ============================================================================
-- Migration: attendance cutoffs apply from the date they are set; clashes are
-- refused; the register names who marked it
--
-- Ported from EdZee db/migrations/0027_attendance_cutoff_history.sql (EdZee
-- commit 3d7e9352, prompt P3), with the anon lock-down EdZee added later in
-- 0045_function_grants.sql. Adapted to EduBerry: no `edzee` schema (its two
-- helpers live in public, closed to every client role), no powers or module
-- gates (an admin changes rules, as the RLS on attendance_day_timings already
-- said), and first_marked_by is not backfilled (see 3).
--
-- Run once, as the table owner, in one transaction. Safe to run again.
--
-- 1. Cutoffs apply from the date they are set. Until now a change to the
--    school-wide cutoffs, or to an override, re-scored every past day within
--    92 days (attendance_retroactive_recompute.sql). Now every cutoff has a
--    start (effective_from) and, once replaced, an end (effective_to), with who
--    set it and when. A day is scored with the cutoff in force on that date. A
--    change ends the old version the day before it starts, and it may start
--    today or later, never in the past, so no past day is re-scored. Existing
--    rules start on the first day the school has attendance for, so nothing
--    already scored changes. Correcting a past day stays a per-day edit.
--    Holidays and non-working days still re-score past days, as before.
--
--    The school-wide cutoffs move from site_settings.attendance_config into
--    attendance_school_cutoffs (payroll and the reports read them through
--    attendance_cutoffs_for). The setting keeps the latest values as a mirror
--    (and keeps `timezone`); a direct write to its cutoffs is recorded as a
--    change from today.
--
-- 2. Clashes. The order is fixed: a team's rule beats everyone's, a date beats
--    a weekday (team date > team weekday > everyone's date > everyone's
--    weekday > school-wide). What that order can't decide is one person in two
--    team rules of the same day with different cutoffs: the save refuses it
--    (the editor shows the clash first and the admin chooses), and a deferred
--    check on the tables refuses it for any other writer, under a lock, so two
--    sessions can't make one either. Two "everyone" versions of the same day,
--    or two school-wide versions, can't overlap in time (exclusion
--    constraints; btree_gist is already installed).
--
-- 3. Who marked a register: attendance_records.first_marked_by keeps the first
--    marker when someone else later changes a mark, and
--    attendance_register_marks() gives each homeroom's last marker, time and
--    whether it was edited, or its class teacher when nothing is marked yet.
--    Existing rows are NOT backfilled: a null first_marked_by reads as the
--    row's marked_by (exactly what a backfill would store), and the trigger
--    fills it on the row's next write. Updating ~90,000 rows here would also
--    have moved every row's updated_at (the "marked at" time) to today.
--
-- App code (src/lib/attendance.ts) calls the functions below, so apply this
-- before deploying that code. The old screens write attendance_day_timings
-- directly, which this revokes, so deploy straight after.
-- ============================================================================

BEGIN;

-- The school's today, in its own time zone.
CREATE OR REPLACE FUNCTION public.attendance_today() RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT (now() AT TIME ZONE public.attendance_timezone())::date;
$$;
REVOKE ALL ON FUNCTION public.attendance_today() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.attendance_today() TO authenticated, service_role;

-- The first day the school has attendance for: existing rules start here, so
-- every day already scored keeps the rule it was scored with.
CREATE OR REPLACE FUNCTION public.attendance_first_day() RETURNS date
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT least(
    public.attendance_today(),
    coalesce((SELECT min(date) FROM public.staff_attendance_records), public.attendance_today()),
    coalesce((SELECT min(date) FROM public.support_staff_attendance), public.attendance_today()),
    coalesce((SELECT min(created_at)::date FROM public.attendance_day_timings), public.attendance_today()),
    coalesce((SELECT min(scope_date) FROM public.attendance_day_timings), public.attendance_today()));
$$;
REVOKE ALL ON FUNCTION public.attendance_first_day() FROM public, anon, authenticated;

-- ── Overrides keep their dates ──────────────────────────────────────────────

-- Rule changes no longer re-score the past, so they no longer queue the
-- 92-day recompute; the save functions queue today when a change starts today.
-- Dropped first, so the backfill below queues nothing. (Holidays and
-- non-working days keep their recompute triggers.)
DROP TRIGGER IF EXISTS attendance_day_timings_recompute ON public.attendance_day_timings;
DROP TRIGGER IF EXISTS attendance_day_timing_members_recompute ON public.attendance_day_timing_members;

-- One "everyone" rule per date or weekday at a time, not ever: the exclusion
-- constraint below replaces these.
DROP INDEX IF EXISTS public.idx_attendance_day_timings_one_default_date;
DROP INDEX IF EXISTS public.idx_attendance_day_timings_one_default_weekday;

ALTER TABLE public.attendance_day_timings
  ADD COLUMN IF NOT EXISTS effective_from date,
  ADD COLUMN IF NOT EXISTS effective_to date;
UPDATE public.attendance_day_timings
   SET effective_from = public.attendance_first_day()
 WHERE effective_from IS NULL;
ALTER TABLE public.attendance_day_timings
  ALTER COLUMN effective_from SET NOT NULL,
  ALTER COLUMN effective_from SET DEFAULT public.attendance_today();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_day_timings_effective_check'
                    AND conrelid = 'public.attendance_day_timings'::regclass) THEN
    ALTER TABLE public.attendance_day_timings
      ADD CONSTRAINT attendance_day_timings_effective_check
      CHECK (effective_to IS NULL OR effective_to >= effective_from);
  END IF;
  -- Two "everyone" versions of one date or weekday never overlap in time.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_day_timings_default_overlap'
                    AND conrelid = 'public.attendance_day_timings'::regclass) THEN
    ALTER TABLE public.attendance_day_timings
      ADD CONSTRAINT attendance_day_timings_default_overlap EXCLUDE USING gist (
        scope_type WITH =,
        (coalesce(scope_date, 'infinity'::date)) WITH =,
        (coalesce(scope_weekday, -1::smallint)) WITH =,
        daterange(effective_from, effective_to, '[]') WITH &&
      ) WHERE (is_default);
  END IF;
END $$;

COMMENT ON COLUMN public.attendance_day_timings.effective_from IS
  'First day this version of the rule scores (attendance_cutoff_history.sql)';
COMMENT ON COLUMN public.attendance_day_timings.effective_to IS
  'Last day it scores; null while it is the current version';
CREATE INDEX IF NOT EXISTS attendance_day_timings_scope_idx
  ON public.attendance_day_timings (scope_type, scope_weekday, scope_date, effective_from);

-- ── School-wide cutoffs, with their history ─────────────────────────────────

CREATE TABLE IF NOT EXISTS public.attendance_school_cutoffs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  late_cutoff time,
  checkout_cutoff time,
  effective_from date NOT NULL,
  effective_to date,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  CONSTRAINT attendance_school_cutoffs_effective_check CHECK (effective_to IS NULL OR effective_to >= effective_from),
  CONSTRAINT attendance_school_cutoffs_overlap EXCLUDE USING gist (daterange(effective_from, effective_to, '[]') WITH &&)
);
COMMENT ON TABLE public.attendance_school_cutoffs IS
  'School-wide late and half-day cutoffs, one row per version with its dates (attendance_cutoff_history.sql). Written only by attendance_set_school_cutoffs and the attendance_config trigger.';
CREATE INDEX IF NOT EXISTS attendance_school_cutoffs_created_by_idx ON public.attendance_school_cutoffs (created_by);
ALTER TABLE public.attendance_school_cutoffs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS attendance_school_cutoffs_read ON public.attendance_school_cutoffs;
CREATE POLICY attendance_school_cutoffs_read ON public.attendance_school_cutoffs
  FOR SELECT TO authenticated USING (true);
REVOKE ALL ON public.attendance_school_cutoffs FROM anon, authenticated;
GRANT SELECT ON public.attendance_school_cutoffs TO authenticated;
GRANT ALL ON public.attendance_school_cutoffs TO service_role;

-- Today's values become the first version, covering every day the school
-- already has (the cutoffs those days were scored with).
INSERT INTO public.attendance_school_cutoffs (late_cutoff, checkout_cutoff, effective_from)
SELECT nullif(s.value ->> 'late_cutoff', '')::time, nullif(s.value ->> 'checkout_cutoff', '')::time, public.attendance_first_day()
  FROM public.site_settings s
 WHERE s.key = 'attendance_config'
   AND (nullif(s.value ->> 'late_cutoff', '') IS NOT NULL OR nullif(s.value ->> 'checkout_cutoff', '') IS NOT NULL)
   AND NOT EXISTS (SELECT 1 FROM public.attendance_school_cutoffs);

-- Rules are written only through the functions below, which keep the history.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.attendance_day_timings FROM authenticated, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.attendance_day_timing_members FROM authenticated, anon;

-- ── The cutoff in force on a date ───────────────────────────────────────────

-- The school-wide cutoffs in force on a date (the school's today when null).
CREATE OR REPLACE FUNCTION public.attendance_school_cutoffs_on(p_date date DEFAULT NULL)
RETURNS TABLE (late_cutoff time, checkout_cutoff time, effective_from date, created_by uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT c.late_cutoff, c.checkout_cutoff, c.effective_from, c.created_by
    FROM public.attendance_school_cutoffs c
   WHERE coalesce(p_date, public.attendance_today()) >= c.effective_from
     AND (c.effective_to IS NULL OR coalesce(p_date, public.attendance_today()) <= c.effective_to)
   LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.attendance_school_cutoffs_on(date) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.attendance_school_cutoffs_on(date) TO authenticated, service_role;

-- The live definition (gps_attendance_rebuild.sql) with one change: only the
-- version of each rule in force on p_date counts, and the school-wide cutoffs
-- come from attendance_school_cutoffs instead of site_settings. The punch,
-- attendance_derived_status and the recompute all read this, so they score a
-- day with the cutoffs of that day.
CREATE OR REPLACE FUNCTION public.attendance_effective_cutoffs(p_staff_id uuid, p_date date)
RETURNS TABLE(late_cutoff time without time zone, checkout_cutoff time without time zone)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  dow INTEGER := EXTRACT(DOW FROM p_date)::INTEGER;
  r RECORD;
BEGIN
  SELECT t.late_cutoff, t.checkout_cutoff INTO r
  FROM public.attendance_day_timings t
  WHERE NOT t.is_default
    AND p_date >= t.effective_from AND (t.effective_to IS NULL OR p_date <= t.effective_to)
    AND ((t.scope_type = 'date'    AND t.scope_date    = p_date)
      OR (t.scope_type = 'weekday' AND t.scope_weekday = dow))
    AND EXISTS (
      SELECT 1 FROM public.attendance_day_timing_members m
      WHERE m.timing_id = t.id AND m.staff_id = p_staff_id
    )
  -- Exact-date rules outrank recurring weekday rules.
  ORDER BY (t.scope_type = 'date') DESC
  LIMIT 1;

  IF NOT FOUND THEN
    SELECT t.late_cutoff, t.checkout_cutoff INTO r
    FROM public.attendance_day_timings t
    WHERE t.is_default
      AND p_date >= t.effective_from AND (t.effective_to IS NULL OR p_date <= t.effective_to)
      AND ((t.scope_type = 'date'    AND t.scope_date    = p_date)
        OR (t.scope_type = 'weekday' AND t.scope_weekday = dow))
    ORDER BY (t.scope_type = 'date') DESC
    LIMIT 1;
  END IF;

  IF FOUND THEN
    RETURN QUERY SELECT r.late_cutoff::TIME, r.checkout_cutoff::TIME;
    RETURN;
  END IF;

  RETURN QUERY SELECT s.late_cutoff, s.checkout_cutoff FROM public.attendance_school_cutoffs_on(p_date) s;
  IF NOT FOUND THEN
    RETURN QUERY SELECT NULL::TIME, NULL::TIME;
  END IF;
END;
$$;

-- Many people and days at once, for reports and payroll: pairs of
-- (p_staff_ids[i], p_dates[i]). A loop rather than a LATERAL join, so the
-- planner has nothing to inline.
CREATE OR REPLACE FUNCTION public.attendance_cutoffs_for(p_staff_ids uuid[], p_dates date[])
RETURNS TABLE (staff_id uuid, date date, late_cutoff time, checkout_cutoff time)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_staff uuid;
  v_date date;
BEGIN
  FOR v_staff, v_date IN
    SELECT DISTINCT u.s, u.d FROM unnest(p_staff_ids, p_dates) AS u(s, d)
     WHERE u.s IS NOT NULL AND u.d IS NOT NULL
  LOOP
    RETURN QUERY
      SELECT v_staff, v_date, c.late_cutoff, c.checkout_cutoff
        FROM public.attendance_effective_cutoffs(v_staff, v_date) c
       LIMIT 1;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.attendance_cutoffs_for(uuid[], date[]) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.attendance_cutoffs_for(uuid[], date[]) TO authenticated, service_role;

-- ── Clashes ─────────────────────────────────────────────────────────────────

-- People named in two team rules of the same day with different cutoffs. The
-- groups are the ones a save would write for one date or weekday:
-- [{label, is_default, late_cutoff, checkout_cutoff, staff_ids: [...]}].
-- The ids are unnested in the select list, not by a LATERAL join.
CREATE OR REPLACE FUNCTION public.attendance_timing_group_clashes(p_groups jsonb)
RETURNS TABLE (staff_id uuid, full_name text, labels text[], cutoffs text[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH g AS (
    SELECT a.ord, coalesce(nullif(trim(a.e ->> 'label'), ''), 'Override') AS label,
           (a.e ->> 'late_cutoff')::time AS late, (a.e ->> 'checkout_cutoff')::time AS checkout,
           coalesce((a.e ->> 'is_default')::boolean, false) AS is_default,
           CASE WHEN jsonb_typeof(a.e -> 'staff_ids') = 'array' THEN a.e -> 'staff_ids' ELSE '[]'::jsonb END AS ids
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_groups) = 'array' THEN p_groups ELSE '[]'::jsonb END)
           WITH ORDINALITY AS a(e, ord)
  ), m AS (
    SELECT DISTINCT g.ord, g.label, g.late, g.checkout, jsonb_array_elements_text(g.ids)::uuid AS staff_id
      FROM g
     WHERE NOT g.is_default
  )
  SELECT m.staff_id,
         (SELECT p.full_name FROM public.profiles p WHERE p.id = m.staff_id),
         array_agg(m.label ORDER BY m.ord),
         array_agg(coalesce(to_char(m.late, 'HH24:MI'), '—') || '–' || coalesce(to_char(m.checkout, 'HH24:MI'), '—') ORDER BY m.ord)
    FROM m
   GROUP BY m.staff_id
  HAVING count(DISTINCT (m.late, m.checkout)) > 1;
$$;
REVOKE ALL ON FUNCTION public.attendance_timing_group_clashes(jsonb) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.attendance_timing_group_clashes(jsonb) TO authenticated, service_role;

-- The same rule for whatever is in the tables, checked when a transaction
-- commits. The lock makes a second session wait for the first to commit and
-- then see its rows, so two sessions can't make a clash between them.
CREATE OR REPLACE FUNCTION public.attendance_day_timing_clash_check() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_timing uuid;
  t record;
  bad record;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('public.attendance_day_timings'));
  IF tg_table_name = 'attendance_day_timing_members' THEN
    v_timing := new.timing_id;
  ELSE
    v_timing := new.id;
  END IF;
  SELECT * INTO t FROM public.attendance_day_timings WHERE id = v_timing;
  IF NOT FOUND OR t.is_default THEN RETURN NULL; END IF;

  SELECT m1.staff_id, p.full_name INTO bad
    FROM public.attendance_day_timing_members m1
    JOIN public.attendance_day_timings o
      ON o.id <> t.id AND NOT o.is_default
     AND o.scope_type = t.scope_type
     AND o.scope_date IS NOT DISTINCT FROM t.scope_date
     AND o.scope_weekday IS NOT DISTINCT FROM t.scope_weekday
     AND daterange(o.effective_from, o.effective_to, '[]') && daterange(t.effective_from, t.effective_to, '[]')
     AND (o.late_cutoff, o.checkout_cutoff) IS DISTINCT FROM (t.late_cutoff, t.checkout_cutoff)
    JOIN public.attendance_day_timing_members m2 ON m2.timing_id = o.id AND m2.staff_id = m1.staff_id
    LEFT JOIN public.profiles p ON p.id = m1.staff_id
   WHERE m1.timing_id = t.id
   LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Cutoff clash: % is in two team rules for the same day with different cutoffs. Choose which one applies to them.',
      coalesce(bad.full_name, bad.staff_id::text)
      USING errcode = '23P01', hint = 'cutoff_clash';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.attendance_day_timing_clash_check() FROM public, anon, authenticated;

DROP TRIGGER IF EXISTS attendance_day_timings_clash ON public.attendance_day_timings;
CREATE CONSTRAINT TRIGGER attendance_day_timings_clash AFTER INSERT OR UPDATE ON public.attendance_day_timings
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.attendance_day_timing_clash_check();
DROP TRIGGER IF EXISTS attendance_day_timing_members_clash ON public.attendance_day_timing_members;
CREATE CONSTRAINT TRIGGER attendance_day_timing_members_clash AFTER INSERT OR UPDATE ON public.attendance_day_timing_members
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.attendance_day_timing_clash_check();

-- ── Saving: a new version from a start date ─────────────────────────────────

-- Who may change a rule (an admin, as the table's RLS said; the service role
-- too) and from when: today or later, today when null.
CREATE OR REPLACE FUNCTION public.attendance_check_rule_start(p_from date) RETURNS date
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  v_today date := public.attendance_today();
BEGIN
  IF auth.uid() IS NOT NULL AND public.get_user_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Only an admin can change attendance rules' USING errcode = '42501';
  END IF;
  p_from := coalesce(p_from, v_today);
  IF p_from < v_today THEN
    RAISE EXCEPTION 'A cutoff starts today or later. Past days keep the cutoffs they were scored with; correct a past day by hand.'
      USING errcode = '22023', hint = 'cutoff_past_start';
  END IF;
  RETURN p_from;
END $$;
REVOKE ALL ON FUNCTION public.attendance_check_rule_start(date) FROM public, anon, authenticated;

-- School-wide cutoffs from p_from (today when null). The version in force
-- before ends the day before; a version that hadn't started yet is replaced.
CREATE OR REPLACE FUNCTION public.attendance_set_school_cutoffs(p_late time, p_checkout time, p_from date DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_from date;
  v_id uuid;
  v_value jsonb;
BEGIN
  v_from := public.attendance_check_rule_start(p_from);
  PERFORM pg_advisory_xact_lock(hashtext('public.attendance_school_cutoffs'));

  DELETE FROM public.attendance_school_cutoffs WHERE effective_from >= v_from;
  UPDATE public.attendance_school_cutoffs SET effective_to = v_from - 1
   WHERE effective_to IS NULL OR effective_to >= v_from;
  INSERT INTO public.attendance_school_cutoffs (late_cutoff, checkout_cutoff, effective_from, created_by)
  VALUES (p_late, p_checkout, v_from, auth.uid()) RETURNING id INTO v_id;

  -- The setting keeps the latest values (and its timezone) for anything that
  -- still reads it; the flag tells its trigger this is not a direct write.
  PERFORM set_config('app.attendance_cutoff_write', 'on', true);
  SELECT value INTO v_value FROM public.site_settings WHERE key = 'attendance_config';
  v_value := coalesce(v_value, '{}'::jsonb)
    || jsonb_build_object('late_cutoff', to_char(p_late, 'HH24:MI'), 'checkout_cutoff', to_char(p_checkout, 'HH24:MI'));
  INSERT INTO public.site_settings (key, value) VALUES ('attendance_config', v_value)
  ON CONFLICT (key) DO UPDATE SET value = excluded.value;
  PERFORM set_config('app.attendance_cutoff_write', 'off', true);

  IF v_from = public.attendance_today() THEN
    PERFORM public.attendance_queue_recompute('date', v_from, NULL, 'attendance_config');
  END IF;
  RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION public.attendance_set_school_cutoffs(time, time, date) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.attendance_set_school_cutoffs(time, time, date) TO authenticated, service_role;

-- Every cutoff override of one date or weekday from p_from (today when null):
-- the versions in force end the day before, versions not started yet are
-- replaced, and p_groups (as in attendance_timing_group_clashes) start. An
-- empty list ends the override. p_expected, when given, is the ids of the
-- latest versions the admin was looking at; if someone changed the rule
-- meanwhile the save is refused.
CREATE OR REPLACE FUNCTION public.attendance_save_day_timings(
  p_scope_type text, p_scope_date date, p_scope_weekday integer,
  p_groups jsonb, p_from date DEFAULT NULL, p_expected uuid[] DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_from date;
  v_today date := public.attendance_today();
  v_current uuid[];
  v_latest uuid[];
  g jsonb;
  v_id uuid;
  v_count integer := 0;
  bad record;
BEGIN
  v_from := public.attendance_check_rule_start(p_from);
  IF p_scope_type = 'date' THEN
    IF p_scope_date IS NULL THEN RAISE EXCEPTION 'Pick the date' USING errcode = '22023'; END IF;
    IF p_scope_date < v_today THEN
      RAISE EXCEPTION 'That day has passed, so its cutoffs stay as they were. Correct a past day by hand on the staff attendance page.'
        USING errcode = '22023', hint = 'cutoff_past_start';
    END IF;
    -- A one-day rule starts now, so it is in force on its own date.
    v_from := least(v_from, p_scope_date);
    p_scope_weekday := NULL;
  ELSIF p_scope_type = 'weekday' THEN
    IF p_scope_weekday IS NULL OR p_scope_weekday NOT BETWEEN 0 AND 6 THEN
      RAISE EXCEPTION 'Pick the weekday' USING errcode = '22023';
    END IF;
    p_scope_date := NULL;
  ELSE
    RAISE EXCEPTION 'A cutoff is for a date or a weekday' USING errcode = '22023';
  END IF;
  IF p_groups IS NOT NULL AND jsonb_typeof(p_groups) <> 'array' THEN
    RAISE EXCEPTION 'The rules must be a list' USING errcode = '22023';
  END IF;

  SELECT * INTO bad FROM public.attendance_timing_group_clashes(p_groups) LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Cutoff clash: % is in two team rules for this day with different cutoffs (%). Choose which one applies to them.',
      coalesce(bad.full_name, bad.staff_id::text), array_to_string(bad.labels, ' and ')
      USING errcode = '23P01', hint = 'cutoff_clash';
  END IF;
  IF (SELECT count(*) FROM jsonb_array_elements(coalesce(p_groups, '[]'::jsonb)) e
       WHERE coalesce((e ->> 'is_default')::boolean, false)) > 1 THEN
    RAISE EXCEPTION 'Only one rule for everyone per day' USING errcode = '23P01', hint = 'cutoff_clash';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('public.attendance_day_timings'));

  -- Every version still in force on or after the start, and of those the
  -- latest ones (no end yet), which are what the editor shows.
  SELECT coalesce(array_agg(id ORDER BY id), '{}'),
         coalesce(array_agg(id ORDER BY id) FILTER (WHERE effective_to IS NULL), '{}')
    INTO v_current, v_latest
    FROM public.attendance_day_timings
   WHERE scope_type = p_scope_type
     AND scope_date IS NOT DISTINCT FROM p_scope_date
     AND scope_weekday IS NOT DISTINCT FROM p_scope_weekday::smallint
     AND (effective_to IS NULL OR effective_to >= v_from);
  IF p_expected IS NOT NULL
     AND v_latest IS DISTINCT FROM (SELECT coalesce(array_agg(x ORDER BY x), '{}') FROM unnest(p_expected) x) THEN
    RAISE EXCEPTION 'Someone else changed this rule meanwhile. Reload to see it, then make your change.'
      USING errcode = '40001', hint = 'cutoff_changed';
  END IF;

  DELETE FROM public.attendance_day_timings
   WHERE id = ANY (v_current) AND effective_from >= v_from;
  UPDATE public.attendance_day_timings SET effective_to = v_from - 1, updated_at = now()
   WHERE id = ANY (v_current) AND effective_from < v_from;

  FOR g IN SELECT e FROM jsonb_array_elements(coalesce(p_groups, '[]'::jsonb)) e LOOP
    INSERT INTO public.attendance_day_timings
      (scope_type, scope_date, scope_weekday, label, is_default, late_cutoff, checkout_cutoff, created_by, effective_from)
    VALUES (
      p_scope_type, p_scope_date, p_scope_weekday::smallint,
      coalesce(nullif(trim(g ->> 'label'), ''), CASE WHEN coalesce((g ->> 'is_default')::boolean, false) THEN 'Everyone' ELSE 'Override' END),
      coalesce((g ->> 'is_default')::boolean, false),
      (g ->> 'late_cutoff')::time, (g ->> 'checkout_cutoff')::time, auth.uid(), v_from)
    RETURNING id INTO v_id;
    IF NOT coalesce((g ->> 'is_default')::boolean, false) AND jsonb_typeof(g -> 'staff_ids') = 'array' THEN
      INSERT INTO public.attendance_day_timing_members (timing_id, staff_id)
      SELECT DISTINCT v_id, x.v::uuid FROM jsonb_array_elements_text(g -> 'staff_ids') x(v);
    END IF;
    v_count := v_count + 1;
  END LOOP;

  IF v_from = v_today
     AND ((p_scope_type = 'weekday' AND p_scope_weekday = extract(dow FROM v_today)) OR p_scope_date = v_today) THEN
    PERFORM public.attendance_queue_recompute('date', v_today, NULL, 'day_timing');
  END IF;
  RETURN v_count;
END $$;
REVOKE ALL ON FUNCTION public.attendance_save_day_timings(text, date, integer, jsonb, date, uuid[]) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.attendance_save_day_timings(text, date, integer, jsonb, date, uuid[]) TO authenticated, service_role;

-- The live trigger function (attendance_retroactive_recompute.sql) queued a
-- recompute of every day for any change to the cutoffs or the timezone. The
-- timezone still re-scores everything, since it moves every punch's clock
-- time. A direct write to the cutoffs (an import, a script, an old screen) is
-- recorded as a change from today and re-scores today only.
CREATE OR REPLACE FUNCTION public.attendance_config_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_from date;
BEGIN
  IF NEW.key IS DISTINCT FROM 'attendance_config' THEN
    RETURN NULL;
  END IF;

  IF TG_OP = 'UPDATE'
     AND COALESCE(OLD.value ->> 'timezone', '') IS DISTINCT FROM COALESCE(NEW.value ->> 'timezone', '') THEN
    PERFORM public.attendance_queue_recompute('all', NULL, NULL, 'attendance_config');
  END IF;

  IF COALESCE(current_setting('app.attendance_cutoff_write', true), '') = 'on' THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE'
     AND COALESCE(OLD.value ->> 'late_cutoff', '')     IS NOT DISTINCT FROM COALESCE(NEW.value ->> 'late_cutoff', '')
     AND COALESCE(OLD.value ->> 'checkout_cutoff', '') IS NOT DISTINCT FROM COALESCE(NEW.value ->> 'checkout_cutoff', '') THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'INSERT'
     AND COALESCE(NEW.value ->> 'late_cutoff', '') = '' AND COALESCE(NEW.value ->> 'checkout_cutoff', '') = '' THEN
    RETURN NULL;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('public.attendance_school_cutoffs'));
  -- The first cutoffs a school ever has cover every day it already has.
  v_from := CASE WHEN EXISTS (SELECT 1 FROM public.attendance_school_cutoffs)
                 THEN public.attendance_today() ELSE public.attendance_first_day() END;
  DELETE FROM public.attendance_school_cutoffs WHERE effective_from >= v_from;
  UPDATE public.attendance_school_cutoffs SET effective_to = v_from - 1
   WHERE effective_to IS NULL OR effective_to >= v_from;
  INSERT INTO public.attendance_school_cutoffs (late_cutoff, checkout_cutoff, effective_from, created_by)
  VALUES (NULLIF(NEW.value ->> 'late_cutoff', '')::time, NULLIF(NEW.value ->> 'checkout_cutoff', '')::time, v_from,
          (SELECT id FROM public.profiles WHERE id = auth.uid()));
  PERFORM public.attendance_queue_recompute('date', public.attendance_today(), NULL, 'attendance_config');
  RETURN NULL;
END;
$$;

-- Every version of every cutoff, newest first, with who set it: the rules
-- page's history.
CREATE OR REPLACE FUNCTION public.attendance_cutoff_history()
RETURNS TABLE (kind text, id uuid, scope_type text, scope_date date, scope_weekday smallint, label text, is_default boolean,
               late_cutoff time, checkout_cutoff time, effective_from date, effective_to date,
               created_at timestamptz, created_by uuid, created_by_name text, staff_count integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT 'school'::text, c.id, NULL::text, NULL::date, NULL::smallint, 'School-wide'::text, true, c.late_cutoff, c.checkout_cutoff,
         c.effective_from, c.effective_to, c.created_at, c.created_by,
         (SELECT p.full_name FROM public.profiles p WHERE p.id = c.created_by), NULL::integer
    FROM public.attendance_school_cutoffs c
  UNION ALL
  SELECT 'override'::text, t.id, t.scope_type, t.scope_date, t.scope_weekday, t.label, t.is_default, t.late_cutoff, t.checkout_cutoff,
         t.effective_from, t.effective_to, t.created_at, t.created_by,
         (SELECT p.full_name FROM public.profiles p WHERE p.id = t.created_by),
         (SELECT count(*)::integer FROM public.attendance_day_timing_members m WHERE m.timing_id = t.id)
    FROM public.attendance_day_timings t
  ORDER BY 12 DESC, 10 DESC;
$$;
REVOKE ALL ON FUNCTION public.attendance_cutoff_history() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.attendance_cutoff_history() TO authenticated, service_role;

-- ── Who marked a register ───────────────────────────────────────────────────

ALTER TABLE public.attendance_records ADD COLUMN IF NOT EXISTS first_marked_by uuid;
COMMENT ON COLUMN public.attendance_records.first_marked_by IS
  'Who marked this first; marked_by is who changed it last. Null on rows written before attendance_cutoff_history.sql until their next write: read it as marked_by.';

CREATE OR REPLACE FUNCTION public.attendance_keep_first_marker() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF tg_op = 'INSERT' THEN
    new.first_marked_by := new.marked_by;
  ELSE
    new.first_marked_by := coalesce(old.first_marked_by, old.marked_by, new.marked_by);
  END IF;
  RETURN new;
END $$;
REVOKE ALL ON FUNCTION public.attendance_keep_first_marker() FROM public, anon, authenticated;
-- Runs after force_marked_by (BEFORE triggers fire in name order), so it sees
-- the real marker.
DROP TRIGGER IF EXISTS keep_first_marked_by ON public.attendance_records;
CREATE TRIGGER keep_first_marked_by BEFORE INSERT OR UPDATE ON public.attendance_records
  FOR EACH ROW EXECUTE FUNCTION public.attendance_keep_first_marker();

-- One line per homeroom for a day: who marked it last and when, whether
-- someone other than the first marker changed it, and the class teacher (for
-- "not marked yet"). Runs as the caller, so it sees only what they may see.
CREATE OR REPLACE FUNCTION public.attendance_register_marks(p_date date, p_homeroom_ids uuid[])
RETURNS TABLE (homeroom_id uuid, marks integer, last_by uuid, last_by_name text, last_by_role text, last_at timestamptz,
               edited boolean, first_by uuid, first_by_name text, class_teacher_id uuid, class_teacher_name text)
LANGUAGE sql STABLE SET search_path = public AS $$
  WITH r AS (
    SELECT a.homeroom_id, a.marked_by, coalesce(a.first_marked_by, a.marked_by) AS first_by,
           coalesce(a.updated_at, a.created_at) AS marked_at
      FROM public.attendance_records a
     WHERE a.date = p_date AND a.homeroom_id = ANY (p_homeroom_ids) AND a.marked_by IS NOT NULL
  ), last_mark AS (
    SELECT DISTINCT ON (r.homeroom_id) r.homeroom_id, r.marked_by, r.marked_at FROM r ORDER BY r.homeroom_id, r.marked_at DESC
  ), first_mark AS (
    SELECT DISTINCT ON (r.homeroom_id) r.homeroom_id, r.first_by FROM r ORDER BY r.homeroom_id, r.marked_at ASC
  ), agg AS (
    SELECT r.homeroom_id, count(*)::integer AS marks,
           bool_or(r.first_by IS DISTINCT FROM r.marked_by) OR count(DISTINCT r.marked_by) > 1 AS edited
      FROM r GROUP BY r.homeroom_id
  )
  SELECT h.id, coalesce(agg.marks, 0), last_mark.marked_by, lp.full_name, lp.role, last_mark.marked_at,
         coalesce(agg.edited, false), first_mark.first_by, fp.full_name, h.class_teacher_id, tp.full_name
    FROM public.homerooms h
    LEFT JOIN agg ON agg.homeroom_id = h.id
    LEFT JOIN last_mark ON last_mark.homeroom_id = h.id
    LEFT JOIN first_mark ON first_mark.homeroom_id = h.id
    LEFT JOIN public.profiles lp ON lp.id = last_mark.marked_by
    LEFT JOIN public.profiles fp ON fp.id = first_mark.first_by
    LEFT JOIN public.profiles tp ON tp.id = h.class_teacher_id
   WHERE h.id = ANY (p_homeroom_ids);
$$;
REVOKE ALL ON FUNCTION public.attendance_register_marks(date, uuid[]) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.attendance_register_marks(date, uuid[]) TO authenticated, service_role;

COMMIT;
