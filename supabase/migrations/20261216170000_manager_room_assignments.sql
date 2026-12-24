create or replace function public.manager_room_assignments(search_text text default '')
returns table(
  assignment_id uuid,
  student_name text,
  registration_number text,
  student_phone text,
  student_whatsapp text,
  hostel_name text,
  area text,
  room_number text,
  assignment_status text,
  start_date date,
  landlord_name text,
  landlord_phone text
)
language plpgsql
security definer
set search_path = public
as $$
declare term text := trim(coalesce(search_text, ''));
begin
  if lower(coalesce(auth.jwt()->>'email','')) <> 'barasasido@gmail.com'
    or coalesce(auth.jwt()->>'email_verified','false') <> 'true' then
    raise exception 'Verified accommodation manager access required' using errcode='42501';
  end if;

  return query
  select a.id, s.full_name, s.registration_number, s.phone, s.whatsapp,
    h.name, h.area, r.room_number, a.status, a.start_date,
    coalesce(l.full_name, 'Landlord'), l.phone
  from public.hostel_room_residents a
  join public.student_profiles s on s.user_id = a.student_user_id
  join public.hostel_rooms r on r.id = a.room_id
  join public.hostel_listings h on h.id = r.hostel_id
  left join public.landlord_profiles l on l.user_id = h.landlord_user_id
  where a.status in ('active','invited')
    and (term = '' or concat_ws(' ', s.full_name, s.registration_number, s.phone, s.whatsapp,
      h.name, h.area, r.room_number, a.status, l.full_name, l.phone) ilike '%' || term || '%')
  order by case when a.status = 'invited' then 0 else 1 end, h.name, r.room_number, s.full_name
  limit 500;
end;
$$;

revoke all on function public.manager_room_assignments(text) from public, anon;
grant execute on function public.manager_room_assignments(text) to authenticated;
