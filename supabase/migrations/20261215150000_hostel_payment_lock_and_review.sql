alter table public.hostel_listings
  add column if not exists listing_review_note text,
  add column if not exists listing_reviewed_at timestamptz,
  add column if not exists listing_reviewed_by text;

alter table public.hostel_listings drop constraint if exists hostel_listings_listing_status_check;
alter table public.hostel_listings add constraint hostel_listings_listing_status_check
  check (listing_status in ('awaiting_payment', 'payment_in_progress', 'pending', 'approved', 'rejected', 'hidden'));

drop policy if exists "Approved manager reviews paid hostel listings" on public.hostel_listings;
create policy "Approved manager reviews paid hostel listings"
  on public.hostel_listings for update to anon, authenticated
  using (listing_status = 'pending' and lower(coalesce(auth.jwt() ->> 'email', '')) = 'barasasido@gmail.com' and coalesce(auth.jwt() ->> 'email_verified', 'false') = 'true')
  with check (listing_status in ('approved', 'rejected', 'hidden') and lower(coalesce(auth.jwt() ->> 'email', '')) = 'barasasido@gmail.com' and coalesce(auth.jwt() ->> 'email_verified', 'false') = 'true');

create or replace function public.guard_hostel_listing_review()
returns trigger language plpgsql security invoker set search_path = public as $$
declare is_manager boolean := lower(coalesce(auth.jwt() ->> 'email', '')) = 'barasasido@gmail.com' and coalesce(auth.jwt() ->> 'email_verified', 'false') = 'true';
begin
  if auth.role() = 'service_role' then return new; end if;
  if is_manager then
    if old.listing_status <> 'pending' or new.listing_status not in ('approved', 'rejected', 'hidden') then raise exception 'Only paid pending listings may be reviewed'; end if;
    if (to_jsonb(new) - array['listing_status','listing_review_note','listing_reviewed_at','listing_reviewed_by','updated_at']) is distinct from (to_jsonb(old) - array['listing_status','listing_review_note','listing_reviewed_at','listing_reviewed_by','updated_at']) then raise exception 'Managers may only update hostel listing review details'; end if;
    if lower(coalesce(new.listing_reviewed_by,'')) is distinct from lower(auth.jwt() ->> 'email') or new.listing_reviewed_at is null then raise exception 'A verified manager and review timestamp are required'; end if;
    if new.listing_status = 'rejected' and coalesce(trim(new.listing_review_note),'') = '' then raise exception 'Add a reason when rejecting a hostel listing'; end if;
    return new;
  end if;
  if new.listing_status is distinct from old.listing_status and not (old.listing_status = 'awaiting_payment' and new.listing_status = 'awaiting_payment') then raise exception 'Only the accommodation manager can change listing status'; end if;
  return new;
end;
$$;
drop trigger if exists hostel_listing_review_guard on public.hostel_listings;
create trigger hostel_listing_review_guard before update on public.hostel_listings for each row execute function public.guard_hostel_listing_review();

drop policy if exists "Approved manager reviews hostel room media" on public.hostel_room_media;
create policy "Approved manager reviews hostel room media"
  on public.hostel_room_media for select to anon, authenticated
  using (exists (select 1 from public.hostel_rooms r join public.hostel_listings h on h.id = r.hostel_id where r.id = room_id and h.listing_status = 'pending' and lower(coalesce(auth.jwt() ->> 'email', '')) = 'barasasido@gmail.com' and coalesce(auth.jwt() ->> 'email_verified', 'false') = 'true'));

alter table public.hostel_listing_payments add column if not exists authorization_url text;
create unique index if not exists one_open_hostel_listing_payment on public.hostel_listing_payments(hostel_id) where status = 'pending';
