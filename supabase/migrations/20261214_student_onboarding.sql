create table if not exists public.student_profiles (
  user_id text primary key,
  full_name text not null,
  registration_number text not null unique,
  faculty text not null,
  course text not null,
  year_of_study smallint not null check (year_of_study between 1 and 6),
  semester smallint not null check (semester in (1, 2)),
  phone text not null,
  whatsapp text not null,
  subscription_plan text not null check (subscription_plan in ('monthly', 'semester')),
  student_id_front_path text not null,
  student_id_back_path text not null,
  rules_accepted_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.student_profiles enable row level security;

-- Firebase ID tokens without a custom role claim use PostgREST's anon role.
-- Row access remains bound to the verified Firebase subject in every policy.

create policy "Students read their own profile"
  on public.student_profiles for select to anon, authenticated
  using (user_id = auth.jwt() ->> 'sub');

create policy "Students create their own profile"
  on public.student_profiles for insert to anon, authenticated
  with check (user_id = auth.jwt() ->> 'sub');

create policy "Students update their own profile"
  on public.student_profiles for update to anon, authenticated
  using (user_id = auth.jwt() ->> 'sub')
  with check (user_id = auth.jwt() ->> 'sub');

create table if not exists public.student_verification_reviews (
  user_id text primary key references public.student_profiles(user_id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  reviewer_note text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.student_verification_reviews enable row level security;
-- No student policy is intentionally added. Admin/service access will be provided by the review workflow.

create or replace function public.create_pending_student_review()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.student_verification_reviews (user_id, status)
  values (new.user_id, 'pending')
  on conflict (user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists student_profile_pending_review on public.student_profiles;
create trigger student_profile_pending_review
  after insert on public.student_profiles
  for each row execute function public.create_pending_student_review();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'student-verification',
  'student-verification',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "Students upload their own ID documents"
  on storage.objects for insert to anon, authenticated
  with check (
    bucket_id = 'student-verification'
    and (storage.foldername(name))[1] = auth.jwt() ->> 'sub'
  );

create policy "Students read their own ID documents"
  on storage.objects for select to anon, authenticated
  using (
    bucket_id = 'student-verification'
    and (storage.foldername(name))[1] = auth.jwt() ->> 'sub'
  );

create policy "Students replace their own ID documents"
  on storage.objects for update to anon, authenticated
  using (
    bucket_id = 'student-verification'
    and (storage.foldername(name))[1] = auth.jwt() ->> 'sub'
  )
  with check (
    bucket_id = 'student-verification'
    and (storage.foldername(name))[1] = auth.jwt() ->> 'sub'
  );

create policy "Students remove their own incomplete ID uploads"
  on storage.objects for delete to anon, authenticated
  using (
    bucket_id = 'student-verification'
    and (storage.foldername(name))[1] = auth.jwt() ->> 'sub'
  );

