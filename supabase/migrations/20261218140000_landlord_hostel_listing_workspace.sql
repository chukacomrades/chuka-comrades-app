-- Restore the landlord listing workflow for the current Supabase-backed PWA.
alter table public.hostel_rooms
  add column if not exists availability_status text not null default 'available',
  add column if not exists provided_items text not null default '';

create table if not exists public.hostel_room_media (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.hostel_rooms(id) on delete cascade,
  media_type text not null check (media_type in ('image','video')),
  storage_path text not null unique,
  created_at timestamptz not null default now()
);
alter table public.hostel_room_media enable row level security;
grant select,insert,delete on public.hostel_room_media to anon,authenticated;

drop policy if exists "Landlords read own room media" on public.hostel_room_media;
create policy "Landlords read own room media" on public.hostel_room_media for select to anon,authenticated
using (exists(select 1 from public.hostel_rooms r join public.hostel_listings h on h.id=r.hostel_id where r.id=room_id and h.landlord_user_id=auth.jwt()->>'sub'));
drop policy if exists "Approved landlords add media before checkout" on public.hostel_room_media;
create policy "Approved landlords add media before checkout" on public.hostel_room_media for insert to anon,authenticated
with check (exists(select 1 from public.hostel_rooms r join public.hostel_listings h on h.id=r.hostel_id join public.landlord_profiles l on l.user_id=h.landlord_user_id where r.id=room_id and h.landlord_user_id=auth.jwt()->>'sub' and h.listing_status='awaiting_payment' and l.verification_status='approved'));
drop policy if exists "Approved landlords remove media before checkout" on public.hostel_room_media;
create policy "Approved landlords remove media before checkout" on public.hostel_room_media for delete to anon,authenticated
using (exists(select 1 from public.hostel_rooms r join public.hostel_listings h on h.id=r.hostel_id where r.id=room_id and h.landlord_user_id=auth.jwt()->>'sub' and h.listing_status='awaiting_payment'));
drop policy if exists "Public reads approved room media metadata" on public.hostel_room_media;
create policy "Public reads approved room media metadata" on public.hostel_room_media for select to anon,authenticated
using (exists(select 1 from public.hostel_rooms r join public.hostel_listings h on h.id=r.hostel_id where r.id=room_id and h.listing_status='approved'));
drop policy if exists "Approved manager reviews hostel room media" on public.hostel_room_media;
create policy "Approved manager reviews hostel room media" on public.hostel_room_media for select to anon,authenticated
using (exists(select 1 from public.hostel_rooms r join public.hostel_listings h on h.id=r.hostel_id where r.id=room_id and h.listing_status in ('pending','rejected') and lower(coalesce(auth.jwt()->>'email',''))='barasasido@gmail.com' and coalesce(auth.jwt()->>'email_verified','false')='true'));

create or replace function public.enforce_hostel_room_media_limit()
returns trigger language plpgsql set search_path=public as $$
declare current_count integer;
begin
  perform 1 from public.hostel_rooms where id=new.room_id for update;
  select count(*) into current_count from public.hostel_room_media where room_id=new.room_id and media_type=new.media_type;
  if new.media_type='image' and current_count>=5 then raise exception 'A room can have at most five photos'; end if;
  if new.media_type='video' and current_count>=1 then raise exception 'A room can have at most one walkthrough video'; end if;
  return new;
