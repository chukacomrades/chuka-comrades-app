create or replace function public.public_available_hostel_rooms(p_hostel_ids uuid[])
returns table(id uuid,hostel_id uuid,room_group_id uuid,room_number text,room_type text,deposit_kes integer,rent_kes integer,rent_period text,sharing_capacity integer,availability_status text,provided_items text)
language sql stable security definer set search_path=public as $$
 select r.id,r.hostel_id,r.room_group_id,r.room_number,r.room_type,r.deposit_kes,r.rent_kes,r.rent_period,r.sharing_capacity,r.availability_status,r.provided_items
 from public.hostel_rooms r join public.hostel_listings h on h.id=r.hostel_id
 where h.listing_status='approved' and h.id=any(coalesce(p_hostel_ids,array[]::uuid[]))
   and r.availability_status='available'
   and not exists(select 1 from public.hostel_bookings b where b.room_id=r.id and b.status='confirmed')
   and not exists(select 1 from public.hostel_room_residents a where a.room_id=r.id and a.status='active')
 order by h.name,r.room_number
$$;
revoke all on function public.public_available_hostel_rooms(uuid[]) from public;
grant execute on function public.public_available_hostel_rooms(uuid[]) to anon,authenticated;
