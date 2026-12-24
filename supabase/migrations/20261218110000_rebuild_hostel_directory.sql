-- Restore the Supabase hostel directory tables if they were missing from the project.
create table if not exists public.hostel_listings (
 id uuid primary key default gen_random_uuid(), landlord_user_id text not null references public.landlord_profiles(user_id) on delete cascade,
 name text not null, area text not null check(area in ('Marine','Chuka Town','Mungoni','Slaughter','Lowlands')),
 address text, google_maps_url text, nearby_landmark text, walking_distance_minutes integer,
 house_rules text, provided_items text, rent_inclusions text,
 listing_status text not null default 'pending' check(listing_status in ('awaiting_payment','pending','approved','rejected','hidden')),
 listing_review_note text, listing_reviewed_at timestamptz, listing_reviewed_by text,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
alter table public.hostel_listings enable row level security;
grant select on public.hostel_listings to anon,authenticated;
drop policy if exists "Public can find approved hostels" on public.hostel_listings;
create policy "Public can find approved hostels" on public.hostel_listings for select to anon,authenticated using(listing_status='approved');
drop policy if exists "Landlords read their own hostels" on public.hostel_listings;
create policy "Landlords read their own hostels" on public.hostel_listings for select to anon,authenticated using(landlord_user_id=auth.jwt()->>'sub');

create table if not exists public.hostel_rooms (
 id uuid primary key default gen_random_uuid(), hostel_id uuid not null references public.hostel_listings(id) on delete cascade,
 room_number text not null, room_type text not null check(room_type in ('Bedsitter','Single room','One-room','Shared room')),
 deposit_kes integer not null default 0 check(deposit_kes>=0), rent_kes integer not null check(rent_kes>0),
 rent_period text not null check(rent_period in ('monthly','semester')), sharing_capacity integer not null default 1 check(sharing_capacity between 1 and 12),
 created_at timestamptz not null default now(), unique(hostel_id,room_number)
);
alter table public.hostel_rooms enable row level security;
grant select on public.hostel_rooms to anon,authenticated;
drop policy if exists "Public reads rooms in approved hostels" on public.hostel_rooms;
create policy "Public reads rooms in approved hostels" on public.hostel_rooms for select to anon,authenticated using(exists(select 1 from public.hostel_listings h where h.id=hostel_id and h.listing_status='approved'));
