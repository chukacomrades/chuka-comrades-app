-- A hostel owns at most one shared listing group for each room type.
-- Individual hostel_rooms remain the source of truth for room numbers,
-- availability, bookings, residents and payment tracking.
create table if not exists public.hostel_room_groups (
  id uuid primary key default gen_random_uuid(),
  hostel_id uuid not null references public.hostel_listings(id) on delete cascade,
  room_type text not null check (room_type in ('Bedsitter','Single room','One-room','Shared room')),
  rent_kes integer not null check (rent_kes > 0),
  rent_period text not null check (rent_period in ('monthly','semester')),
  deposit_kes integer not null default 0 check (deposit_kes >= 0),
  sharing_capacity integer not null default 1 check (sharing_capacity between 1 and 12),
  provided_items text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(hostel_id, room_type),
  unique(id, hostel_id)
);

alter table public.hostel_rooms add column if not exists room_group_id uuid;
alter table public.hostel_rooms drop constraint if exists hostel_rooms_room_group_id_fkey;
alter table public.hostel_rooms add constraint hostel_rooms_room_group_id_fkey
  foreign key (room_group_id) references public.hostel_room_groups(id) on delete set null;
create index if not exists hostel_rooms_group_id_idx on public.hostel_rooms(room_group_id);

create table if not exists public.hostel_room_group_media (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.hostel_room_groups(id) on delete cascade,
  media_type text not null check (media_type in ('image','video')),
  storage_path text not null unique,
  created_at timestamptz not null default now()
);

-- Carry forward older room-by-room listings without merging groups whose
-- rent, deposit, capacity or supplied items differ.
insert into public.hostel_room_groups(hostel_id,room_type,rent_kes,rent_period,deposit_kes,sharing_capacity,provided_items)
select r.hostel_id,r.room_type,min(r.rent_kes),min(r.rent_period),min(r.deposit_kes),min(r.sharing_capacity),min(coalesce(r.provided_items,''))
from public.hostel_rooms r where r.room_group_id is null
group by r.hostel_id,r.room_type
having count(distinct jsonb_build_array(r.rent_kes,r.rent_period,r.deposit_kes,r.sharing_capacity,coalesce(r.provided_items,'')))=1
on conflict(hostel_id,room_type) do nothing;

update public.hostel_rooms r set room_group_id=g.id
from public.hostel_room_groups g
where r.hostel_id=g.hostel_id and r.room_type=g.room_type and r.room_group_id is null
  and r.rent_kes=g.rent_kes and r.rent_period=g.rent_period and r.deposit_kes=g.deposit_kes
  and r.sharing_capacity=g.sharing_capacity and coalesce(r.provided_items,'')=g.provided_items;

alter table public.hostel_room_groups enable row level security;
alter table public.hostel_room_group_media enable row level security;
grant select on public.hostel_room_groups, public.hostel_room_group_media to anon, authenticated;
grant insert, update, delete on public.hostel_room_groups, public.hostel_room_group_media to authenticated;

drop policy if exists "Public reads room groups for approved hostels" on public.hostel_room_groups;
create policy "Public reads room groups for approved hostels" on public.hostel_room_groups for select to anon, authenticated
  using (exists(select 1 from public.hostel_listings h where h.id=hostel_id and h.listing_status='approved'));
drop policy if exists "Landlords read own room groups" on public.hostel_room_groups;
create policy "Landlords read own room groups" on public.hostel_room_groups for select to authenticated
  using (exists(select 1 from public.hostel_listings h where h.id=hostel_id and h.landlord_user_id=auth.jwt()->>'sub'));
drop policy if exists "Landlords manage own pending room groups" on public.hostel_room_groups;
create policy "Landlords manage own pending room groups" on public.hostel_room_groups for all to authenticated
  using (exists(select 1 from public.hostel_listings h where h.id=hostel_id and h.landlord_user_id=auth.jwt()->>'sub' and h.listing_status in ('awaiting_payment','approved')))
  with check (exists(select 1 from public.hostel_listings h where h.id=hostel_id and h.landlord_user_id=auth.jwt()->>'sub' and h.listing_status in ('awaiting_payment','approved')));

drop policy if exists "Public reads room group media for approved hostels" on public.hostel_room_group_media;
create policy "Public reads room group media for approved hostels" on public.hostel_room_group_media for select to anon, authenticated
  using (exists(select 1 from public.hostel_room_groups g join public.hostel_listings h on h.id=g.hostel_id where g.id=group_id and h.listing_status='approved'));
drop policy if exists "Landlords read own room group media" on public.hostel_room_group_media;
create policy "Landlords read own room group media" on public.hostel_room_group_media for select to authenticated
  using (exists(select 1 from public.hostel_room_groups g join public.hostel_listings h on h.id=g.hostel_id where g.id=group_id and h.landlord_user_id=auth.jwt()->>'sub'));
