-- Return a landlord's real one-time first-room credit and where it was applied.
alter table public.landlord_free_room_credits add column if not exists credited_hostel_name text;
update public.landlord_free_room_credits c set credited_hostel_name=h.name from public.hostel_listings h where h.id=c.hostel_id and c.credited_hostel_name is null;
alter table public.landlord_free_room_credits alter column hostel_id drop not null;
alter table public.landlord_free_room_credits drop constraint if exists landlord_free_room_credits_hostel_id_fkey;
alter table public.landlord_free_room_credits add constraint landlord_free_room_credits_hostel_id_fkey foreign key(hostel_id) references public.hostel_listings(id) on delete set null;
create or replace function public.landlord_free_room_status()
returns table(free_room_available boolean, credited_hostel_id uuid, credited_hostel_name text, granted_at timestamptz)
language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub';
begin
  if caller is null or not exists(select 1 from public.landlord_profiles where user_id=caller and verification_status='approved') then
    raise exception 'Approved landlord access required' using errcode='42501';
  end if;
  return query select (c.landlord_user_id is null),c.hostel_id,coalesce(h.name,c.credited_hostel_name),c.granted_at
    from (select caller as user_id) u
    left join public.landlord_free_room_credits c on c.landlord_user_id=u.user_id
    left join public.hostel_listings h on h.id=c.hostel_id;
end $$;
revoke all on function public.landlord_free_room_status() from public,anon;
grant execute on function public.landlord_free_room_status() to authenticated;

-- Let the verified landlord submit edited details back to the manager review queue.
create or replace function public.guard_hostel_listing_review()
returns trigger language plpgsql security invoker set search_path=public as $$
declare
  is_manager boolean:=lower(coalesce(auth.jwt()->>'email',''))='barasasido@gmail.com' and coalesce(auth.jwt()->>'email_verified','false')='true';
  is_owner boolean:=old.landlord_user_id=(auth.jwt()->>'sub') and new.landlord_user_id=old.landlord_user_id and exists(select 1 from public.landlord_profiles l where l.user_id=old.landlord_user_id and l.verification_status='approved');
begin
  if auth.role()='service_role' then return new; end if;
  if is_manager then
    if old.listing_status<>'pending' or new.listing_status not in ('approved','rejected','hidden') then raise exception 'Only pending hostel listings may be reviewed'; end if;
    if (to_jsonb(new)-array['listing_status','listing_review_note','listing_reviewed_at','listing_reviewed_by','updated_at']) is distinct from (to_jsonb(old)-array['listing_status','listing_review_note','listing_reviewed_at','listing_reviewed_by','updated_at']) then raise exception 'Managers may only update hostel listing review details'; end if;
    if lower(coalesce(new.listing_reviewed_by,'')) is distinct from lower(auth.jwt()->>'email') or new.listing_reviewed_at is null then raise exception 'A verified manager and review timestamp are required'; end if;
    if new.listing_status='rejected' and coalesce(trim(new.listing_review_note),'')='' then raise exception 'Add a reason when rejecting a hostel listing'; end if;
    return new;
  end if;
  if is_owner and old.listing_status in ('approved','pending') and new.listing_status='pending' then
    if (to_jsonb(new)-array['name','area','address','google_maps_url','nearby_landmark','walking_distance_minutes','house_rules','provided_items','rent_inclusions','listing_status','listing_review_note','listing_reviewed_at','listing_reviewed_by','updated_at']) is distinct from (to_jsonb(old)-array['name','area','address','google_maps_url','nearby_landmark','walking_distance_minutes','house_rules','provided_items','rent_inclusions','listing_status','listing_review_note','listing_reviewed_at','listing_reviewed_by','updated_at']) then raise exception 'Landlords cannot change listing ownership or payment fields'; end if;
    return new;
  end if;
  if new.listing_status is distinct from old.listing_status then raise exception 'Only the accommodation manager can change listing status'; end if;
  return new;
end $$;

