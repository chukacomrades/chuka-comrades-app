create or replace function public.admin_room_inventory(p_search text default '',p_availability text default 'all')
returns table(
  room_id uuid,hostel_id uuid,hostel_name text,listing_status text,area text,landlord_name text,
  room_number text,room_type text,rent_kes integer,rent_period text,deposit_kes integer,
  sharing_capacity integer,availability_status text,resident_count bigint,
  resident_names text,registration_numbers text,rent_due_kes bigint,rent_status text
)
language plpgsql security definer set search_path=public as $$
declare term text:=trim(coalesce(p_search,''));
begin
  if lower(coalesce(auth.jwt()->>'email',''))<>'sidenywafula30@gmail.com'
    or coalesce(auth.jwt()->>'email_verified','false')<>'true' then
    raise exception 'Verified admin access required' using errcode='42501';
  end if;
  if p_availability not in ('all','available','reserved','occupied','unavailable','maintenance') then
    raise exception 'Choose a valid room status';
  end if;
  return query
  select r.id,h.id,h.name,h.listing_status,h.area,coalesce(l.full_name,'Landlord'),
    r.room_number,r.room_type,r.rent_kes,r.rent_period,r.deposit_kes,r.sharing_capacity,
    r.availability_status,coalesce(o.resident_count,0),coalesce(o.resident_names,''),
    coalesce(o.registration_numbers,''),coalesce(b.rent_due,0),
    case when coalesce(o.resident_count,0)=0 then 'vacant'
      when coalesce(b.rent_due,0)>0 then 'rent due' else 'up to date' end
  from public.hostel_rooms r
  join public.hostel_listings h on h.id=r.hostel_id
  left join public.landlord_profiles l on l.user_id=h.landlord_user_id
  left join lateral (
    select count(*)::bigint as resident_count,
      string_agg(s.full_name,' · ' order by s.full_name) as resident_names,
      string_agg(s.registration_number,' · ' order by s.full_name) as registration_numbers
    from public.hostel_room_residents a
    join public.student_profiles s on s.user_id=a.student_user_id
    where a.room_id=r.id and a.status in ('active','invited')
  ) o on true
  left join lateral (
    select sum(greatest(c.amount_kes-c.amount_paid_kes,0))::bigint as rent_due
    from public.hostel_room_charges c
    where c.room_id=r.id and c.charge_type='rent' and c.status<>'cancelled'
  ) b on true
  where (p_availability='all' or r.availability_status=p_availability)
    and (term='' or concat_ws(' ',h.name,h.area,h.listing_status,l.full_name,r.room_number,r.room_type,r.availability_status,o.resident_names,o.registration_numbers) ilike '%'||term||'%')
  order by h.name,r.room_number
  limit 1000;
end $$;
revoke all on function public.admin_room_inventory(text,text) from public,anon;
grant execute on function public.admin_room_inventory(text,text) to authenticated;
