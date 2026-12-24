-- Class dashboard data shared by students in the same faculty/course/year/semester.
-- Selecting the class representative option verifies the rep automatically.

alter table public.profiles
  add column if not exists class_rep_verified boolean not null default false;

update public.profiles
set class_rep_verified = class_rep_requested
where class_rep_verified is distinct from class_rep_requested;

create or replace function public.guard_class_rep_verification()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  -- This flag is computed from the student's class-rep selection, never trusted
  -- as an independent client supplied privilege.
  new.class_rep_verified := coalesce(new.class_rep_requested, false);
  return new;
end;
$$;

drop trigger if exists profiles_guard_class_rep_verification on public.profiles;
create trigger profiles_guard_class_rep_verification
  before insert or update on public.profiles
  for each row execute function public.guard_class_rep_verification();

create or replace function public.class_space_is_member(
  p_faculty text, p_course text, p_year smallint, p_semester smallint
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.jwt() ->> 'sub'
      and p.class_faculty = p_faculty and p.class_course = p_course
      and p.class_year = p_year and p.class_semester = p_semester
  );
$$;

create or replace function public.class_space_is_verified_rep(
  p_faculty text, p_course text, p_year smallint, p_semester smallint
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.jwt() ->> 'sub' and p.class_rep_verified = true
      and p.class_faculty = p_faculty and p.class_course = p_course
      and p.class_year = p_year and p.class_semester = p_semester
  );
$$;

revoke all on function public.class_space_is_member(text, text, smallint, smallint) from public;
revoke all on function public.class_space_is_verified_rep(text, text, smallint, smallint) from public;
grant execute on function public.class_space_is_member(text, text, smallint, smallint) to anon, authenticated;
grant execute on function public.class_space_is_verified_rep(text, text, smallint, smallint) to anon, authenticated;

create table public.class_schedule (
  id uuid primary key default gen_random_uuid(),
  faculty text not null,
  course text not null,
  year smallint not null check (year between 1 and 6),
  semester smallint not null check (semester between 1 and 3),
  title text not null check (length(trim(title)) between 2 and 120),
  unit_code text,
  unit_name text,
  day_of_week smallint not null check (day_of_week between 1 and 7),
  start_time time not null,
  end_time time not null check (end_time > start_time),
  venue text,
  details text,
  is_active boolean not null default true,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index class_schedule_cohort_idx on public.class_schedule (faculty, course, year, semester, day_of_week, start_time) where is_active;
alter table public.class_schedule enable row level security;
grant select, insert, update, delete on public.class_schedule to anon, authenticated;

create policy "Students read their class timetable" on public.class_schedule
  for select to anon, authenticated
  using (public.class_space_is_member(faculty, course, year, semester));
create policy "Verified reps add their class timetable" on public.class_schedule
  for insert to anon, authenticated
  with check (created_by = auth.jwt() ->> 'sub' and public.class_space_is_verified_rep(faculty, course, year, semester));
create policy "Verified reps update their class timetable" on public.class_schedule
  for update to anon, authenticated
  using (public.class_space_is_verified_rep(faculty, course, year, semester))
  with check (created_by = auth.jwt() ->> 'sub' and public.class_space_is_verified_rep(faculty, course, year, semester));
create policy "Verified reps remove their class timetable" on public.class_schedule
  for delete to anon, authenticated
  using (public.class_space_is_verified_rep(faculty, course, year, semester));

create table public.class_events (
  id uuid primary key default gen_random_uuid(),
  faculty text not null,
  course text not null,
  year smallint not null check (year between 1 and 6),
  semester smallint not null check (semester between 1 and 3),
  event_type text not null check (event_type in ('assignment', 'cat', 'exam')),
  title text not null check (length(trim(title)) between 2 and 120),
  unit_code text,
  event_at timestamptz not null,
  venue text,
  details text,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index class_events_cohort_date_idx on public.class_events (faculty, course, year, semester, event_at);
alter table public.class_events enable row level security;
grant select, insert, update, delete on public.class_events to anon, authenticated;

create policy "Students read their class events" on public.class_events
  for select to anon, authenticated
  using (public.class_space_is_member(faculty, course, year, semester));
create policy "Verified reps add class events" on public.class_events
  for insert to anon, authenticated
  with check (created_by = auth.jwt() ->> 'sub' and public.class_space_is_verified_rep(faculty, course, year, semester));
create policy "Verified reps update class events" on public.class_events
  for update to anon, authenticated
  using (public.class_space_is_verified_rep(faculty, course, year, semester))
  with check (created_by = auth.jwt() ->> 'sub' and public.class_space_is_verified_rep(faculty, course, year, semester));
create policy "Verified reps remove class events" on public.class_events
  for delete to anon, authenticated
  using (public.class_space_is_verified_rep(faculty, course, year, semester));

create table public.class_announcements (
  id uuid primary key default gen_random_uuid(),
  faculty text not null,
  course text not null,
  year smallint not null check (year between 1 and 6),
  semester smallint not null check (semester between 1 and 3),
  title text not null check (length(trim(title)) between 2 and 120),
  message text not null check (length(trim(message)) between 2 and 1500),
  is_pinned boolean not null default false,
  expires_at timestamptz,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index class_announcements_cohort_date_idx on public.class_announcements (faculty, course, year, semester, is_pinned desc, created_at desc);
alter table public.class_announcements enable row level security;
grant select, insert, update, delete on public.class_announcements to anon, authenticated;

create policy "Students read their class announcements" on public.class_announcements
  for select to anon, authenticated
  using (public.class_space_is_member(faculty, course, year, semester));
create policy "Verified reps post class announcements" on public.class_announcements
  for insert to anon, authenticated
  with check (created_by = auth.jwt() ->> 'sub' and public.class_space_is_verified_rep(faculty, course, year, semester));
create policy "Verified reps update class announcements" on public.class_announcements
  for update to anon, authenticated
  using (public.class_space_is_verified_rep(faculty, course, year, semester))
  with check (created_by = auth.jwt() ->> 'sub' and public.class_space_is_verified_rep(faculty, course, year, semester));
create policy "Verified reps remove class announcements" on public.class_announcements
  for delete to anon, authenticated
  using (public.class_space_is_verified_rep(faculty, course, year, semester));

comment on table public.class_schedule is 'Recurring weekly timetable entries for a faculty/course/year/semester cohort.';
comment on table public.class_events is 'Assignments, CATs, and exams for a class cohort.';
comment on table public.class_announcements is 'Class representative announcements visible to matching student cohorts.';
