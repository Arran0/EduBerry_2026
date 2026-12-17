-- Ported from EdZee db/migrations/0090_assessment_outside_overall.sql (17 Dec 2026).
-- Lighter subjects on a report card without counting toward its overall
-- (founder's request, 15 Dec 2026). A teacher tags an assessment with a report
-- card title and ticks "Don't add to overall" — Value Education, say. The
-- report card and the class marks grid then show its marks after the overall
-- column, and leave them out of the total, the percentage and the grade band.
-- Every assessment so far counts, as it always did.

alter table public.classroom_assessments
  add column in_overall boolean not null default true;

comment on column public.classroom_assessments.in_overall is
  'False: shown on the report card after the overall, and left out of its total, percentage and grade band.';
