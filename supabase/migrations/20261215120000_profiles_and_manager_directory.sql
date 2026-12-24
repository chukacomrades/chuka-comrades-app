create table if not exists public.user_profiles (
  user_id text primary key,
  email text not null,
  display_name text not null,
  avatar_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.guard_user_profile_identity()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if new.user_id is distinct from (auth.jwt() ->> 'sub')
     or lower(new.email) is distinct from lower(auth.jwt() ->> 'email') then
    raise exception 'Profile user and email must match the signed-in account';
  end if;
  return new;
end;
$$;

drop trigger if exists user_profile_identity_guard on public.user_profiles;
create trigger user_profile_identity_guard
  before insert or update on public.user_profiles
  for each row execute function public.guard_user_profile_identity();

alter table public.user_profiles enable row level security;

create policy "Users read their own profile settings"
  on public.user_profiles for select to anon, authenticated
  using (user_id = (auth.jwt() ->> 'sub'));

create policy "Users create their own profile settings"
  on public.user_profiles for insert to anon, authenticated
  with check (user_id = (auth.jwt() ->> 'sub'));

create policy "Users update their own profile settings"
  on public.user_profiles for update to anon, authenticated
  using (user_id = (auth.jwt() ->> 'sub'))
  with check (user_id = (auth.jwt() ->> 'sub'));

create policy "Approved manager reads profile display settings"
  on public.user_profiles for select to anon, authenticated
  using (
    lower(coalesce(auth.jwt() ->> 'email', '')) = 'barasasido@gmail.com'
    and coalesce(auth.jwt() ->> 'email_verified', 'false') = 'true'
  );

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'user-avatars', 'user-avatars', true, 5242880,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
on conflict (id) do update set
  public = true,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "Anyone can view profile avatars"
  on storage.objects for select to anon, authenticated
  using (bucket_id = 'user-avatars');

create policy "Users upload their own profile avatar"
  on storage.objects for insert to anon, authenticated
  with check (
    bucket_id = 'user-avatars'
    and (storage.foldername(name))[1] = (auth.jwt() ->> 'sub')
  );

create policy "Users update their own profile avatar"
  on storage.objects for update to anon, authenticated
  using (
    bucket_id = 'user-avatars'
    and (storage.foldername(name))[1] = (auth.jwt() ->> 'sub')
  )
  with check (
    bucket_id = 'user-avatars'
    and (storage.foldername(name))[1] = (auth.jwt() ->> 'sub')
  );

create policy "Users remove their own profile avatar"
  on storage.objects for delete to anon, authenticated
  using (
    bucket_id = 'user-avatars'
    and (storage.foldername(name))[1] = (auth.jwt() ->> 'sub')
  );

-- Minimal listing directory so the manager search can include hostel records.
create table if not exists public.hostel_listings (
  id uuid primary key default gen_random_uuid(),
  landlord_user_id text not null references public.landlord_profiles(user_id) on delete cascade,
  name text not null,
  area text not null check (area in ('Marine', 'Chuka Town', 'Mungoni', 'Slaughter', 'Lowlands')),
  address text,
  google_maps_url text,
  listing_status text not null default 'pending'
    check (listing_status in ('pending', 'approved', 'rejected', 'hidden')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.hostel_listings enable row level security;

create policy "Public can find approved hostels"
  on public.hostel_listings for select to anon, authenticated
  using (listing_status = 'approved');

create policy "Landlords read their own hostels"
  on public.hostel_listings for select to anon, authenticated
  using (landlord_user_id = (auth.jwt() ->> 'sub'));

create policy "Approved manager reads all hostels"
  on public.hostel_listings for select to anon, authenticated
  using (
    lower(coalesce(auth.jwt() ->> 'email', '')) = 'barasasido@gmail.com'
    and coalesce(auth.jwt() ->> 'email_verified', 'false') = 'true'
  );

create or replace function public.manager_directory_search(search_text text, entity_filter text default 'all')
returns table (
  entity_type text,
  entity_id text,
  display_name text,
  email text,
  identifier text,
  summary text,
  phone text,
  whatsapp text,
  status text,
  area text,
  google_maps_url text,
  avatar_path text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  search_term text := trim(coalesce(search_text, ''));
  filter_type text := lower(trim(coalesce(entity_filter, 'all')));
begin
  if lower(coalesce(auth.jwt() ->> 'email', '')) <> 'barasasido@gmail.com'
     or coalesce(auth.jwt() ->> 'email_verified', 'false') <> 'true' then
    raise exception 'Accommodation manager access required' using errcode = '42501';
  end if;
  if length(search_term) < 2 then
    raise exception 'Enter at least two characters to search';
  end if;
  if filter_type not in ('all', 'student', 'landlord', 'hostel') then
    raise exception 'Unknown directory category';
  end if;

  return query
  with matches as (
    select 'student'::text as result_type, s.user_id::text as result_id,
      s.full_name::text as result_name, p.email::text as result_email, s.registration_number::text as result_identifier,
      concat_ws(' · ', s.faculty, s.course, 'Year ' || s.year_of_study, 'Semester ' || s.semester)::text as result_summary,
      s.phone::text as result_phone, s.whatsapp::text as result_whatsapp, null::text as result_status,
      null::text as result_area, null::text as result_map, p.avatar_path::text as result_avatar
    from public.student_profiles s
    left join public.user_profiles p on p.user_id = s.user_id
    where filter_type in ('all', 'student')
      and concat_ws(' ', s.full_name, p.email, s.registration_number, s.faculty, s.course, s.phone, s.whatsapp) ilike '%' || search_term || '%'

    union all

    select 'landlord'::text, l.user_id::text, l.full_name::text, p.email::text, null::text,
      'Landlord profile'::text, l.phone::text, l.whatsapp::text, l.verification_status::text,
      null::text, null::text, p.avatar_path::text
    from public.landlord_profiles l
    left join public.user_profiles p on p.user_id = l.user_id
    where filter_type in ('all', 'landlord')
      and concat_ws(' ', l.full_name, p.email, l.phone, l.whatsapp, l.verification_status) ilike '%' || search_term || '%'

    union all

    select 'hostel'::text, h.id::text, h.name::text, p.email::text, h.id::text,
      coalesce(h.address, h.area)::text, l.phone::text, l.whatsapp::text, h.listing_status::text,
      h.area::text, h.google_maps_url::text, p.avatar_path::text
    from public.hostel_listings h
    join public.landlord_profiles l on l.user_id = h.landlord_user_id
    left join public.user_profiles p on p.user_id = l.user_id
    where filter_type in ('all', 'hostel')
      and concat_ws(' ', h.name, h.area, h.address, h.google_maps_url, l.full_name) ilike '%' || search_term || '%'
  )
  select m.result_type, m.result_id, m.result_name, m.result_email, m.result_identifier, m.result_summary,
    m.result_phone, m.result_whatsapp, m.result_status, m.result_area, m.result_map, m.result_avatar
  from matches m
  order by m.result_name
  limit 100;
end;
$$;

revoke all on function public.manager_directory_search(text, text) from public;
grant execute on function public.manager_directory_search(text, text) to anon, authenticated;