drop policy if exists "Landlords manage room group media before review" on public.hostel_room_group_media;
create policy "Landlords manage room group media before review" on public.hostel_room_group_media for all to authenticated
  using (exists(select 1 from public.hostel_room_groups g join public.hostel_listings h on h.id=g.hostel_id where g.id=group_id and h.landlord_user_id=auth.jwt()->>'sub' and h.listing_status in ('awaiting_payment','approved')))
  with check (exists(select 1 from public.hostel_room_groups g join public.hostel_listings h on h.id=g.hostel_id where g.id=group_id and h.landlord_user_id=auth.jwt()->>'sub' and h.listing_status in ('awaiting_payment','approved')));
drop policy if exists "Manager reviews room group media" on public.hostel_room_group_media;
create policy "Manager reviews room group media" on public.hostel_room_group_media for select to authenticated
  using (exists(select 1 from public.hostel_room_groups g join public.hostel_listings h on h.id=g.hostel_id where g.id=group_id and h.listing_status in ('pending','rejected') and lower(coalesce(auth.jwt()->>'email',''))='barasasido@gmail.com' and coalesce(auth.jwt()->>'email_verified','false')='true'));

create or replace function public.enforce_hostel_room_group_media_limit()
returns trigger language plpgsql set search_path=public as $$
declare current_count integer;
begin
  perform 1 from public.hostel_room_groups where id=new.group_id for update;
  select count(*) into current_count from public.hostel_room_group_media where group_id=new.group_id and media_type=new.media_type;
  if new.media_type='image' and current_count>=5 then raise exception 'A room type can have at most five shared photos'; end if;
  if new.media_type='video' and current_count>=1 then raise exception 'A room type can have at most one shared walkthrough video'; end if;
  return new;
end; $$;
drop trigger if exists hostel_room_group_media_limit on public.hostel_room_group_media;
create trigger hostel_room_group_media_limit before insert on public.hostel_room_group_media for each row execute function public.enforce_hostel_room_group_media_limit();

with ranked_legacy_media as (
  select r.room_group_id as group_id,m.media_type,m.storage_path,m.created_at,
    row_number() over(partition by r.room_group_id,m.media_type order by m.created_at,m.id) as position
  from public.hostel_room_media m join public.hostel_rooms r on r.id=m.room_id
  where r.room_group_id is not null
)
insert into public.hostel_room_group_media(group_id,media_type,storage_path,created_at)
select group_id,media_type,storage_path,created_at from ranked_legacy_media
where (media_type='image' and position<=5) or (media_type='video' and position=1)
on conflict(storage_path) do nothing;

drop policy if exists "Landlords upload room group media" on storage.objects;
create policy "Landlords upload room group media" on storage.objects for insert to authenticated with check (
  bucket_id='hostel-listings' and (storage.foldername(name))[1]=auth.jwt()->>'sub'
  and exists(select 1 from public.hostel_listings h join public.landlord_profiles l on l.user_id=h.landlord_user_id where h.id::text=(storage.foldername(name))[2] and h.landlord_user_id=auth.jwt()->>'sub' and h.listing_status in ('awaiting_payment','approved') and l.verification_status='approved')
);
drop policy if exists "Landlords delete room group media" on storage.objects;
create policy "Landlords delete room group media" on storage.objects for delete to authenticated using (
  bucket_id='hostel-listings' and (storage.foldername(name))[1]=auth.jwt()->>'sub'
  and exists(select 1 from public.hostel_listings h where h.id::text=(storage.foldername(name))[2] and h.landlord_user_id=auth.jwt()->>'sub' and h.listing_status in ('awaiting_payment','approved'))
);

