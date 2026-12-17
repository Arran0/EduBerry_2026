-- Fix (17 Dec 2026): classroom_more_classes.sql wrote assessment_marks_released
-- with a LEFT JOIN LATERAL on the caller's profile. Postgres refuses that plan
-- inside a SQL function ("no relation entry for relid 2"), so every call
-- failed, and with it a student's read of their own report card marks. The
-- same rule, with the caller's class as a scalar subquery instead.
CREATE OR REPLACE FUNCTION public.assessment_marks_released(p_assessment_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT COALESCE((
    SELECT NULLIF(btrim(a.report_card_title), '') IS NULL
        OR EXISTS (
             SELECT 1
               FROM public.report_card_publications rp
              WHERE rp.report_card_title = a.report_card_title
                AND rp.grade::text || '-' || upper(btrim(rp.section)) = COALESCE(
                      -- The caller's own class, when the classroom teaches it as an extra class.
                      (SELECT p.grade::text || '-' || upper(btrim(p.section))
                         FROM public.profiles p
                        WHERE p.id = auth.uid()
                          AND p.grade::text || '-' || upper(btrim(p.section)) = ANY (c.extra_classes)),
                      c.grade::text || '-' || upper(btrim(c.section)))
           )
      FROM public.classroom_assessments a
      JOIN public.classrooms c ON c.id = a.classroom_id
     WHERE a.id = p_assessment_id
  ), false);
$$;