end; $$;
drop trigger if exists hostel_room_media_limit on public.hostel_room_media;
create trigger hostel_room_media_limit before insert on public.hostel_room_media for each row execute function public.enforce_hostel_room_media_limit();

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('hostel-listings','hostel-listings',true,52428800,array['image/jpeg','image/png','image/webp','video/mp4','video/webm','video/quicktime'])
on conflict(id) do update set public=true,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
drop policy if exists "Public reads hostel listing media" on storage.objects;
create policy "Public reads hostel listing media" on storage.objects for select to anon,authenticated using(bucket_id='hostel-listings');
drop policy if exists "Verified landlords upload hostel listing media" on storage.objects;
create policy "Verified landlords upload hostel listing media" on storage.objects for insert to anon,authenticated with check (
  bucket_id='hostel-listings' and (storage.foldername(name))[1]=auth.jwt()->>'sub'
  and exists(select 1 from public.landlord_profiles l where l.user_id=auth.jwt()->>'sub' and l.verification_status='approved')
  and exists(select 1 from public.hostel_listings h where h.id::text=(storage.foldername(name))[2] and h.landlord_user_id=auth.jwt()->>'sub' and h.listing_status='awaiting_payment')
);
drop policy if exists "Verified landlords manage own hostel listing media" on storage.objects;
create policy "Verified landlords manage own hostel listing media" on storage.objects for delete to anon,authenticated using (
  bucket_id='hostel-listings' and (storage.foldername(name))[1]=auth.jwt()->>'sub'
  and exists(select 1 from public.hostel_listings h where h.id::text=(storage.foldername(name))[2] and h.landlord_user_id=auth.jwt()->>'sub' and h.listing_status='awaiting_payment')
);

create table if not exists public.hostel_listing_payments (
  id uuid primary key default gen_random_uuid(), hostel_id uuid not null references public.hostel_listings(id) on delete cascade,
  landlord_user_id text not null, amount_kes integer not null check(amount_kes>0), room_count integer not null check(room_count>0),
  reference text not null unique, status text not null default 'pending' check(status in ('pending','paid','failed')),
  paid_at timestamptz, created_at timestamptz not null default now()
);
alter table public.hostel_listing_payments
  add column if not exists authorization_url text,
  add column if not exists payment_provider text,
  add column if not exists provider_tracking_id text,
  add column if not exists billing_phone text;
alter table public.hostel_listing_payments enable row level security;
grant select on public.hostel_listing_payments to anon,authenticated;
drop policy if exists "Landlords read their listing fee payments" on public.hostel_listing_payments;
create policy "Landlords read their listing fee payments" on public.hostel_listing_payments for select to anon,authenticated using(landlord_user_id=auth.jwt()->>'sub');
create unique index if not exists one_open_hostel_listing_payment on public.hostel_listing_payments(hostel_id) where status='pending';

create table if not exists public.landlord_free_room_credits (
  landlord_user_id text primary key references public.landlord_profiles(user_id) on delete cascade,
  hostel_id uuid references public.hostel_listings(id) on delete set null,
  credited_hostel_name text,
  granted_at timestamptz not null default now()
);
alter table public.landlord_free_room_credits add column if not exists credited_hostel_name text;
alter table public.landlord_free_room_credits enable row level security;
grant select on public.landlord_free_room_credits to anon,authenticated;
drop policy if exists "Landlords read their free room credit" on public.landlord_free_room_credits;
create policy "Landlords read their free room credit" on public.landlord_free_room_credits for select to anon,authenticated using(landlord_user_id=auth.jwt()->>'sub');
drop policy if exists "Approved manager reads free room credits" on public.landlord_free_room_credits;
create policy "Approved manager reads free room credits" on public.landlord_free_room_credits for select to anon,authenticated using(lower(coalesce(auth.jwt()->>'email',''))='barasasido@gmail.com' and coalesce(auth.jwt()->>'email_verified','false')='true');

create or replace function public.landlord_free_room_status()
returns table(free_room_available boolean,credited_hostel_id uuid,credited_hostel_name text,granted_at timestamptz)
language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub';
begin
  if caller is null or not exists(select 1 from public.landlord_profiles where user_id=caller and verification_status='approved') then raise exception 'Approved landlord access required' using errcode='42501'; end if;
  return query select c.landlord_user_id is null,c.hostel_id,coalesce(h.name,c.credited_hostel_name),c.granted_at
  from (select caller as user_id) u left join public.landlord_free_room_credits c on c.landlord_user_id=u.user_id left join public.hostel_listings h on h.id=c.hostel_id;
end; $$;
revoke all on function public.landlord_free_room_status() from public,anon;
grant execute on function public.landlord_free_room_status() to authenticated;