create or replace function public.landlord_update_hostel(p_hostel_id uuid,p_details jsonb)
returns void language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub'; listing public.hostel_listings%rowtype;
begin
  select * into listing from public.hostel_listings where id=p_hostel_id for update;
  if not found or listing.landlord_user_id is distinct from caller or not exists(select 1 from public.landlord_profiles where user_id=caller and verification_status='approved') then raise exception 'You can only edit your own listing as an approved landlord' using errcode='42501'; end if;
  if listing.listing_status not in ('approved','pending') then raise exception 'Only pending or approved hostels can be edited'; end if;
  update public.hostel_listings set name=nullif(trim(p_details->>'name'),''),area=p_details->>'area',address=nullif(trim(p_details->>'address'),''),google_maps_url=nullif(trim(p_details->>'google_maps_url'),''),nearby_landmark=nullif(trim(p_details->>'nearby_landmark'),''),walking_distance_minutes=nullif(p_details->>'walking_distance_minutes','')::integer,house_rules=coalesce(p_details->>'house_rules',''),provided_items=coalesce(p_details->>'provided_items',''),rent_inclusions=coalesce(p_details->>'rent_inclusions',''),listing_status='pending',listing_review_note='Landlord updated listing details. Please review.',listing_reviewed_at=null,listing_reviewed_by=null,updated_at=now() where id=p_hostel_id;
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
  if listing_status not in ('approved','pending') then raise exception 'This hostel cannot be edited in its current status'; end if;
  if exists(select 1 from public.hostel_room_residents where room_id=p_room_id and status in ('invited','active')) or exists(select 1 from public.hostel_bookings where room_id=p_room_id and status in ('requested','awaiting_deposit','confirmed')) or exists(select 1 from public.hostel_room_charges where room_id=p_room_id and status<>'cancelled') then raise exception 'This room has student or payment records. End or resolve them before changing room details.'; end if;
  update public.hostel_rooms set room_number=upper(trim(p_details->>'room_number')),room_type=p_details->>'room_type',deposit_kes=(p_details->>'deposit_kes')::integer,rent_kes=(p_details->>'rent_kes')::integer,rent_period=p_details->>'rent_period',sharing_capacity=(p_details->>'sharing_capacity')::integer,availability_status=p_details->>'availability_status' where id=p_room_id;
  if listing_status='approved' then update public.hostel_listings set listing_status='pending',listing_review_note='Landlord updated room details. Please review.',listing_reviewed_at=null,listing_reviewed_by=null,updated_at=now() where id=room.hostel_id; end if;
end $$;
revoke all on function public.landlord_update_hostel_room(uuid,jsonb) from public,anon;
grant execute on function public.landlord_update_hostel_room(uuid,jsonb) to authenticated;

create or replace function public.landlord_delete_hostel_room(p_room_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub'; room public.hostel_rooms%rowtype; owner_id text; paths jsonb;
begin
  select * into room from public.hostel_rooms where id=p_room_id for update;
  if not found then raise exception 'Room not found'; end if;
  select landlord_user_id into owner_id from public.hostel_listings where id=room.hostel_id for update;
  if owner_id is distinct from caller or not exists(select 1 from public.landlord_profiles where user_id=caller and verification_status='approved') then raise exception 'Approved landlord access to this room is required' using errcode='42501'; end if;
  if exists(select 1 from public.hostel_room_residents where room_id=p_room_id) or exists(select 1 from public.hostel_bookings where room_id=p_room_id) or exists(select 1 from public.hostel_room_charges where room_id=p_room_id) then raise exception 'This room has student, booking, or payment history and cannot be deleted'; end if;
  select coalesce(jsonb_agg(storage_path),'[]'::jsonb) into paths from public.hostel_room_media where room_id=p_room_id;
  delete from public.hostel_rooms where id=p_room_id;
  return jsonb_build_object('storage_paths',paths);
end $$;
revoke all on function public.landlord_delete_hostel_room(uuid) from public,anon;
grant execute on function public.landlord_delete_hostel_room(uuid) to authenticated;

create or replace function public.landlord_delete_hostel(p_hostel_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub'; paths jsonb;
begin
  perform 1 from public.hostel_listings where id=p_hostel_id and landlord_user_id=caller for update;
  if not found or not exists(select 1 from public.landlord_profiles where user_id=caller and verification_status='approved') then raise exception 'Approved landlord access to this hostel is required' using errcode='42501'; end if;
  if exists(select 1 from public.hostel_room_residents a join public.hostel_rooms r on r.id=a.room_id where r.hostel_id=p_hostel_id) or exists(select 1 from public.hostel_bookings b join public.hostel_rooms r on r.id=b.room_id where r.hostel_id=p_hostel_id) or exists(select 1 from public.hostel_room_charges c join public.hostel_rooms r on r.id=c.room_id where r.hostel_id=p_hostel_id) or exists(select 1 from public.hostel_listing_payments where hostel_id=p_hostel_id and status='paid') then raise exception 'This hostel has student, booking, or paid history and cannot be deleted'; end if;
  select coalesce(jsonb_agg(m.storage_path),'[]'::jsonb) into paths from public.hostel_room_media m join public.hostel_rooms r on r.id=m.room_id where r.hostel_id=p_hostel_id;
  update public.landlord_free_room_credits c set credited_hostel_name=coalesce((select name from public.hostel_listings where id=p_hostel_id),c.credited_hostel_name) where c.hostel_id=p_hostel_id;
  delete from public.hostel_listings where id=p_hostel_id;
  return jsonb_build_object('storage_paths',paths);
end $$;
revoke all on function public.landlord_delete_hostel(uuid) from public,anon;
grant execute on function public.landlord_delete_hostel(uuid) to authenticated;

create policy "Verified landlords delete their own hostel media assets"
on storage.objects for delete to authenticated using (
  bucket_id='hostel-listings' and (storage.foldername(name))[1]=(auth.jwt()->>'sub')
  and exists(select 1 from public.landlord_profiles l where l.user_id=(auth.jwt()->>'sub') and l.verification_status='approved')
);
