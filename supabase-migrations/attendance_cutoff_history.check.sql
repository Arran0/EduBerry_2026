-- Read-only checks for attendance_cutoff_history.sql. Run after applying it;
-- every query should return the "expect" in its comment.

-- 1. The school-wide cutoffs moved with their values: one version from the
--    first attendance day, equal to the site_settings mirror.
--    expect: 1 row, same_as_setting = true, effective_to null.
select c.late_cutoff, c.checkout_cutoff, c.effective_from, c.effective_to,
       to_char(c.late_cutoff, 'HH24:MI') = s.value ->> 'late_cutoff'
         and to_char(c.checkout_cutoff, 'HH24:MI') = s.value ->> 'checkout_cutoff' as same_as_setting
  from public.attendance_school_cutoffs c
  cross join (select value from public.site_settings where key = 'attendance_config') s
 order by c.effective_from;

-- 2. Every override has a start no later than its own date, and none has ended.
--    expect: missing_start = 0, starts_after_its_date = 0, ended = 0.
select count(*) filter (where effective_from is null) as missing_start,
       count(*) filter (where scope_type = 'date' and effective_from > scope_date) as starts_after_its_date,
       count(*) filter (where effective_to is not null) as ended
  from public.attendance_day_timings;

-- 3. No past day changes: re-deriving the last 92 days' punch-scored records
--    gives the status they hold. expect: the same number as before the
--    migration (9 records were already out of step on 17 Dec 2026, read with
--    this query and (now() at time zone attendance_timezone())::date for
--    attendance_today()); more means the migration changed a past day's cutoff.
select count(*) as would_change
  from public.staff_attendance_records r
 where r.date between public.attendance_today() - 92 and public.attendance_today() - 1
   and r.check_in_time is not null and r.marked_by is null and r.leave_application_id is null
   and r.status in ('present', 'late', 'half_day', 'e')
   and public.attendance_derived_status(r.staff_id, r.date, r.check_in_time, r.check_out_time, r.check_in_time_2) is distinct from r.status;

-- 4. The migration queued no recompute. expect: 0 (unless an admin changed a
--    holiday since).
select count(*) as queued from public.attendance_recompute_queue;

-- 5. Triggers: the rule recompute triggers are gone, the clash and first-marker
--    triggers are there. expect: 3 rows, all "present"; the two *_recompute absent.
select t.tgname, c.relname, case when t.tgdeferrable then 'deferred' else 'immediate' end as timing, 'present' as state
  from pg_trigger t join pg_class c on c.oid = t.tgrelid
 where not t.tgisinternal
   and t.tgname in ('attendance_day_timings_clash', 'attendance_day_timing_members_clash', 'keep_first_marked_by',
                    'attendance_day_timings_recompute', 'attendance_day_timing_members_recompute')
 order by 1;

-- 6. Constraints and the dropped unique indexes. expect: 3 constraints;
--    old_indexes = 0.
select conname from pg_constraint
 where conname in ('attendance_day_timings_effective_check', 'attendance_day_timings_default_overlap', 'attendance_school_cutoffs_overlap')
 order by 1;
select count(*) as old_indexes from pg_indexes
 where indexname in ('idx_attendance_day_timings_one_default_date', 'idx_attendance_day_timings_one_default_weekday');

-- 7. Who may call what. expect: anon_can = false on every row; authenticated_can
--    true except attendance_first_day, attendance_check_rule_start,
--    attendance_day_timing_clash_check, attendance_keep_first_marker.
select p.proname,
       has_function_privilege('anon', p.oid, 'execute') as anon_can,
       has_function_privilege('authenticated', p.oid, 'execute') as authenticated_can
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace
   and p.proname in ('attendance_today', 'attendance_first_day', 'attendance_school_cutoffs_on', 'attendance_cutoffs_for',
                     'attendance_timing_group_clashes', 'attendance_day_timing_clash_check', 'attendance_check_rule_start',
                     'attendance_set_school_cutoffs', 'attendance_save_day_timings', 'attendance_cutoff_history',
                     'attendance_keep_first_marker', 'attendance_register_marks')
 order by 1;

-- 8. Members can no longer write rules directly. expect: all false.
select has_table_privilege('authenticated', 'public.attendance_day_timings', 'insert') as timings_insert,
       has_table_privilege('authenticated', 'public.attendance_day_timing_members', 'insert') as members_insert,
       has_table_privilege('authenticated', 'public.attendance_school_cutoffs', 'insert') as school_insert,
       has_table_privilege('anon', 'public.attendance_school_cutoffs', 'select') as school_anon_read;

-- 9. The functions answer. expect: today's cutoffs; a clash for the made-up
--    person in two teams; today's history; registers for a few homerooms.
select * from public.attendance_school_cutoffs_on(null);
select staff_id, labels, cutoffs from public.attendance_timing_group_clashes(
  '[{"label":"A","late_cutoff":"09:00","checkout_cutoff":"16:00","staff_ids":["00000000-0000-0000-0000-000000000001"]},
    {"label":"B","late_cutoff":"09:30","checkout_cutoff":"16:00","staff_ids":["00000000-0000-0000-0000-000000000001"]}]');
select kind, label, late_cutoff, checkout_cutoff, effective_from, effective_to, staff_count from public.attendance_cutoff_history();
select homeroom_id, marks, last_by_name, edited, first_by_name, class_teacher_name
  from public.attendance_register_marks(public.attendance_today() - 1, (select array_agg(id) from (select id from public.homerooms limit 5) h));
