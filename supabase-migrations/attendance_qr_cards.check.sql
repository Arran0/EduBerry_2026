-- Read-only checks for attendance_qr_cards.sql. Run after applying it; every
-- query should return the "expect" in its comment.

-- 1. One signing key, out of every client role's reach.
--    expect: keys = 1, key_bytes = 32; all four *_usage false.
select (select count(*) from attendance_private.qr_key) as keys,
       (select octet_length(key) from attendance_private.qr_key) as key_bytes,
       has_schema_privilege('anon', 'attendance_private', 'usage') as anon_usage,
       has_schema_privilege('authenticated', 'attendance_private', 'usage') as authenticated_usage,
       has_schema_privilege('service_role', 'attendance_private', 'usage') as service_role_usage,
       has_table_privilege('authenticated', 'attendance_private.qr_key', 'select') as authenticated_key_read;

-- 2. The method columns: every existing row reads 'manual' (nothing rewritten).
--    expect: 0 rows other than manual in each, until the first QR scan or phone punch.
select 'attendance_records' as t, method, count(*) from public.attendance_records group by method
union all
select 'staff_attendance_records', method, count(*) from public.staff_attendance_records group by method
union all
select 'support_staff_attendance', method, count(*) from public.support_staff_attendance group by method;

-- 3. Triggers in place. expect: 7 rows: stamp_method on four tables,
--    apply_scan, and attendance_qr_withdraw_leaver on profiles and support_staff.
select c.relname, t.tgname
  from pg_trigger t join pg_class c on c.oid = t.tgrelid
 where not t.tgisinternal and t.tgname in ('stamp_method', 'apply_scan', 'attendance_qr_withdraw_leaver')
 order by 1, 2;

-- 4. Who may call what. expect: anon_can false everywhere; authenticated_can
--    true for the six public functions, false for attendance_scan_apply,
--    attendance_stamp_method, attendance_stamp_attempt_method and
--    attendance_qr_withdraw_leaver.
select p.proname,
       has_function_privilege('anon', p.oid, 'execute') as anon_can,
       has_function_privilege('authenticated', p.oid, 'execute') as authenticated_can
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace
   and p.proname in ('attendance_qr_enabled', 'can_scan_attendance', 'can_print_staff_cards', 'attendance_qr_token',
                     'attendance_qr_reissue', 'attendance_qr_identify', 'attendance_scan_apply', 'attendance_stamp_method',
                     'attendance_stamp_attempt_method', 'attendance_qr_withdraw_leaver')
 order by 1;

-- 5. A client may only insert the token, place, pick and class of a scan, and
--    no one may write cards directly. expect: token_ins true, person_ins false,
--    scanned_at_ins false, cards_ins false, scans_anon false.
select has_column_privilege('authenticated', 'public.attendance_scans', 'token', 'insert') as token_ins,
       has_column_privilege('authenticated', 'public.attendance_scans', 'person_id', 'insert') as person_ins,
       has_column_privilege('authenticated', 'public.attendance_scans', 'scanned_at', 'insert') as scanned_at_ins,
       has_table_privilege('authenticated', 'public.attendance_qr_cards', 'insert') as cards_ins,
       has_table_privilege('anon', 'public.attendance_scans', 'select') as scans_anon;

-- 6. The school's switch. expect: true (on) unless an admin turned it off.
select public.attendance_qr_enabled() as qr_on,
       (select value from public.site_settings where key = 'attendance_qr') as setting;

-- 7. After the first cards are printed and scanned: one live card per person,
--    and what the scans did. expect: live_per_person = 1 on every row.
select person_kind, person_id, count(*) as live_per_person
  from public.attendance_qr_cards where replaced_at is null and revoked_at is null
 group by 1, 2 having count(*) > 1;
select date_trunc('day', scanned_at) as day, person_kind, result, action, count(*)
  from public.attendance_scans group by 1, 2, 3, 4 order by 1 desc limit 20;