create or replace function public.landlord_create_hostel_listing(p_listing jsonb,p_rooms jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub'; listing_id uuid; room jsonb; room_id uuid; created_rooms jsonb:='[]'::jsonb; room_count integer;
begin
  if caller is null or not exists(select 1 from public.landlord_profiles l where l.user_id=caller and l.verification_status='approved') then raise exception 'Only an approved landlord can create a hostel listing' using errcode='42501'; end if;
  if jsonb_typeof(p_listing)<>'object' or jsonb_typeof(p_rooms)<>'array' then raise exception 'Hostel and room details are required'; end if;
  room_count:=jsonb_array_length(p_rooms); if room_count<1 or room_count>300 then raise exception 'Add between 1 and 300 rooms'; end if;
  insert into public.hostel_listings(landlord_user_id,name,area,address,google_maps_url,nearby_landmark,walking_distance_minutes,house_rules,provided_items,rent_inclusions,listing_status)
  values(caller,nullif(trim(p_listing->>'name'),''),p_listing->>'area',nullif(trim(p_listing->>'address'),''),nullif(trim(p_listing->>'google_maps_url'),''),nullif(trim(p_listing->>'nearby_landmark'),''),nullif(p_listing->>'walking_distance_minutes','')::integer,coalesce(p_listing->>'house_rules',''),coalesce(p_listing->>'provided_items',''),coalesce(p_listing->>'rent_inclusions',''),'awaiting_payment') returning id into listing_id;
  if nullif(trim(p_listing->>'name'),'') is null then raise exception 'Enter the hostel name'; end if;
  for room in select value from jsonb_array_elements(p_rooms) loop
    insert into public.hostel_rooms(hostel_id,room_number,room_type,deposit_kes,rent_kes,rent_period,sharing_capacity,availability_status,provided_items)
    values(listing_id,upper(trim(room->>'room_number')),room->>'room_type',(room->>'deposit_kes')::integer,(room->>'rent_kes')::integer,room->>'rent_period',(room->>'sharing_capacity')::integer,coalesce(room->>'availability_status','available'),coalesce(nullif(trim(room->>'provided_items'),''),coalesce(p_listing->>'provided_items','')))
    returning id into room_id;
    created_rooms:=created_rooms||jsonb_build_array(jsonb_build_object('id',room_id,'room_number',upper(trim(room->>'room_number'))));
  end loop;
  return jsonb_build_object('listing_id',listing_id,'rooms',created_rooms);
end; $$;
revoke all on function public.landlord_create_hostel_listing(jsonb,jsonb) from public,anon;
grant execute on function public.landlord_create_hostel_listing(jsonb,jsonb) to authenticated;

-- The landlord inventory includes room-supplied items as well as the current occupancy.
drop function if exists public.landlord_room_inventory(text,text);
create function public.landlord_room_inventory(p_search text default '',p_availability text default 'all')
returns table(room_id uuid,hostel_id uuid,hostel_name text,room_number text,room_type text,rent_kes integer,rent_period text,deposit_kes integer,availability_status text,sharing_capacity integer,current_residents bigint,provided_items text)
language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub'; term text:=trim(coalesce(p_search,'')); status_filter text:=lower(trim(coalesce(p_availability,'all')));
begin
  if not exists(select 1 from public.landlord_profiles where user_id=caller and verification_status='approved') then raise exception 'Approved landlord access required' using errcode='42501'; end if;
  if status_filter not in ('all','available','reserved','occupied','unavailable','maintenance') then raise exception 'Unknown room status'; end if;
  return query select r.id,h.id,h.name,r.room_number,r.room_type,r.rent_kes,r.rent_period,r.deposit_kes,r.availability_status,r.sharing_capacity,
  (select count(*) from public.hostel_room_residents a where a.room_id=r.id and a.status='active'),coalesce(r.provided_items,'')
  from public.hostel_rooms r join public.hostel_listings h on h.id=r.hostel_id where h.landlord_user_id=caller and h.listing_status='approved'
  and (status_filter='all' or r.availability_status=status_filter)
  and (term='' or concat_ws(' ',h.name,h.area,r.room_number,r.room_type,r.provided_items) ilike '%'||term||'%')
  order by h.name,r.room_number limit 300;
end; $$;
revoke all on function public.landlord_room_inventory(text,text) from public;
grant execute on function public.landlord_room_inventory(text,text) to anon,authenticated;
