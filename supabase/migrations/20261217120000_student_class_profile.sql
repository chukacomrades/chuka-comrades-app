-- Students can keep their faculty, programme, study year and semester with
-- their profile. The class rep flag records a request only; it grants no role.
alter table public.profiles
  add column class_faculty text,
  add column class_course text,
  add column class_year smallint check (class_year between 1 and 6),
  add column class_semester smallint check (class_semester between 1 and 3),
  add column class_rep_requested boolean not null default false;

create index profiles_class_lookup_idx
  on public.profiles (class_faculty, class_course, class_year, class_semester);
