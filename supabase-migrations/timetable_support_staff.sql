-- Ported from EdZee db/migrations/0020_timetable_support_staff.sql and
-- 0021_timetable_teacher_fkeys.sql (17 Dec 2026), the timetable part only.
--
-- Support staff in the timetable. A support staff member (public.support_staff,
-- no login) is given periods by putting their id in the timetable's teacher_ids
-- lists, as a teacher's is. uuids never collide, so every clash check, in the
-- browser's generator and in the solver, works across both kinds without
-- knowing which is which (src/lib/timetable/staff.ts).
--
-- The single teacher_id columns keep their foreign keys to profiles: the
-- screens read each row's teacher through them (teacher:profiles(...) in
-- src/lib/timetable.ts). EdZee's 0020 dropped them and 0021 put them back, so
-- here they are never touched. A row whose first teacher is support staff
-- keeps them first in teacher_ids and has teacher_id null; a teacher_id that
-- names support staff is moved there by the trigger below, so a screen that
-- writes teacher_ids[0] into teacher_id still works.
--
-- Not ported: EdZee's conversions between staff and support staff
-- (edzee_admin.give_support_staff_login / make_support_staff, with the
-- support_staff.given_login_at and profiles.made_support_staff_at columns).
-- They run through EdZee's router; EduBerry keeps its own
-- /api/admin/convert-to-support.
--
-- Additive: two functions, triggers, and replace_timetable_entries widened from
-- profiles' names to either kind's. Existing rows already pass the check (every
-- teacher_ids entry so far is a staff profile); nothing is rewritten.

