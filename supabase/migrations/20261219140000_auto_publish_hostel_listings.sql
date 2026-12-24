-- Publish listings automatically after the free-room entitlement or listing fee is confirmed.
-- Keep manager review for landlord identity and ownership documents, not hostel listings.

create or replace function public.guard_hostel_listing_review()
returns trigger language plpgsql security invoker set search_path=public as $$
declare
  is_manager boolean := lower(coalesce(auth.jwt()->>'email',''))='barasasido@gmail.com'
    and coalesce(auth.jwt()->>'email_verified','false')='true';
  is_owner boolean := old.landlord_user_id=(auth.jwt()->>'sub')
    and new.landlord_user_id=old.landlord_user_id
    and exists(select 1 from public.landlord_profiles l where l.user_id=old.landlord_user_id and l.verification_status='approved');
  editable_columns text[] := array['name','area','address','google_maps_url','nearby_landmark','walking_distance_minutes','house_rules','provided_items','rent_inclusions','updated_at'];
begin
  if auth.role()='service_role' or current_user in ('postgres','supabase_admin') then return new; end if;
  if is_manager then
    if old.listing_status<>'pending' or new.listing_status not in ('approved','rejected','hidden') then raise exception 'Only pending hostel listings may be reviewed'; end if;
    if (to_jsonb(new)-array['listing_status','listing_review_note','listing_reviewed_at','listing_reviewed_by','updated_at']) is distinct from (to_jsonb(old)-array['listing_status','listing_review_note','listing_reviewed_at','listing_reviewed_by','updated_at']) then raise exception 'Managers may only update hostel listing review details'; end if;
    if lower(coalesce(new.listing_reviewed_by,'')) is distinct from lower(auth.jwt()->>'email') or new.listing_reviewed_at is null then raise exception 'A verified manager and review timestamp are required'; end if;
    if new.listing_status='rejected' and coalesce(trim(new.listing_review_note),'')='' then raise exception 'Add a reason when rejecting a hostel listing'; end if;
    return new;
  end if;
  if is_owner and old.listing_status in ('approved','pending') and new.listing_status=old.listing_status then
    if (to_jsonb(new)-editable_columns) is distinct from (to_jsonb(old)-editable_columns) then raise exception 'Landlords may edit listing details only; review and payment fields are protected'; end if;
    return new;
  end if;
  if new.listing_status is distinct from old.listing_status then raise exception 'Only the accommodation manager or payment service can change listing status'; end if;
  return new;
end $$;

-- Older listings marked pending were already submitted after the free entitlement
-- or confirmed checkout; publish them as part of the approval-free transition.
update public.hostel_listings set listing_status='approved',listing_review_note=null,listing_reviewed_at=null,listing_reviewed_by=null,updated_at=now()
where listing_status='pending';

create or replace function public.landlord_update_hostel(p_hostel_id uuid,p_details jsonb)
returns void language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub'; listing public.hostel_listings%rowtype;
begin
  select * into listing from public.hostel_listings where id=p_hostel_id for update;
  if not found or listing.landlord_user_id is distinct from caller or not exists(select 1 from public.landlord_profiles where user_id=caller and verification_status='approved') then raise exception 'You can only edit your own listing as an approved landlord' using errcode='42501'; end if;
  if listing.listing_status not in ('approved','pending','awaiting_payment') then raise exception 'This hostel cannot be edited in its current status'; end if;
  if listing.listing_status='awaiting_payment' and exists(select 1 from public.hostel_listing_payments where hostel_id=p_hostel_id and status in ('pending','paid')) then raise exception 'This listing has an active or completed payment attempt. Continue payment or contact support before editing.'; end if;
  update public.hostel_listings set name=nullif(trim(p_details->>'name'),''),area=p_details->>'area',address=nullif(trim(p_details->>'address'),''),google_maps_url=nullif(trim(p_details->>'google_maps_url'),''),nearby_landmark=nullif(trim(p_details->>'nearby_landmark'),''),walking_distance_minutes=nullif(p_details->>'walking_distance_minutes','')::integer,house_rules=coalesce(p_details->>'house_rules',''),provided_items=coalesce(p_details->>'provided_items',''),rent_inclusions=coalesce(p_details->>'rent_inclusions',''),updated_at=now() where id=p_hostel_id;
