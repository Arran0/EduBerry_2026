-- Ported from EdZee db/migrations/0017_classroom_students.sql, its report card
-- title part (17 Dec 2026).
--
-- Only a coordinator, principal or admin adds a new report card title. A
-- teacher picks from the titles that exist; the app hides the "Add" option
-- (ReportCardTitlePicker), and this refuses a teacher's insert sent to the
-- API directly. Viewing ("Anyone can view report card titles") and deleting
-- ("Staff can delete report card titles", already coordinator and up) are
-- unchanged.

begin;

drop policy if exists "Staff can insert report card titles" on public.report_card_titles;
drop policy if exists "Coordinators, principals and admins add report card titles" on public.report_card_titles;
create policy "Coordinators, principals and admins add report card titles" on public.report_card_titles
  for insert to authenticated
  with check ((select public.get_user_role()) = any (array['coordinator', 'principal', 'admin']));

commit;
