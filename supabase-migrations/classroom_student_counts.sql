-- Ported from EdZee db/migrations/0017_classroom_students.sql (17 Dec 2026).
--
-- Classrooms and homerooms show how many students they have, not how many
-- members: the member count took in teachers, coordinators and smart boards
-- (a smart board joins a classroom at teacher level), which confused staff.
--
-- classroom_manager_page and classroom_member_counts gain a student_count
-- column beside member_count, so an app still on the old code keeps working.
-- Changing a function's columns means dropping it, so both are made again
-- with their grants; the bodies are EduBerry's live ones plus the student
-- count. homeroom_student_counts is new: the student profiles on each
-- homeroom's roll. All three run as the caller (SECURITY INVOKER), so the row
-- rules still decide what each person can count.

begin;

drop function if exists public.classroom_manager_page(text, integer, integer);
create function public.classroom_manager_page(p_search text default '', p_limit integer default 30, p_offset integer default 0)
returns table(classroom public.classrooms, member_count integer, student_count integer, is_closed boolean, active_total integer, closed_total integer)
language sql stable set search_path to 'public' as $$
  with matched as (
    select
      c as row,
      c.id as id,
      c.created_at as created_at,
      (c.end_date is not null and c.end_date < current_date) as closed
    from public.classrooms c
    where p_search = ''
       or c.title ilike '%' || p_search || '%'
       or coalesce(c.description, '') ilike '%' || p_search || '%'
  ),
  tallied as (
    select
      m.*,
      (count(*) filter (where not m.closed) over ())::int as active_total,
      (count(*) filter (where m.closed)     over ())::int as closed_total
    from matched m
  )
  select
    t.row,
    coalesce(mc.n, 0),
    coalesce(mc.students, 0),
    t.closed,
    t.active_total,
    t.closed_total
  from tallied t
  left join lateral (
    select count(*)::int as n,
           (count(*) filter (where cm.role = 'student'))::int as students
    from public.classroom_members cm
    where cm.classroom_id = t.id
  ) mc on true
  order by t.closed, t.created_at desc
  limit p_limit offset p_offset;
$$;
grant execute on function public.classroom_manager_page(text, integer, integer) to anon, authenticated, service_role;

drop function if exists public.classroom_member_counts(uuid[]);
create function public.classroom_member_counts(p_classroom_ids uuid[])
returns table(classroom_id uuid, member_count integer, student_count integer)
language sql stable set search_path to 'public' as $$
  select cm.classroom_id, count(*)::int, (count(*) filter (where cm.role = 'student'))::int
  from public.classroom_members cm
  where cm.classroom_id = any(p_classroom_ids)
  group by cm.classroom_id;
$$;
grant execute on function public.classroom_member_counts(uuid[]) to anon, authenticated, service_role;

create or replace function public.homeroom_student_counts(p_homeroom_ids uuid[])
returns table(homeroom_id uuid, student_count integer)
language sql stable set search_path to 'public' as $$
  select hm.homeroom_id, count(*)::int
  from public.homeroom_members hm
  join public.profiles p on p.id = hm.student_id and p.role = 'student'
  where hm.homeroom_id = any(p_homeroom_ids)
  group by hm.homeroom_id;
$$;
revoke all on function public.homeroom_student_counts(uuid[]) from public;
grant execute on function public.homeroom_student_counts(uuid[]) to authenticated, service_role;

commit;
