-- Classrooms: a class is required, and one classroom can teach several
-- (17 Dec 2026).
--
-- Science 10A was created with no grade or section. Class marks, the report
-- card publishing and the marks gate below all find a classroom by its class,
-- so its marks reached neither the report cards nor its students. Every
-- classroom now has its main class (grade + section), and may teach more:
-- extra_classes, one 'grade-SECTION' key per class ('2-B'; LKG B is '-2-B'),
-- so Computer 2A–2D can be one classroom counted in each of the four classes.
-- See src/lib/classroomClasses.ts.

alter table public.classrooms
  add column extra_classes text[] not null default '{}'
    constraint classrooms_extra_classes_format
      check (array_to_string(extra_classes, ',') ~ '^(-?[0-9]+-[A-Z]+(,-?[0-9]+-[A-Z]+)*)?$');

comment on column public.classrooms.extra_classes is
  'Classes the classroom teaches besides its main one (grade + section), as ''grade-SECTION'' keys: ''2-B'', ''-2-A'' (LKG A).';

create index classrooms_extra_classes_idx on public.classrooms using gin (extra_classes);

-- Every classroom had a grade and section when this was written, so the rule
-- holds for the old rows as well as the new.
alter table public.classrooms
  add constraint classrooms_class_required
    check (grade is not null and nullif(btrim(section), '') is not null);

-- A student sees a report card assessment's marks once the card is published
-- for their class. With a classroom teaching several classes, that is the
-- student's own class when the classroom teaches it, else the classroom's
-- main class (as before for everyone).
CREATE OR REPLACE FUNCTION public.assessment_marks_released(p_assessment_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE((
    SELECT NULLIF(btrim(a.report_card_title), '') IS NULL
        OR EXISTS (
             SELECT 1
               FROM public.report_card_publications rp
              WHERE rp.report_card_title = a.report_card_title
                AND rp.grade::text || '-' || upper(btrim(rp.section)) =
                    CASE WHEN me.class_key = ANY (c.extra_classes) THEN me.class_key
                         ELSE c.grade::text || '-' || upper(btrim(c.section)) END
           )
      FROM public.classroom_assessments a
      JOIN public.classrooms c ON c.id = a.classroom_id
      LEFT JOIN LATERAL (
        SELECT p.grade::text || '-' || upper(btrim(p.section)) AS class_key
          FROM public.profiles p
         WHERE p.id = auth.uid()
      ) me ON true
     WHERE a.id = p_assessment_id
  ), false);
$function$;
