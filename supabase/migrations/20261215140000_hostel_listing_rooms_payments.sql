alter table public.hostel_listings
  add column if not exists nearby_landmark text,
  add column if not exists walking_distance_minutes integer check (walking_distance_minutes between 1 and 240),
  add column if not exists house_rules text,
  add column if not exists provided_items text,
  add column if not exists rent_inclusions text,
  add column if not exists listing_review_note text,
  add column if not exists listing_reviewed_at timestamptz,
  add column if not exists listing_reviewed_by text;

alter table public.hostel_listings drop constraint if exists hostel_listings_listing_status_check;
alter table public.hostel_listings add constraint hostel_listings_listing_status_check
  check (listing_status in ('awaiting_payment', 'pending', 'approved', 'rejected', 'hidden'));
create policy "Approved landlords create their hostel listings"
  on public.hostel_listings for insert to anon, authenticated
  with check (landlord_user_id = (auth.jwt() ->> 'sub') and listing_status = 'awaiting_payment' and exists (select 1 from public.landlord_profiles l where l.user_id = (auth.jwt() ->> 'sub') and l.verification_status = 'approved'));
create policy "Approved landlords update own unpaid listings"
  on public.hostel_listings for update to anon, authenticated
  using (landlord_user_id = (auth.jwt() ->> 'sub') and listing_status = 'awaiting_payment' and exists (select 1 from public.landlord_profiles l where l.user_id = (auth.jwt() ->> 'sub') and l.verification_status = 'approved'))
  with check (landlord_user_id = (auth.jwt() ->> 'sub') and listing_status = 'awaiting_payment');
create policy "Approved manager reviews paid hostel listings"
  on public.hostel_listings for update to anon, authenticated
  using (listing_status = 'pending' and lower(coalesce(auth.jwt() ->> 'email', '')) = 'barasasido@gmail.com' and coalesce(auth.jwt() ->> 'email_verified', 'false') = 'true')
  with check (listing_status in ('approved', 'rejected', 'hidden') and lower(coalesce(auth.jwt() ->> 'email', '')) = 'barasasido@gmail.com' and coalesce(auth.jwt() ->> 'email_verified', 'false') = 'true');

create or replace function public.guard_hostel_listing_review()
returns trigger language plpgsql security invoker set search_path = public as $$
declare is_manager boolean := lower(coalesce(auth.jwt() ->> 'email', '')) = 'barasasido@gmail.com' and coalesce(auth.jwt() ->> 'email_verified', 'false') = 'true';
begin
  if auth.role() = 'service_role' then return new; end if;
  if is_manager then
    if old.listing_status <> 'pending' or new.listing_status not in ('approved', 'rejected', 'hidden') then raise exception 'Only paid pending listings may be reviewed'; end if;
    if (to_jsonb(new) - array['listing_status','listing_review_note','listing_reviewed_at','listing_reviewed_by','updated_at']) is distinct from (to_jsonb(old) - array['listing_status','listing_review_note','listing_reviewed_at','listing_reviewed_by','updated_at']) then raise exception 'Managers may only update hostel listing review details'; end if;
    if lower(coalesce(new.listing_reviewed_by,'')) is distinct from lower(auth.jwt() ->> 'email') or new.listing_reviewed_at is null then raise exception 'A verified manager and review timestamp are required'; end if;
    if new.listing_status = 'rejected' and coalesce(trim(new.listing_review_note),'') = '' then raise exception 'Add a reason when rejecting a hostel listing'; end if;
    return new;
  end if;
  if new.listing_status is distinct from old.listing_status and not (old.listing_status = 'awaiting_payment' and new.listing_status = 'awaiting_payment') then raise exception 'Only the accommodation manager can change listing status'; end if;
  return new;
end;
$$;
drop trigger if exists hostel_listing_review_guard on public.hostel_listings;
create trigger hostel_listing_review_guard before update on public.hostel_listings for each row execute function public.guard_hostel_listing_review();

create table if not exists public.hostel_rooms (
  id uuid primary key default gen_random_uuid(),
  hostel_id uuid not null references public.hostel_listings(id) on delete cascade,
  room_number text not null,
  room_type text not null check (room_type in ('Bedsitter', 'Single room', 'One-room', 'Shared room')),
  deposit_kes integer not null check (deposit_kes >= 0),
  rent_kes integer not null check (rent_kes > 0),
  rent_period text not null check (rent_period in ('monthly', 'semester')),
  sharing_capacity integer not null default 1 check (sharing_capacity between 1 and 12),
  created_at timestamptz not null default now(),
  unique (hostel_id, room_number)
);
create index if not exists hostel_rooms_hostel_id_idx on public.hostel_rooms(hostel_id);
alter table public.hostel_rooms enable row level security;

create policy "Landlords read own hostel rooms"
  on public.hostel_rooms for select to anon, authenticated
  using (exists (select 1 from public.hostel_listings h where h.id = hostel_id and h.landlord_user_id = (auth.jwt() ->> 'sub')));
create policy "Approved landlords add rooms before checkout"
  on public.hostel_rooms for insert to anon, authenticated
  with check (exists (select 1 from public.hostel_listings h join public.landlord_profiles l on l.user_id = h.landlord_user_id where h.id = hostel_id and h.landlord_user_id = (auth.jwt() ->> 'sub') and h.listing_status = 'awaiting_payment' and l.verification_status = 'approved'));
create policy "Approved landlords edit rooms before checkout"
  on public.hostel_rooms for update to anon, authenticated
  using (exists (select 1 from public.hostel_listings h where h.id = hostel_id and h.landlord_user_id = (auth.jwt() ->> 'sub') and h.listing_status = 'awaiting_payment'))
  with check (exists (select 1 from public.hostel_listings h where h.id = hostel_id and h.landlord_user_id = (auth.jwt() ->> 'sub') and h.listing_status = 'awaiting_payment'));
