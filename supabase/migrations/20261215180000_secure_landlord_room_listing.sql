create or replace function public.landlord_create_hostel_listing(p_listing jsonb, p_rooms jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  caller text := auth.jwt() ->> 'sub';
  listing_id uuid;
  room jsonb;
  room_id uuid;
  created_rooms jsonb := '[]'::jsonb;
  room_count integer;
begin
  if caller is null or not exists (
    select 1 from public.landlord_profiles l
    where l.user_id = caller and l.verification_status = 'approved'
  ) then
    raise exception 'Only an approved landlord can create a hostel listing' using errcode = '42501';
  end if;
  if jsonb_typeof(p_listing) <> 'object' or jsonb_typeof(p_rooms) <> 'array' then
    raise exception 'Hostel and room details are required';
  end if;
  room_count := jsonb_array_length(p_rooms);
  if room_count < 1 or room_count > 300 then raise exception 'Add between 1 and 300 rooms'; end if;

  insert into public.hostel_listings (
    landlord_user_id, name, area, address, google_maps_url, nearby_landmark,
    walking_distance_minutes, house_rules, provided_items, rent_inclusions, listing_status
  ) values (
    caller,
    nullif(trim(p_listing->>'name'), ''),
    p_listing->>'area',
    nullif(trim(p_listing->>'address'), ''),
    nullif(trim(p_listing->>'google_maps_url'), ''),
    nullif(trim(p_listing->>'nearby_landmark'), ''),
    nullif(p_listing->>'walking_distance_minutes', '')::integer,
    coalesce(p_listing->>'house_rules', ''),
    coalesce(p_listing->>'provided_items', ''),
    coalesce(p_listing->>'rent_inclusions', ''),
    'awaiting_payment'
  ) returning id into listing_id;

  for room in select value from jsonb_array_elements(p_rooms) loop
    insert into public.hostel_rooms (
      hostel_id, room_number, room_type, deposit_kes, rent_kes, rent_period,
      sharing_capacity, availability_status
    ) values (
      listing_id,
      upper(trim(room->>'room_number')),
      room->>'room_type',
      (room->>'deposit_kes')::integer,
      (room->>'rent_kes')::integer,
      room->>'rent_period',
      (room->>'sharing_capacity')::integer,
      coalesce(room->>'availability_status', 'available')
    ) returning id into room_id;
    created_rooms := created_rooms || jsonb_build_array(jsonb_build_object('id', room_id, 'room_number', upper(trim(room->>'room_number'))));
  end loop;
  return jsonb_build_object('listing_id', listing_id, 'rooms', created_rooms);
end;
$$;

revoke all on function public.landlord_create_hostel_listing(jsonb, jsonb) from public, anon;
grant execute on function public.landlord_create_hostel_listing(jsonb, jsonb) to authenticated;
