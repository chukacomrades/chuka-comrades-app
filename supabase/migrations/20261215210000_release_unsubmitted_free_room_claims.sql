-- Earlier versions assigned the lifetime credit to the oldest hostel row,
-- including drafts that never completed submission because RLS rejected them.
-- A credit is consumed only after a free listing reaches manager review, or
-- reserved for a paid checkout that has a payment record.
delete from public.landlord_free_room_credits c
using public.hostel_listings h
where h.id=c.hostel_id
  and h.listing_status='awaiting_payment'
  and not exists (
    select 1 from public.hostel_listing_payments p
    where p.hostel_id=h.id and p.status in ('pending','paid')
  );
