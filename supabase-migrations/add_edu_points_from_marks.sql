-- Ported from EdZee db/migrations/0091_edu_points_from_marks.sql (17 Dec 2026). The
-- functions it replaces were checked against this database's live definitions:
-- they differ only by the marks added.
--
-- EduPoints from marks (founder's request, 15 Dec 2026). A teacher can turn
-- marks into EduPoints at a rate they choose, on a classroom assessment and on
-- an online exam: "0.5 EduPoints per mark" gives a student with 76 marks 38
-- points. 0, the default, gives none, so nothing changes for what exists.
--
-- An assessment's points go to its classroom. An exam belongs to no classroom
-- (it is set to homerooms), so its points go to the student's classroom for
-- the exam's subject that was running on the exam's date; an exam with no
-- subject, or a student with no such classroom, earns none. Exam points are
-- counted only once the student may see the result (results published, or an
-- immediate-results exam graded), so the leaderboard never gives a score away.
--
-- The points join every EduPoints total that files and homework feed: the
-- class leaderboard and month summary (_classroom_edu_earned), the student's
-- dashboard and standings, the smart board's top three and the monthly list.
-- Each function below is the baseline's, with the marks added.

alter table public.classroom_assessments
  add column edu_points_per_mark numeric not null default 0
    constraint classroom_assessments_edu_points_per_mark_range check (edu_points_per_mark >= 0 and edu_points_per_mark <= 100);

alter table public.exams
  add column edu_points_per_mark numeric not null default 0
    constraint exams_edu_points_per_mark_range check (edu_points_per_mark >= 0 and edu_points_per_mark <= 100);

comment on column public.classroom_assessments.edu_points_per_mark is
  'EduPoints a student earns per mark scored (rounded), for the assessment''s classroom. 0: none.';
comment on column public.exams.edu_points_per_mark is
  'EduPoints a student earns per mark scored (rounded), once the result is visible, for their classroom of the exam''s subject. 0: none.';

-- The student's classroom for a subject on a day: one running that day first,
-- then the latest. Null when they have none for it.
create function public._exam_edu_classroom(p_subject text, p_student_id uuid, p_on date)
returns uuid
language sql stable security definer
set search_path to 'public'
as $$
  SELECT c.id
  FROM classroom_members cm
  JOIN classrooms c ON c.id = cm.classroom_id
  WHERE cm.user_id = p_student_id
    AND cm.role = 'student'
    AND p_subject IS NOT NULL
    AND lower(btrim(c.subject)) = lower(btrim(p_subject))
  ORDER BY ((c.start_date IS NULL OR c.start_date <= p_on) AND (c.end_date IS NULL OR c.end_date >= p_on)) DESC,
           c.start_date DESC NULLS LAST, c.created_at DESC, c.id
  LIMIT 1;
$$;

-- Points from marks earned in a classroom: its assessments' marks, and the
-- exams whose points land in it. One row per mark, on the day it was earned.
create function public._classroom_marks_edu_earned(p_classroom_id uuid)
returns table(student_id uuid, earned_on date, points integer)
language sql stable security definer
set search_path to 'public'
as $$
  SELECT m.student_id,
         COALESCE(a.date, (m.created_at AT TIME ZONE 'Asia/Kolkata')::DATE),
         ROUND(m.marks * a.edu_points_per_mark)::INTEGER
  FROM classroom_assessments a
  JOIN classroom_assessment_marks m ON m.assessment_id = a.id
  WHERE a.classroom_id = p_classroom_id
    AND a.edu_points_per_mark > 0
    AND m.marks IS NOT NULL
    AND NOT m.is_absent
  UNION ALL
  SELECT s.student_id,
         (COALESCE(s.submitted_at, s.graded_at, s.updated_at) AT TIME ZONE 'Asia/Kolkata')::DATE,
         ROUND(s.total_score * e.edu_points_per_mark)::INTEGER
  FROM exams e
  JOIN exam_submissions s ON s.exam_id = e.id
  WHERE e.edu_points_per_mark > 0
    AND s.status = 'graded'
    AND s.total_score IS NOT NULL
    AND NOT s.is_absent
    AND (e.results_published OR e.immediate_results)
    AND public._exam_edu_classroom(
          e.subject, s.student_id,
          (COALESCE(e.start_at, s.submitted_at, s.updated_at) AT TIME ZONE 'Asia/Kolkata')::DATE
        ) = p_classroom_id;
$$;

-- Helpers for the totals below only (they run as the owner): called directly,
-- the per-mark rows would let anyone signed in work out a classmate's marks.
revoke all on function public._exam_edu_classroom(text, uuid, date) from public, anon, authenticated;
revoke all on function public._classroom_marks_edu_earned(uuid) from public, anon, authenticated;
grant execute on function public._exam_edu_classroom(text, uuid, date) to service_role;
grant execute on function public._classroom_marks_edu_earned(uuid) to service_role;

-- ── The totals, with the marks added ────────────────────────────────────────

CREATE OR REPLACE FUNCTION public._classroom_edu_earned(p_classroom_id uuid, p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date) RETURNS TABLE(student_id uuid, month date, points integer)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  WITH file_pts AS (
    SELECT pr.student_id,
           date_trunc('month', pr.updated_at AT TIME ZONE 'Asia/Kolkata')::DATE AS month,
           cf.edu_points AS points
    FROM classroom_folders fo
    JOIN classroom_files cf          ON cf.folder_id = fo.id AND cf.edu_points > 0
    JOIN classroom_file_progress pr  ON pr.file_id = cf.id AND pr.status = 'completed'
    WHERE fo.classroom_id = p_classroom_id
  ),
  hw_pts AS (
    SELECT tc.student_id,
           date_trunc('month', tc.updated_at AT TIME ZONE 'Asia/Kolkata')::DATE AS month,
           t.edu_points AS points
    FROM smartboard_tasks t
    JOIN smartboard_task_completions tc ON tc.task_id = t.id
    WHERE t.classroom_id = p_classroom_id
      AND t.edu_points > 0
      AND (CASE WHEN COALESCE(t.require_check, false) THEN tc.status = 'checked'
                ELSE tc.status IN ('done', 'checked') END)
  ),
  mark_pts AS (
    SELECT mk.student_id,
           date_trunc('month', mk.earned_on)::DATE AS month,
           mk.points
    FROM public._classroom_marks_edu_earned(p_classroom_id) mk
  )
  SELECT u.student_id, u.month, SUM(u.points)::INTEGER
  FROM (SELECT * FROM file_pts UNION ALL SELECT * FROM hw_pts UNION ALL SELECT * FROM mark_pts) u
  JOIN classroom_members cm
    ON cm.classroom_id = p_classroom_id AND cm.user_id = u.student_id AND cm.role = 'student'
  WHERE (p_from IS NULL OR u.month >= p_from)
    AND (p_to   IS NULL OR u.month <= p_to)
  GROUP BY u.student_id, u.month;
$$;

CREATE OR REPLACE FUNCTION public.get_student_edu_dashboard(p_student_id uuid) RETURNS TABLE(classroom_id uuid, classroom_title text, points integer, hw_points integer, rank integer, total_students integer, prev_rank integer)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  month_start TIMESTAMPTZ := date_trunc('month', now());
BEGIN
  IF p_student_id <> auth.uid()
     AND COALESCE((auth.jwt() -> 'user_metadata' ->> 'role'), '') NOT IN ('teacher', 'coordinator', 'principal', 'admin') THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  RETURN QUERY
  WITH student_classrooms AS (
    SELECT cm.classroom_id, c.title AS classroom_title
    FROM classroom_members cm
    JOIN classrooms c ON c.id = cm.classroom_id
    WHERE cm.user_id = p_student_id AND cm.role = 'student'
  ),
  cls_files AS (
    SELECT fo.classroom_id, cf.id AS file_id, cf.edu_points
    FROM classroom_folders fo
    JOIN classroom_files cf ON cf.folder_id = fo.id
    WHERE fo.classroom_id IN (SELECT sc.classroom_id FROM student_classrooms sc)
  ),
  members AS (
    SELECT cm.classroom_id, cm.user_id AS student_id
    FROM classroom_members cm
    WHERE cm.role = 'student'
      AND cm.classroom_id IN (SELECT sc.classroom_id FROM student_classrooms sc)
  ),
  earned AS (
    SELECT x.classroom_id,
           x.student_id,
           SUM(x.points) AS curr_points,
           SUM(CASE WHEN x.earned_at < month_start THEN x.points ELSE 0 END) AS prev_points
    FROM (
      SELECT f.classroom_id, pr.student_id, pr.updated_at AS earned_at, f.edu_points AS points
      FROM cls_files f
      JOIN classroom_file_progress pr
        ON pr.file_id = f.file_id AND pr.status = 'completed'
      UNION ALL
      SELECT sc.classroom_id, mk.student_id, mk.earned_on::TIMESTAMPTZ, mk.points
      FROM student_classrooms sc
      CROSS JOIN LATERAL public._classroom_marks_edu_earned(sc.classroom_id) mk
    ) x
    GROUP BY x.classroom_id, x.student_id
  ),
  pts AS (
    SELECT m.classroom_id,
           m.student_id,
           COALESCE(e.curr_points, 0) AS curr_points,
           COALESCE(e.prev_points, 0) AS prev_points
    FROM members m
    LEFT JOIN earned e
      ON e.classroom_id = m.classroom_id AND e.student_id = m.student_id
  ),
  ranked AS (
    SELECT pts.classroom_id,
           pts.student_id,
           pts.curr_points,
           RANK()   OVER (PARTITION BY pts.classroom_id ORDER BY pts.curr_points DESC) AS curr_rnk,
           RANK()   OVER (PARTITION BY pts.classroom_id ORDER BY pts.prev_points DESC) AS prev_rnk,
           COUNT(*) OVER (PARTITION BY pts.classroom_id)                               AS total
    FROM pts
  ),
  hw AS (
    SELECT t.classroom_id, SUM(t.edu_points)::INTEGER AS hw_points
    FROM smartboard_task_completions comp
    JOIN smartboard_tasks t ON t.id = comp.task_id
    WHERE comp.student_id = p_student_id
      AND t.classroom_id IS NOT NULL
      AND t.edu_points > 0
      AND (CASE WHEN t.require_check THEN comp.status = 'checked'
                ELSE comp.status IN ('done', 'checked') END)
    GROUP BY t.classroom_id
  )
  SELECT r.classroom_id,
         sc.classroom_title,
         r.curr_points::INTEGER,
         COALESCE(hw.hw_points, 0),
         r.curr_rnk::INTEGER,
         r.total::INTEGER,
         r.prev_rnk::INTEGER
  FROM ranked r
  JOIN student_classrooms sc ON sc.classroom_id = r.classroom_id
  LEFT JOIN hw ON hw.classroom_id = r.classroom_id
  WHERE r.student_id = p_student_id
  ORDER BY sc.classroom_title;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_student_edu_standings(p_student_id uuid) RETURNS TABLE(classroom_id uuid, classroom_title text, points integer, rank integer, total_students integer)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF p_student_id <> auth.uid()
     AND COALESCE((auth.jwt() -> 'user_metadata' ->> 'role'), '') NOT IN ('teacher', 'coordinator', 'principal', 'admin') THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  RETURN QUERY
  WITH student_classrooms AS (
    SELECT cm.classroom_id, c.title AS classroom_title
    FROM classroom_members cm
    JOIN classrooms c ON c.id = cm.classroom_id
    WHERE cm.user_id = p_student_id AND cm.role = 'student'
  ),
  file_pts AS (
    SELECT cm.classroom_id,
           cm.user_id AS student_id,
           COALESCE(SUM(CASE WHEN pr.status = 'completed' THEN cf.edu_points ELSE 0 END), 0) AS points
    FROM classroom_members cm
    JOIN student_classrooms sc ON sc.classroom_id = cm.classroom_id
    LEFT JOIN classroom_folders fo ON fo.classroom_id = cm.classroom_id
    LEFT JOIN classroom_files cf ON cf.folder_id = fo.id
    LEFT JOIN classroom_file_progress pr ON pr.file_id = cf.id AND pr.student_id = cm.user_id
    WHERE cm.role = 'student'
    GROUP BY cm.classroom_id, cm.user_id
  ),
  mark_pts AS (
    SELECT sc.classroom_id, mk.student_id, SUM(mk.points) AS points
    FROM student_classrooms sc
    CROSS JOIN LATERAL public._classroom_marks_edu_earned(sc.classroom_id) mk
    GROUP BY sc.classroom_id, mk.student_id
  ),
  pts AS (
    SELECT f.classroom_id, f.student_id, f.points + COALESCE(mp.points, 0) AS points
    FROM file_pts f
    LEFT JOIN mark_pts mp ON mp.classroom_id = f.classroom_id AND mp.student_id = f.student_id
  ),
  ranked AS (
    SELECT pts.classroom_id, pts.student_id, pts.points,
           RANK()  OVER (PARTITION BY pts.classroom_id ORDER BY pts.points DESC) AS rnk,
           COUNT(*) OVER (PARTITION BY pts.classroom_id)                          AS total
    FROM pts
  )
  SELECT r.classroom_id,
         sc.classroom_title,
         r.points::INTEGER,
         r.rnk::INTEGER,
         r.total::INTEGER
  FROM ranked r
  JOIN student_classrooms sc ON sc.classroom_id = r.classroom_id
  WHERE r.student_id = p_student_id
  ORDER BY sc.classroom_title;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_classroom_edu_monthly(p_classroom_id uuid) RETURNS TABLE(student_id uuid, full_name text, month date, points integer)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  PERFORM public._assert_classroom_staff(p_classroom_id);

  RETURN QUERY
  SELECT u.student_id,
         pf.full_name,
         u.month,
         SUM(u.points)::INTEGER AS points
  FROM (
    SELECT pr.student_id,
           date_trunc('month', pr.updated_at)::DATE AS month,
           cf.edu_points AS points
    FROM classroom_file_progress pr
    JOIN classroom_files cf   ON cf.id = pr.file_id
    JOIN classroom_folders fo ON fo.id = cf.folder_id
    WHERE fo.classroom_id = p_classroom_id
      AND pr.status = 'completed'
      AND cf.edu_points > 0
    UNION ALL
    SELECT mk.student_id, date_trunc('month', mk.earned_on)::DATE, mk.points
    FROM public._classroom_marks_edu_earned(p_classroom_id) mk
  ) u
  JOIN profiles pf ON pf.id = u.student_id
  GROUP BY u.student_id, pf.full_name, u.month
  ORDER BY pf.full_name, u.month;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_classroom_edu_top3(p_classroom_id uuid) RETURNS TABLE(student_id uuid, full_name text, avatar_url text, points integer, rank integer)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF NOT EXISTS (
        SELECT 1 FROM classroom_members
        WHERE classroom_id = p_classroom_id AND user_id = auth.uid()
      )
     AND public.get_user_role() NOT IN ('teacher', 'coordinator', 'principal', 'admin') THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  RETURN QUERY
  WITH students AS (
    SELECT cm.user_id AS student_id
    FROM classroom_members cm
    WHERE cm.classroom_id = p_classroom_id AND cm.role = 'student'
  ),
  file_pts AS (
    SELECT s.student_id,
           COALESCE(SUM(CASE WHEN pr.status = 'completed' THEN cf.edu_points ELSE 0 END), 0) AS points
    FROM students s
    LEFT JOIN classroom_folders fo ON fo.classroom_id = p_classroom_id
    LEFT JOIN classroom_files cf   ON cf.folder_id = fo.id
    LEFT JOIN classroom_file_progress pr ON pr.file_id = cf.id AND pr.student_id = s.student_id
    GROUP BY s.student_id
  ),
  mark_pts AS (
    SELECT mk.student_id, SUM(mk.points) AS points
    FROM public._classroom_marks_edu_earned(p_classroom_id) mk
    GROUP BY mk.student_id
  ),
  pts AS (
    SELECT f.student_id, f.points + COALESCE(mp.points, 0) AS points
    FROM file_pts f
    LEFT JOIN mark_pts mp ON mp.student_id = f.student_id
  ),
  ranked AS (
    SELECT pts.student_id, pts.points,
           RANK() OVER (ORDER BY pts.points DESC) AS rnk
    FROM pts
  )
  SELECT r.student_id, pf.full_name, pf.avatar_url, r.points::INTEGER, r.rnk::INTEGER
  FROM ranked r
  JOIN profiles pf ON pf.id = r.student_id
  WHERE r.rnk <= 3 AND r.points > 0
  ORDER BY r.rnk, pf.full_name;
END;
$$;
