-- Keep old "Shared room" records readable, but only allow actual physical
-- room types on new listings. Sharing is represented by sharing_capacity.
alter table public.hostel_rooms drop constraint if exists hostel_rooms_room_type_check;
alter table public.hostel_rooms add constraint hostel_rooms_room_type_check
  check (room_type in ('Bedsitter','Single room','One-room','Two-bedroom','Shared room'));

alter table public.hostel_room_groups drop constraint if exists hostel_room_groups_room_type_check;
alter table public.hostel_room_groups add constraint hostel_room_groups_room_type_check
  check (room_type in ('Bedsitter','Single room','One-room','Two-bedroom','Shared room'));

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
    if canonical_type not in ('Bedsitter','Single room','One-room','Two-bedroom') then raise exception 'Choose a valid room type'; end if;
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
