-- Ported from EdZee db/migrations/0092_student_classroom_analysis.sql (17 Dec 2026).
-- Two new functions; nothing existing is replaced. They read what this
-- database's live staff functions read (_classroom_edu_earned, which already
-- counts EduPoints from marks, and the same assessment marks as
-- get_classroom_assessment_trend), so a student's class average matches what
-- staff see: the class is the classroom's students who have a profile, as in
-- get_classroom_edu_month_summary, and a mark with no absence flag counts as
-- present, as in get_classroom_assessment_trend.
--
-- A classroom's Analysis for its students (founder's request, 15 Dec 2026):
-- each student compares themself with the class average. Staff keep their
-- own functions (get_classroom_edu_month_summary, _leaderboard,
-- get_classroom_assessment_trend), which name every student; these two answer
-- a student about themself and the class as a whole, and nobody else.

-- EduPoints by month: the class average, the month's top score (no name), and
-- the student's own points and rank among the class.
create or replace function public.get_my_classroom_edu_months(p_classroom_id uuid)
returns table(month date, class_avg numeric, top_points integer, my_points integer, my_rank integer, class_size integer)
language plpgsql stable security definer
set search_path to 'public'
as $$
DECLARE
  v_me  UUID := auth.uid();
  v_now DATE := date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata')::DATE;
BEGIN
  IF v_me IS NULL OR NOT EXISTS (
       SELECT 1 FROM classroom_members
       WHERE classroom_id = p_classroom_id AND user_id = v_me AND role = 'student'
     ) THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH earned AS MATERIALIZED (
    SELECT * FROM public._classroom_edu_earned(p_classroom_id, (v_now - INTERVAL '24 months')::DATE, v_now)
  ),
  bounds AS (
    SELECT GREATEST(COALESCE(MIN(e.month), v_now), (v_now - INTERVAL '23 months')::DATE) AS first_month
    FROM earned e
  ),
  students AS (
    SELECT cm.user_id AS student_id
    FROM classroom_members cm
    JOIN profiles pf ON pf.id = cm.user_id
    WHERE cm.classroom_id = p_classroom_id AND cm.role = 'student'
  ),
  months AS (
    SELECT gs::DATE AS m
    FROM bounds b, generate_series(b.first_month, v_now, INTERVAL '1 month') gs
  ),
  grid AS (
    SELECT mo.m, s.student_id, COALESCE(e.points, 0) AS points
    FROM months mo
    CROSS JOIN students s
    LEFT JOIN earned e ON e.student_id = s.student_id AND e.month = mo.m
  ),
  ranked AS (
    SELECT g.m, g.student_id, g.points,
           RANK()   OVER (PARTITION BY g.m ORDER BY g.points DESC) AS rnk,
           COUNT(*) OVER (PARTITION BY g.m)                        AS total
    FROM grid g
  )
  SELECT r.m,
         ROUND(AVG(r.points), 1),
         MAX(r.points)::INTEGER,
         MAX(r.points) FILTER (WHERE r.student_id = v_me)::INTEGER,
         MAX(r.rnk)    FILTER (WHERE r.student_id = v_me)::INTEGER,
         MAX(r.total)::INTEGER
  FROM ranked r
  GROUP BY r.m
  ORDER BY r.m;
END;
$$;

-- Assessment scores, in %: the class average on each assessment and the
-- student's own score (null when absent or not marked yet).
create or replace function public.get_my_classroom_assessment_trend(p_classroom_id uuid)
returns table(assessment_id uuid, title text, date date, class_avg numeric, my_pct numeric)
language plpgsql stable security definer
set search_path to 'public'
as $$
DECLARE
  v_me UUID := auth.uid();
BEGIN
  IF v_me IS NULL OR NOT EXISTS (
       SELECT 1 FROM classroom_members
       WHERE classroom_id = p_classroom_id AND user_id = v_me AND role = 'student'
     ) THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT a.id,
         a.title,
         a.date,
         ROUND(AVG(m.marks / m.max_marks * 100), 1),
         ROUND(MAX(m.marks / m.max_marks * 100) FILTER (WHERE m.student_id = v_me), 1)
  FROM classroom_assessments a
  LEFT JOIN classroom_assessment_marks m
    ON m.assessment_id = a.id
   AND m.marks IS NOT NULL
   AND m.max_marks > 0
   AND NOT COALESCE(m.is_absent, false)
  WHERE a.classroom_id = p_classroom_id
  GROUP BY a.id
  ORDER BY a.date, a.created_at;
END;
$$;

revoke all on function public.get_my_classroom_edu_months(uuid) from public, anon;
revoke all on function public.get_my_classroom_assessment_trend(uuid) from public, anon;
grant execute on function public.get_my_classroom_edu_months(uuid) to authenticated, service_role;
grant execute on function public.get_my_classroom_assessment_trend(uuid) to authenticated, service_role;
