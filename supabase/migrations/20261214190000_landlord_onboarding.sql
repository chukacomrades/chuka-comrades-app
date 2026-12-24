create table if not exists public.landlord_profiles (
  user_id text primary key,
  full_name text not null,
  phone text not null,
  whatsapp text not null,
  selfie_path text not null,
  id_front_path text not null,
  id_back_path text not null,
  ownership_proof_path text not null,
  verification_status text not null default 'pending'
    check (verification_status in ('pending', 'approved', 'rejected')),
  terms_accepted_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.landlord_profiles enable row level security;

create policy "Landlords read their own profile"
  on public.landlord_profiles for select to anon, authenticated
  using (user_id = auth.jwt() ->> 'sub');

create policy "Landlords create their own profile"
  on public.landlord_profiles for insert to anon, authenticated
  with check (user_id = auth.jwt() ->> 'sub');

create policy "Landlords update their own profile"
  on public.landlord_profiles for update to anon, authenticated
  using (user_id = auth.jwt() ->> 'sub')
  with check (user_id = auth.jwt() ->> 'sub');

-- A landlord can edit contact details, but cannot approve their own documents.
create or replace function public.guard_landlord_verification_status()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if auth.role() <> 'service_role' then
    if tg_op = 'INSERT' and new.verification_status <> 'pending' then
      raise exception 'Landlord profiles must start pending review';
    end if;
    if tg_op = 'UPDATE' and new.verification_status is distinct from old.verification_status then
      raise exception 'Only an authorized reviewer can change landlord verification status';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists landlord_profile_verification_guard on public.landlord_profiles;
create trigger landlord_profile_verification_guard
  before insert or update on public.landlord_profiles
  for each row execute function public.guard_landlord_verification_status();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'landlord-verification',
  'landlord-verification',
  false,
  20971520,
  array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "Landlords upload their own verification documents"
  on storage.objects for insert to anon, authenticated
  with check (
    bucket_id = 'landlord-verification'
    and (storage.foldername(name))[1] = auth.jwt() ->> 'sub'
  );

create policy "Landlords read their own verification documents"
  on storage.objects for select to anon, authenticated
  using (
    bucket_id = 'landlord-verification'
    and (storage.foldername(name))[1] = auth.jwt() ->> 'sub'
  );

create policy "Landlords replace their own verification documents"
  on storage.objects for update to anon, authenticated
  using (
    bucket_id = 'landlord-verification'
    and (storage.foldername(name))[1] = auth.jwt() ->> 'sub'
  )
  with check (
    bucket_id = 'landlord-verification'
    and (storage.foldername(name))[1] = auth.jwt() ->> 'sub'
  );

create policy "Landlords remove their incomplete verification uploads"
  on storage.objects for delete to anon, authenticated
  using (
    bucket_id = 'landlord-verification'
    and (storage.foldername(name))[1] = auth.jwt() ->> 'sub'
  );