-- A person the timetable can name: a profile or a support staff member.
create or replace function public.is_timetable_staff(p_id uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, public as $$
  select exists (select 1 from public.profiles where id = p_id)
      or exists (select 1 from public.support_staff where id = p_id);
$$;
revoke all on function public.is_timetable_staff(uuid) from public, anon;
grant execute on function public.is_timetable_staff(uuid) to authenticated, service_role;

-- The name the timetable shows for a person. An active support staff row comes
-- first, should a profile ever share the id.
create or replace function public.timetable_staff_name(p_id uuid) returns text
language sql stable security definer set search_path = pg_catalog, public as $$
  select coalesce(
    (select full_name from public.support_staff where id = p_id and is_active),
    (select full_name from public.profiles where id = p_id),
    (select full_name from public.support_staff where id = p_id));
$$;
revoke all on function public.timetable_staff_name(uuid) from public, anon;
grant execute on function public.timetable_staff_name(uuid) to authenticated, service_role;

-- Every teacher id a timetable row adds must be a person. A support staff id
-- written into teacher_id moves to the front of teacher_ids; any other unknown
-- teacher_id is left for the foreign key to refuse.
create or replace function public.timetable_check_staff() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_id uuid;
begin
  if new.teacher_id is not null and not exists (select 1 from public.profiles where id = new.teacher_id)
     and exists (select 1 from public.support_staff where id = new.teacher_id) then
    if not (new.teacher_id = any(coalesce(new.teacher_ids, '{}'))) then
      new.teacher_ids := array_prepend(new.teacher_id, coalesce(new.teacher_ids, '{}'));
    end if;
    new.teacher_id := null;
  end if;
  foreach v_id in array coalesce(new.teacher_ids, '{}') loop
    -- Only ids the row newly names are checked. When a profile is deleted its
    -- teacher_id key sets the column null before timetable_forget_staff takes
    -- the id out of teacher_ids; that update must not be refused for the id
    -- the row already held. (EdZee's 0021 refused it, blocking the delete.)
    if tg_op = 'UPDATE' then
      continue when v_id = any(coalesce(old.teacher_ids, '{}'));
    end if;
    if not public.is_timetable_staff(v_id) then
      raise exception 'No staff or support staff member has the id %', v_id using errcode = '23503';
    end if;
  end loop;
  return new;
end $$;
revoke all on function public.timetable_check_staff() from public, anon, authenticated;

drop trigger if exists timetable_check_staff on public.timetable_entries;
create trigger timetable_check_staff before insert or update of teacher_id, teacher_ids on public.timetable_entries
  for each row execute function public.timetable_check_staff();
drop trigger if exists timetable_check_staff on public.timetable_requirements;
create trigger timetable_check_staff before insert or update of teacher_id, teacher_ids on public.timetable_requirements
  for each row execute function public.timetable_check_staff();
drop trigger if exists timetable_check_staff on public.timetable_combined_classes;
create trigger timetable_check_staff before insert or update of teacher_id, teacher_ids on public.timetable_combined_classes
  for each row execute function public.timetable_check_staff();
drop trigger if exists timetable_check_staff on public.timetable_entry_overrides;
create trigger timetable_check_staff before insert or update of teacher_id, teacher_ids on public.timetable_entry_overrides
  for each row execute function public.timetable_check_staff();
-- Time off by period (teacher_unavailability) stays for staff with a login, as
-- before, under its foreign key: support staff get theirs as teacher
-- constraints (timetable_constraints, no key).

-- When a person is deleted, take them out of the co-teacher lists too, so no
-- row is left naming someone who isn't there (the teacher_id keys already set
-- null, and delete time off, for profiles). Entries keep their teacher_names:
-- they are what the week said.
create or replace function public.timetable_forget_staff() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if exists (select 1 from public.profiles where id = old.id)
     or exists (select 1 from public.support_staff where id = old.id) then
    return null; -- the other kind still holds this id
  end if;
  update public.timetable_entries set teacher_ids = array_remove(teacher_ids, old.id),
         teacher_id = (select p.id from public.profiles p where p.id = (array_remove(teacher_ids, old.id))[1])
   where old.id = any(teacher_ids) or teacher_id = old.id;
  update public.timetable_requirements set teacher_ids = array_remove(teacher_ids, old.id),
         teacher_id = (select p.id from public.profiles p where p.id = (array_remove(teacher_ids, old.id))[1])
   where old.id = any(teacher_ids) or teacher_id = old.id;
  update public.timetable_combined_classes set teacher_ids = array_remove(teacher_ids, old.id),
         teacher_id = (select p.id from public.profiles p where p.id = (array_remove(teacher_ids, old.id))[1])
   where old.id = any(teacher_ids) or teacher_id = old.id;
  update public.timetable_entry_overrides set teacher_ids = array_remove(teacher_ids, old.id),
         teacher_id = (select p.id from public.profiles p where p.id = (array_remove(teacher_ids, old.id))[1])
   where old.id = any(teacher_ids) or teacher_id = old.id;
  return null;
end $$;
revoke all on function public.timetable_forget_staff() from public, anon, authenticated;

drop trigger if exists timetable_forget_staff on public.profiles;
create trigger timetable_forget_staff after delete on public.profiles
  for each row execute function public.timetable_forget_staff();
drop trigger if exists timetable_forget_staff on public.support_staff;
create trigger timetable_forget_staff after delete on public.support_staff
  for each row execute function public.timetable_forget_staff();

-- Saving the week names support staff too. Live definition kept; only the two
-- name lookups go through timetable_staff_name instead of profiles.
create or replace function public.replace_timetable_entries(p_timetable_id uuid, p_rows jsonb) returns integer
language plpgsql set search_path to 'public' as $$
declare
  v_written integer;
begin
  delete from public.timetable_entries where timetable_id = p_timetable_id;

  insert into public.timetable_entries (
    timetable_id, homeroom_id, day, slot_id, subject_id,
    teacher_id, teacher_ids, teacher_name, teacher_names,
    room_id, is_locked, group_id, split_key, combined_key, block_key
  )
  select
    p_timetable_id,
    r.homeroom_id,
    r.day,
    r.slot_id,
    r.subject_id,
    r.teacher_ids[1],
    coalesce(r.teacher_ids, '{}'::uuid[]),
    public.timetable_staff_name(r.teacher_ids[1]),
    coalesce((
      -- No LATERAL here: inside a function Postgres can refuse that plan
      -- ("no relation entry for relid N"), as the marks gate did.
      select array_agg(public.timetable_staff_name(t.id) order by t.ord)
      from unnest(coalesce(r.teacher_ids, '{}'::uuid[])) with ordinality as t(id, ord)
      where public.timetable_staff_name(t.id) is not null
    ), '{}'::text[]),
    r.room_id,
    coalesce(r.is_locked, false),
    r.group_id,
    r.split_key,
    r.combined_key,
    r.block_key
  from jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb)) as r(
    homeroom_id uuid,
    day text,
    slot_id uuid,
    subject_id uuid,
    teacher_ids uuid[],
    room_id uuid,
    is_locked boolean,
    group_id uuid,
    split_key text,
    combined_key text,
    block_key text
  );

  select count(*) into v_written from public.timetable_entries where timetable_id = p_timetable_id;
  return v_written;
end;
$$;