create or replace function public.landlord_create_hostel_listing_groups(p_listing jsonb,p_groups jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
  caller text:=auth.jwt()->>'sub'; listing_id uuid; group_row jsonb; room_row jsonb;
  group_id uuid; room_id uuid; created_groups jsonb:='[]'::jsonb; created_rooms jsonb;
  total_rooms integer:=0; group_rooms integer; canonical_type text; number text;
begin
  if caller is null or not exists(select 1 from public.landlord_profiles l where l.user_id=caller and l.verification_status='approved') then raise exception 'Only an approved landlord can create a hostel listing' using errcode='42501'; end if;
  if jsonb_typeof(p_listing)<>'object' or jsonb_typeof(p_groups)<>'array' or jsonb_array_length(p_groups)<1 or jsonb_array_length(p_groups)>4 then raise exception 'Add one or more room type groups'; end if;
  insert into public.hostel_listings(landlord_user_id,name,area,address,google_maps_url,nearby_landmark,walking_distance_minutes,house_rules,provided_items,rent_inclusions,listing_status)
  values(caller,nullif(trim(p_listing->>'name'),''),p_listing->>'area',nullif(trim(p_listing->>'address'),''),nullif(trim(p_listing->>'google_maps_url'),''),nullif(trim(p_listing->>'nearby_landmark'),''),nullif(p_listing->>'walking_distance_minutes','')::integer,coalesce(p_listing->>'house_rules',''),coalesce(p_listing->>'provided_items',''),coalesce(p_listing->>'rent_inclusions',''),'awaiting_payment') returning id into listing_id;
  if nullif(trim(p_listing->>'name'),'') is null then raise exception 'Enter the hostel name'; end if;
  for group_row in select value from jsonb_array_elements(p_groups) loop
    canonical_type:=group_row->>'room_type';
    if canonical_type not in ('Bedsitter','Single room','One-room','Shared room') then raise exception 'Choose a valid room type'; end if;
    if jsonb_typeof(group_row->'rooms')<>'array' or jsonb_array_length(group_row->'rooms')<1 then raise exception 'Each room type needs at least one room number'; end if;
    group_rooms:=jsonb_array_length(group_row->'rooms'); total_rooms:=total_rooms+group_rooms;
    if total_rooms>300 then raise exception 'A hostel can have at most 300 rooms'; end if;
    insert into public.hostel_room_groups(hostel_id,room_type,rent_kes,rent_period,deposit_kes,sharing_capacity,provided_items)
    values(listing_id,canonical_type,(group_row->>'rent_kes')::integer,group_row->>'rent_period',(group_row->>'deposit_kes')::integer,(group_row->>'sharing_capacity')::integer,coalesce(group_row->>'provided_items','')) returning id into group_id;
    created_rooms:='[]'::jsonb;
    for room_row in select value from jsonb_array_elements(group_row->'rooms') loop
      number:=upper(trim(room_row->>'room_number'));
      if number='' then raise exception 'Every room needs a room number'; end if;
      insert into public.hostel_rooms(hostel_id,room_group_id,room_number,room_type,deposit_kes,rent_kes,rent_period,sharing_capacity,availability_status,provided_items)
      values(listing_id,group_id,number,canonical_type,(group_row->>'deposit_kes')::integer,(group_row->>'rent_kes')::integer,group_row->>'rent_period',(group_row->>'sharing_capacity')::integer,coalesce(room_row->>'availability_status','available'),coalesce(group_row->>'provided_items','')) returning id into room_id;
      created_rooms:=created_rooms||jsonb_build_array(jsonb_build_object('id',room_id,'room_number',number));
    end loop;
    created_groups:=created_groups||jsonb_build_array(jsonb_build_object('id',group_id,'room_type',canonical_type,'rooms',created_rooms));
  end loop;
  return jsonb_build_object('listing_id',listing_id,'groups',created_groups,'rooms',(select coalesce(jsonb_agg(room_json),'[]'::jsonb) from jsonb_array_elements(created_groups) as grp(group_json) cross join lateral jsonb_array_elements(group_json->'rooms') as room_rows(room_json)));
end; $$;
revoke all on function public.landlord_create_hostel_listing_groups(jsonb,jsonb) from public,anon;
grant execute on function public.landlord_create_hostel_listing_groups(jsonb,jsonb) to authenticated;

create or replace function public.landlord_update_hostel_room_group(p_group_id uuid,p_details jsonb)
returns void language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub'; room_group public.hostel_room_groups%rowtype;
begin
  select g.* into room_group from public.hostel_room_groups g join public.hostel_listings h on h.id=g.hostel_id
    where g.id=p_group_id and h.landlord_user_id=caller and h.listing_status in ('approved','pending','awaiting_payment') for update of g;
  if not found then raise exception 'Room type group not found for this landlord' using errcode='42501'; end if;
  if exists(select 1 from public.hostel_rooms r where r.room_group_id=p_group_id and (
    exists(select 1 from public.hostel_room_residents x where x.room_id=r.id and x.status in ('invited','active'))
    or exists(select 1 from public.hostel_bookings x where x.room_id=r.id and x.status in ('requested','awaiting_deposit','confirmed'))
    or exists(select 1 from public.hostel_room_charges x where x.room_id=r.id and x.status<>'cancelled')
  )) then raise exception 'This room type has resident, booking, or payment records. Resolve them before changing shared prices or details.'; end if;
  update public.hostel_room_groups set rent_kes=(p_details->>'rent_kes')::integer,rent_period=p_details->>'rent_period',
    deposit_kes=(p_details->>'deposit_kes')::integer,sharing_capacity=(p_details->>'sharing_capacity')::integer,
    provided_items=coalesce(p_details->>'provided_items',''),updated_at=now() where id=p_group_id;
  update public.hostel_rooms set rent_kes=(p_details->>'rent_kes')::integer,rent_period=p_details->>'rent_period',
    deposit_kes=(p_details->>'deposit_kes')::integer,sharing_capacity=(p_details->>'sharing_capacity')::integer,
    provided_items=coalesce(p_details->>'provided_items','') where room_group_id=p_group_id;
  update public.hostel_listings set listing_status='pending',listing_review_note='Landlord updated room type details. Please review.',listing_reviewed_at=null,listing_reviewed_by=null,updated_at=now()
    where id=room_group.hostel_id and listing_status in ('approved','pending');
end; $$;
revoke all on function public.landlord_update_hostel_room_group(uuid,jsonb) from public,anon;
grant execute on function public.landlord_update_hostel_room_group(uuid,jsonb) to authenticated;

create or replace function public.landlord_delete_hostel_room(p_room_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub'; room public.hostel_rooms%rowtype; owner_id text; paths jsonb:='[]'::jsonb;
begin
  select * into room from public.hostel_rooms where id=p_room_id for update;
  if not found then raise exception 'Room not found'; end if;
  select landlord_user_id into owner_id from public.hostel_listings where id=room.hostel_id for update;
  if owner_id is distinct from caller or not exists(select 1 from public.landlord_profiles where user_id=caller and verification_status='approved') then raise exception 'Approved landlord access to this room is required' using errcode='42501'; end if;
  if exists(select 1 from public.hostel_room_residents where room_id=p_room_id) or exists(select 1 from public.hostel_bookings where room_id=p_room_id) or exists(select 1 from public.hostel_room_charges where room_id=p_room_id) then raise exception 'This room has student, booking, or payment history and cannot be deleted'; end if;
  if room.room_group_id is null then
    select coalesce(jsonb_agg(storage_path),'[]'::jsonb) into paths from public.hostel_room_media where room_id=p_room_id;
  elsif (select count(*) from public.hostel_rooms where room_group_id=room.room_group_id)=1 then
    select coalesce(jsonb_agg(media_path),'[]'::jsonb) into paths from (
      select m.storage_path as media_path from public.hostel_room_group_media m where m.group_id=room.room_group_id
      union all
      select m.storage_path from public.hostel_room_media m join public.hostel_rooms r on r.id=m.room_id where r.room_group_id=room.room_group_id
    ) final_group_media;
  end if;
  delete from public.hostel_rooms where id=p_room_id;
  if room.room_group_id is not null and not exists(select 1 from public.hostel_rooms where room_group_id=room.room_group_id) then
    delete from public.hostel_room_groups where id=room.room_group_id;
  end if;
  return jsonb_build_object('storage_paths',paths);
end $$;
revoke all on function public.landlord_delete_hostel_room(uuid) from public,anon;
grant execute on function public.landlord_delete_hostel_room(uuid) to authenticated;

create or replace function public.landlord_delete_hostel(p_hostel_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub'; paths jsonb:='[]'::jsonb;
begin
  perform 1 from public.hostel_listings where id=p_hostel_id and landlord_user_id=caller for update;
  if not found or not exists(select 1 from public.landlord_profiles where user_id=caller and verification_status='approved') then raise exception 'Approved landlord access to this hostel is required' using errcode='42501'; end if;
  if exists(select 1 from public.hostel_room_residents a join public.hostel_rooms r on r.id=a.room_id where r.hostel_id=p_hostel_id) or exists(select 1 from public.hostel_bookings b join public.hostel_rooms r on r.id=b.room_id where r.hostel_id=p_hostel_id) or exists(select 1 from public.hostel_room_charges c join public.hostel_rooms r on r.id=c.room_id where r.hostel_id=p_hostel_id) or exists(select 1 from public.hostel_listing_payments where hostel_id=p_hostel_id and status='paid') then raise exception 'This hostel has student, booking, or paid history and cannot be deleted'; end if;
  select coalesce(jsonb_agg(all_media.storage_path),'[]'::jsonb) into paths from (
    select m.storage_path from public.hostel_room_media m join public.hostel_rooms r on r.id=m.room_id where r.hostel_id=p_hostel_id
    union all
    select m.storage_path from public.hostel_room_group_media m join public.hostel_room_groups g on g.id=m.group_id where g.hostel_id=p_hostel_id
  ) all_media;
  update public.landlord_free_room_credits c set credited_hostel_name=coalesce((select name from public.hostel_listings where id=p_hostel_id),c.credited_hostel_name) where c.hostel_id=p_hostel_id;
  delete from public.hostel_listings where id=p_hostel_id;
  return jsonb_build_object('storage_paths',paths);
end $$;
revoke all on function public.landlord_delete_hostel(uuid) from public,anon;
grant execute on function public.landlord_delete_hostel(uuid) to authenticated;