create policy "Approved landlords remove rooms before checkout"
  on public.hostel_rooms for delete to anon, authenticated
  using (exists (select 1 from public.hostel_listings h where h.id = hostel_id and h.landlord_user_id = (auth.jwt() ->> 'sub') and h.listing_status = 'awaiting_payment'));
create policy "Public reads rooms in approved hostels"
  on public.hostel_rooms for select to anon, authenticated
  using (exists (select 1 from public.hostel_listings h where h.id = hostel_id and h.listing_status = 'approved'));
create policy "Approved manager reads all hostel rooms"
  on public.hostel_rooms for select to anon, authenticated
  using (lower(coalesce(auth.jwt() ->> 'email', '')) = 'barasasido@gmail.com' and coalesce(auth.jwt() ->> 'email_verified', 'false') = 'true');

create table if not exists public.hostel_room_media (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.hostel_rooms(id) on delete cascade,
  media_type text not null check (media_type in ('image', 'video')),
  storage_path text not null unique,
  created_at timestamptz not null default now()
);
alter table public.hostel_room_media enable row level security;
create policy "Landlords read own room media"
  on public.hostel_room_media for select to anon, authenticated
  using (exists (select 1 from public.hostel_rooms r join public.hostel_listings h on h.id = r.hostel_id where r.id = room_id and h.landlord_user_id = (auth.jwt() ->> 'sub')));
create policy "Approved landlords add media before checkout"
  on public.hostel_room_media for insert to anon, authenticated
  with check (exists (select 1 from public.hostel_rooms r join public.hostel_listings h on h.id = r.hostel_id join public.landlord_profiles l on l.user_id = h.landlord_user_id where r.id = room_id and h.landlord_user_id = (auth.jwt() ->> 'sub') and h.listing_status = 'awaiting_payment' and l.verification_status = 'approved'));
create policy "Approved landlords remove media before checkout"
  on public.hostel_room_media for delete to anon, authenticated
  using (exists (select 1 from public.hostel_rooms r join public.hostel_listings h on h.id = r.hostel_id where r.id = room_id and h.landlord_user_id = (auth.jwt() ->> 'sub') and h.listing_status = 'awaiting_payment'));
create policy "Public reads approved room media metadata"
  on public.hostel_room_media for select to anon, authenticated
  using (exists (select 1 from public.hostel_rooms r join public.hostel_listings h on h.id = r.hostel_id where r.id = room_id and h.listing_status = 'approved'));
create policy "Approved manager reviews hostel room media"
  on public.hostel_room_media for select to anon, authenticated
  using (exists (select 1 from public.hostel_rooms r join public.hostel_listings h on h.id = r.hostel_id where r.id = room_id and h.listing_status = 'pending' and lower(coalesce(auth.jwt() ->> 'email', '')) = 'barasasido@gmail.com' and coalesce(auth.jwt() ->> 'email_verified', 'false') = 'true'));

create or replace function public.enforce_hostel_room_media_limit()
returns trigger language plpgsql set search_path = public as $$
declare current_count integer;
begin
  perform 1 from public.hostel_rooms where id = new.room_id for update;
  select count(*) into current_count from public.hostel_room_media where room_id = new.room_id and media_type = new.media_type;
  if new.media_type = 'image' and current_count >= 5 then raise exception 'A room can have at most five photos'; end if;
  if new.media_type = 'video' and current_count >= 1 then raise exception 'A room can have at most one walkthrough video'; end if;
  return new;
end;
$$;
drop trigger if exists hostel_room_media_limit on public.hostel_room_media;
create trigger hostel_room_media_limit before insert on public.hostel_room_media for each row execute function public.enforce_hostel_room_media_limit();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('hostel-listings', 'hostel-listings', true, 52428800, array['image/jpeg','image/png','image/webp','video/mp4','video/webm','video/quicktime'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
create policy "Public reads hostel listing media" on storage.objects for select to anon, authenticated using (bucket_id = 'hostel-listings');
create policy "Verified landlords upload hostel listing media" on storage.objects for insert to anon, authenticated with check (
  bucket_id = 'hostel-listings' and (storage.foldername(name))[1] = (auth.jwt() ->> 'sub') and
  exists (select 1 from public.landlord_profiles l where l.user_id = (auth.jwt() ->> 'sub') and l.verification_status = 'approved') and
  exists (select 1 from public.hostel_listings h where h.id::text = (storage.foldername(name))[2] and h.landlord_user_id = (auth.jwt() ->> 'sub') and h.listing_status = 'awaiting_payment')
);
create policy "Verified landlords manage own hostel listing media" on storage.objects for delete to anon, authenticated using (
  bucket_id = 'hostel-listings' and (storage.foldername(name))[1] = (auth.jwt() ->> 'sub') and
  exists (select 1 from public.hostel_listings h where h.id::text = (storage.foldername(name))[2] and h.landlord_user_id = (auth.jwt() ->> 'sub') and h.listing_status = 'awaiting_payment')
);

create table if not exists public.hostel_listing_payments (
  id uuid primary key default gen_random_uuid(),
  hostel_id uuid not null references public.hostel_listings(id) on delete cascade,
  landlord_user_id text not null,
  amount_kes integer not null check (amount_kes > 0),
  room_count integer not null check (room_count > 0),
  reference text not null unique,
  status text not null default 'pending' check (status in ('pending','paid','failed')),
  paid_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.hostel_listing_payments enable row level security;
create policy "Landlords read their listing fee payments" on public.hostel_listing_payments for select to anon, authenticated using (landlord_user_id = (auth.jwt() ->> 'sub'));
