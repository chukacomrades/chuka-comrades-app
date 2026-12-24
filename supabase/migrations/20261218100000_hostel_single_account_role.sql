-- Recover the hostel profile tables if the linked project was reset. IF NOT EXISTS
-- keeps existing Chuka Comrades accounts and accommodation records intact.
create table if not exists public.student_profiles (
  user_id text primary key,
  full_name text not null,
  registration_number text not null unique,
  faculty text not null,
  course text not null,
  year_of_study smallint not null check (year_of_study between 1 and 6),
  semester smallint not null check (semester in (1,2)),
  phone text not null,
  whatsapp text not null,
  subscription_plan text not null default 'monthly' check (subscription_plan in ('monthly','semester')),
  student_id_front_path text not null,
  student_id_back_path text not null,
  rules_accepted_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.student_profiles enable row level security;
grant select,insert,update on public.student_profiles to anon,authenticated;
drop policy if exists "Students read their own profile" on public.student_profiles;
create policy "Students read their own profile" on public.student_profiles for select to anon,authenticated using(user_id=auth.jwt()->>'sub');
drop policy if exists "Students create their own profile" on public.student_profiles;
create policy "Students create their own profile" on public.student_profiles for insert to anon,authenticated with check(user_id=auth.jwt()->>'sub');
drop policy if exists "Students update their own profile" on public.student_profiles;
create policy "Students update their own profile" on public.student_profiles for update to anon,authenticated using(user_id=auth.jwt()->>'sub') with check(user_id=auth.jwt()->>'sub');

create table if not exists public.landlord_profiles (
  user_id text primary key,
  full_name text not null,
  phone text not null,
  whatsapp text not null,
  selfie_path text not null,
  id_front_path text not null,
  id_back_path text not null,
  ownership_proof_path text not null,
  verification_status text not null default 'pending' check(verification_status in ('pending','approved','rejected')),
  terms_accepted_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.landlord_profiles enable row level security;
grant select,insert,update on public.landlord_profiles to anon,authenticated;
drop policy if exists "Landlords read their own profile" on public.landlord_profiles;
create policy "Landlords read their own profile" on public.landlord_profiles for select to anon,authenticated using(user_id=auth.jwt()->>'sub');
drop policy if exists "Landlords create their own profile" on public.landlord_profiles;
create policy "Landlords create their own profile" on public.landlord_profiles for insert to anon,authenticated with check(user_id=auth.jwt()->>'sub');
drop policy if exists "Landlords update their own profile" on public.landlord_profiles;
create policy "Landlords update their own profile" on public.landlord_profiles for update to anon,authenticated using(user_id=auth.jwt()->>'sub') with check(user_id=auth.jwt()->>'sub');
create or replace function public.hostel_guard_landlord_review_status()
returns trigger language plpgsql security invoker set search_path=public as $$
begin
  if auth.role()<>'service_role' then
    if tg_op='INSERT' and new.verification_status<>'pending' then raise exception 'Landlord applications must start pending review'; end if;
    if tg_op='UPDATE' and new.verification_status is distinct from old.verification_status then raise exception 'Only the accommodation manager can change landlord review status'; end if;
  end if;
  return new;
end $$;
drop trigger if exists hostel_landlord_review_guard on public.landlord_profiles;
create trigger hostel_landlord_review_guard before insert or update on public.landlord_profiles for each row execute function public.hostel_guard_landlord_review_status();

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values
 ('student-verification','student-verification',false,10485760,array['image/jpeg','image/png','image/webp','application/pdf']),
 ('landlord-verification','landlord-verification',false,20971520,array['image/jpeg','image/png','image/webp','application/pdf'])
on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
drop policy if exists "Students upload their own ID documents" on storage.objects;
create policy "Students upload their own ID documents" on storage.objects for insert to anon,authenticated with check(bucket_id='student-verification' and (storage.foldername(name))[1]=auth.jwt()->>'sub');
drop policy if exists "Landlords upload their own verification documents" on storage.objects;
create policy "Landlords upload their own verification documents" on storage.objects for insert to anon,authenticated with check(bucket_id='landlord-verification' and (storage.foldername(name))[1]=auth.jwt()->>'sub');

create table if not exists public.hostel_account_roles (
  user_id text primary key,
  account_role text not null check (account_role in ('student','landlord')),
  created_at timestamptz not null default now()
);
alter table public.hostel_account_roles enable row level security;
revoke all on public.hostel_account_roles from public, anon, authenticated;
grant select on public.hostel_account_roles to anon, authenticated;
drop policy if exists "Users read their hostel account role" on public.hostel_account_roles;
create policy "Users read their hostel account role" on public.hostel_account_roles
  for select to anon, authenticated using (user_id = auth.jwt() ->> 'sub');

insert into public.hostel_account_roles(user_id,account_role)
select s.user_id,'student' from public.student_profiles s
where not exists(select 1 from public.landlord_profiles l where l.user_id=s.user_id)
on conflict(user_id) do nothing;
insert into public.hostel_account_roles(user_id,account_role)
select l.user_id,'landlord' from public.landlord_profiles l
where not exists(select 1 from public.student_profiles s where s.user_id=l.user_id)
on conflict(user_id) do nothing;

create table if not exists public.student_subscription_access (
  user_id text primary key references public.student_profiles(user_id) on delete cascade,
  trial_ends_at timestamptz not null,
  paid_until timestamptz,
  paid_plan text check(paid_plan in ('monthly','semester')),
  updated_at timestamptz not null default now()
);
alter table public.student_subscription_access enable row level security;
grant select on public.student_subscription_access to anon,authenticated;
drop policy if exists "Students read their own subscription access" on public.student_subscription_access;
create policy "Students read their own subscription access" on public.student_subscription_access for select to anon,authenticated using(user_id=auth.jwt()->>'sub');
insert into public.student_subscription_access(user_id,trial_ends_at)
select user_id,created_at+interval '7 days' from public.student_profiles on conflict(user_id) do nothing;
create or replace function public.initialize_hostel_student_trial()
returns trigger language plpgsql security definer set search_path=public as $$
begin
  insert into public.student_subscription_access(user_id,trial_ends_at) values(new.user_id,new.created_at+interval '7 days') on conflict(user_id) do nothing;
  return new;
end $$;
drop trigger if exists initialize_hostel_student_trial on public.student_profiles;
create trigger initialize_hostel_student_trial after insert on public.student_profiles for each row execute function public.initialize_hostel_student_trial();
create or replace function public.student_subscription_status()
returns table(trial_ends_at timestamptz,paid_until timestamptz,has_access boolean,access_type text,selected_plan text)
language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub';
begin
  if caller is null then raise exception 'Student sign-in required' using errcode='42501'; end if;
  insert into public.student_subscription_access(user_id,trial_ends_at)
    select s.user_id,s.created_at+interval '7 days' from public.student_profiles s where s.user_id=caller on conflict(user_id) do nothing;
  return query select a.trial_ends_at,a.paid_until,(a.trial_ends_at>now() or a.paid_until>now()),
    case when a.paid_until>now() then 'paid' when a.trial_ends_at>now() then 'trial' else 'expired' end,
    coalesce(a.paid_plan,s.subscription_plan)
    from public.student_subscription_access a join public.student_profiles s on s.user_id=a.user_id where a.user_id=caller;
end $$;
revoke all on function public.student_subscription_status() from public;
grant execute on function public.student_subscription_status() to anon,authenticated;

create or replace function public.hostel_claim_account_role(p_role text)
returns text language plpgsql security definer set search_path = public as $$
declare caller text:=auth.jwt()->>'sub'; saved text;
begin
  if caller is null then raise exception 'Sign in first' using errcode='42501'; end if;
  if p_role not in ('student','landlord') then raise exception 'Choose Student or Landlord'; end if;
  select account_role into saved from public.hostel_account_roles where user_id=caller;
  if saved is not null then
    if saved<>p_role then raise exception 'This account is registered as a %; one Chuka account can have one hostel role.',saved using errcode='42501'; end if;
    return saved;
  end if;
  if p_role='student' and exists(select 1 from public.landlord_profiles where user_id=caller) then raise exception 'This account already has a landlord profile' using errcode='42501'; end if;
  if p_role='landlord' and exists(select 1 from public.student_profiles where user_id=caller) then raise exception 'This account already has a student profile' using errcode='42501'; end if;
  insert into public.hostel_account_roles(user_id,account_role) values(caller,p_role);
  return p_role;
end $$;
revoke all on function public.hostel_claim_account_role(text) from public;
grant execute on function public.hostel_claim_account_role(text) to anon,authenticated;

create or replace function public.hostel_enforce_account_role()
returns trigger language plpgsql security definer set search_path=public as $$
declare expected text; caller text:=auth.jwt()->>'sub';
begin
  expected:=case when tg_table_name='student_profiles' then 'student' else 'landlord' end;
  if new.user_id is distinct from caller then raise exception 'Profile must belong to the signed-in account' using errcode='42501'; end if;
  if not exists(select 1 from public.hostel_account_roles r where r.user_id=caller and r.account_role=expected) then raise exception 'Register this account as a % first',expected using errcode='42501'; end if;
  return new;
end $$;
drop trigger if exists hostel_student_role_guard on public.student_profiles;
create trigger hostel_student_role_guard before insert or update on public.student_profiles for each row execute function public.hostel_enforce_account_role();
drop trigger if exists hostel_landlord_role_guard on public.landlord_profiles;
create trigger hostel_landlord_role_guard before insert or update on public.landlord_profiles for each row execute function public.hostel_enforce_account_role();
