-- Ported from EdZee db/migrations/0028_salary_half_day_as_leave.sql (17 Dec 2026).
--
-- A half day is half a leave. Both calculators (the Salary module in
-- src/lib/payroll.ts and the Payroll engine in src/lib/payroll/engine/
-- attendance.ts) now price a half day as 0.5 of a leave occurrence in the one
-- leave pool: it uses half a free leave, and the leave tiers price the combined
-- total. A late morning and an early checkout on one day are charged once. The
-- separate half-day rule is retired:
--
--   Salary module   payroll_calibration.lop.halfDay (site_settings, and each
--                   open cycle's payroll_config)
--   Payroll engine  payroll_policy_groups.policy.lop.halfDay (never read)
--
-- The leave rule (lop.leave) is the school's leave setting and carries over as
-- it is. A school's old half-day rule is kept, for the record only, in
-- site_settings 'payroll_calibration_half_day_retired', and each policy group's
-- in 'payroll_policy_half_day_retired'.
--
-- Closed cycles are never changed: their LOP items and *_snapshot counts were
-- frozen when they were locked, and their payroll_config stays as it was (the
-- app reads a stored lop.halfDay without it). Open cycles recompute from the
-- new rule the next time they are opened.
--
-- The app does not need this to have run: mergeCalibration ignores a stored
-- lop.halfDay and the engine never read it. Safe to re-run.

insert into public.site_settings (key, value)
select 'payroll_calibration_half_day_retired',
       jsonb_build_object('half_day', s.value #> '{lop,halfDay}', 'retired_on', '2026-12-17')
from public.site_settings s
where s.key = 'payroll_calibration' and s.value #> '{lop,halfDay}' is not null
on conflict (key) do nothing;

insert into public.site_settings (key, value)
select 'payroll_policy_half_day_retired',
       jsonb_build_object(
         'groups', jsonb_object_agg(g.id::text, jsonb_build_object('name', g.name, 'half_day', g.policy #> '{lop,halfDay}')),
         'retired_on', '2026-12-17')
from public.payroll_policy_groups g
where g.policy #> '{lop,halfDay}' is not null
having count(*) > 0
on conflict (key) do nothing;

update public.site_settings
set value = value #- '{lop,halfDay}'
where key = 'payroll_calibration' and value #> '{lop,halfDay}' is not null;

update public.salary_cycles
set payroll_config = payroll_config #- '{lop,halfDay}'
where status = 'open' and payroll_config #> '{lop,halfDay}' is not null;

update public.driver_payroll_cycles
set payroll_config = payroll_config #- '{lop,halfDay}'
where status = 'open' and payroll_config #> '{lop,halfDay}' is not null;

update public.payroll_policy_groups
set policy = policy #- '{lop,halfDay}'
where policy #> '{lop,halfDay}' is not null;