end $$;
revoke all on function public.landlord_update_hostel(uuid,jsonb) from public,anon;
grant execute on function public.landlord_update_hostel(uuid,jsonb) to authenticated;

create or replace function public.landlord_update_hostel_room(p_room_id uuid,p_details jsonb)
returns void language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub'; room public.hostel_rooms%rowtype; owner_id text; listing_status text;
begin
  select * into room from public.hostel_rooms where id=p_room_id for update;
  if not found then raise exception 'Room not found'; end if;
  select h.landlord_user_id,h.listing_status into owner_id,listing_status from public.hostel_listings h where h.id=room.hostel_id for update;
  if owner_id is distinct from caller or not exists(select 1 from public.landlord_profiles where user_id=caller and verification_status='approved') then raise exception 'Approved landlord access to this room is required' using errcode='42501'; end if;
  if listing_status not in ('approved','pending','awaiting_payment') then raise exception 'This hostel cannot be edited in its current status'; end if;
  if listing_status='awaiting_payment' and exists(select 1 from public.hostel_listing_payments where hostel_id=room.hostel_id and status in ('pending','paid')) then raise exception 'This listing has an active or completed payment attempt. Continue payment or contact support before editing.'; end if;
  if exists(select 1 from public.hostel_room_residents where room_id=p_room_id and status in ('invited','active')) or exists(select 1 from public.hostel_bookings where room_id=p_room_id and status in ('requested','awaiting_deposit','confirmed')) or exists(select 1 from public.hostel_room_charges where room_id=p_room_id and status<>'cancelled') then raise exception 'This room has student or payment records. End or resolve them before changing room details.'; end if;
  update public.hostel_rooms set room_number=upper(trim(p_details->>'room_number')),room_type=p_details->>'room_type',deposit_kes=(p_details->>'deposit_kes')::integer,rent_kes=(p_details->>'rent_kes')::integer,rent_period=p_details->>'rent_period',sharing_capacity=(p_details->>'sharing_capacity')::integer,availability_status=p_details->>'availability_status' where id=p_room_id;
end $$;
revoke all on function public.landlord_update_hostel_room(uuid,jsonb) from public,anon;
grant execute on function public.landlord_update_hostel_room(uuid,jsonb) to authenticated;

create or replace function public.landlord_update_hostel_room_group(p_group_id uuid,p_details jsonb)
returns void language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub'; room_group public.hostel_room_groups%rowtype;
begin
  select g.* into room_group from public.hostel_room_groups g join public.hostel_listings h on h.id=g.hostel_id where g.id=p_group_id and h.landlord_user_id=caller and h.listing_status in ('approved','pending','awaiting_payment') for update of g;
  if not found then raise exception 'Room type group not found for this landlord' using errcode='42501'; end if;
  if not exists(select 1 from public.landlord_profiles where user_id=caller and verification_status='approved') then raise exception 'Approved landlord access is required' using errcode='42501'; end if;
  if exists(select 1 from public.hostel_rooms r where r.room_group_id=p_group_id and (exists(select 1 from public.hostel_room_residents x where x.room_id=r.id and x.status in ('invited','active')) or exists(select 1 from public.hostel_bookings x where x.room_id=r.id and x.status in ('requested','awaiting_deposit','confirmed')) or exists(select 1 from public.hostel_room_charges x where x.room_id=r.id and x.status<>'cancelled'))) then raise exception 'This room type has resident, booking, or payment records. Resolve them before changing shared prices or details.'; end if;
  update public.hostel_room_groups set rent_kes=(p_details->>'rent_kes')::integer,rent_period=p_details->>'rent_period',deposit_kes=(p_details->>'deposit_kes')::integer,sharing_capacity=(p_details->>'sharing_capacity')::integer,provided_items=coalesce(p_details->>'provided_items',''),updated_at=now() where id=p_group_id;
  update public.hostel_rooms set rent_kes=(p_details->>'rent_kes')::integer,rent_period=p_details->>'rent_period',deposit_kes=(p_details->>'deposit_kes')::integer,sharing_capacity=(p_details->>'sharing_capacity')::integer,provided_items=coalesce(p_details->>'provided_items','') where room_group_id=p_group_id;
end $$;
revoke all on function public.landlord_update_hostel_room_group(uuid,jsonb) from public,anon;
grant execute on function public.landlord_update_hostel_room_group(uuid,jsonb) to authenticated;
