-- Public directory cards need a landlord contact action. Expose contact numbers
-- only for explicitly requested, currently approved listings.
create or replace function public.public_hostel_landlord_contacts(p_hostel_ids uuid[])
returns table(hostel_id uuid, phone text, whatsapp text)
language sql
stable
security definer
set search_path = public
as $$
  select h.id, l.phone, l.whatsapp
  from public.hostel_listings h
  join public.landlord_profiles l on l.user_id = h.landlord_user_id
  where h.id = any(coalesce(p_hostel_ids, array[]::uuid[]))
    and h.listing_status = 'approved'
    and l.verification_status = 'approved'
$$;
revoke all on function public.public_hostel_landlord_contacts(uuid[]) from public;
grant execute on function public.public_hostel_landlord_contacts(uuid[]) to anon, authenticated;
