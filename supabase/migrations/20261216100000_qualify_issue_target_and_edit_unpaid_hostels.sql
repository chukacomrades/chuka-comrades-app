-- Qualify target in UPDATEs inside functions whose RETURNS TABLE also exposes
-- an output variable named target. This avoids PL/pgSQL variable/column ambiguity.
create or replace function public.student_issue_history()
returns table(issue_id uuid,room_id uuid,hostel_name text,room_number text,category text,title text,description text,target text,status text,created_at timestamptz,updated_at timestamptz)
language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub';
begin
  update public.hostel_issues as issue_row set status='escalated',updated_at=now()
    where issue_row.student_user_id=caller and issue_row.target='landlord'
      and issue_row.status in ('awaiting_landlord','awaiting_student')
      and issue_row.created_at<=now()-interval '7 days';
  return query select i.id,i.room_id,h.name,r.room_number,i.category,i.title,i.description,i.target,i.status,i.created_at,i.updated_at
    from public.hostel_issues i join public.hostel_rooms r on r.id=i.room_id
    join public.hostel_listings h on h.id=r.hostel_id where i.student_user_id=caller
    order by i.created_at desc limit 100;
end $$;

create or replace function public.landlord_issue_queue()
returns table(issue_id uuid,room_id uuid,hostel_name text,room_number text,student_name text,registration_number text,category text,title text,description text,target text,status text,created_at timestamptz)
language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub';
begin
  update public.hostel_issues as issue_row set status='escalated',updated_at=now()
    where issue_row.landlord_user_id=caller and issue_row.target='landlord'
      and issue_row.status in ('awaiting_landlord','awaiting_student')
      and issue_row.created_at<=now()-interval '7 days';
  return query select i.id,i.room_id,h.name,r.room_number,s.full_name,s.registration_number,i.category,i.title,i.description,i.target,i.status,i.created_at
    from public.hostel_issues i join public.hostel_rooms r on r.id=i.room_id
    join public.hostel_listings h on h.id=r.hostel_id
    join public.student_profiles s on s.user_id=i.student_user_id
    where i.landlord_user_id=caller and i.status in ('awaiting_landlord','awaiting_student','resolved','closed')
    order by i.created_at desc limit 200;
end $$;

create or replace function public.manager_issue_queue()
returns table(issue_id uuid,room_id uuid,hostel_name text,room_number text,student_name text,registration_number text,landlord_name text,category text,title text,description text,target text,status text,created_at timestamptz)
language plpgsql security definer set search_path=public as $$
begin
  if lower(coalesce(auth.jwt()->>'email',''))<>'barasasido@gmail.com' or coalesce(auth.jwt()->>'email_verified','false')<>'true' then raise exception 'Verified accommodation manager access required' using errcode='42501'; end if;
  update public.hostel_issues as issue_row set status='escalated',updated_at=now()
    where issue_row.target='landlord' and issue_row.status in ('awaiting_landlord','awaiting_student')
      and issue_row.created_at<=now()-interval '7 days';
  return query select i.id,i.room_id,h.name,r.room_number,s.full_name,s.registration_number,l.full_name,i.category,i.title,i.description,i.target,i.status,i.created_at
    from public.hostel_issues i join public.hostel_rooms r on r.id=i.room_id
    join public.hostel_listings h on h.id=r.hostel_id
    join public.student_profiles s on s.user_id=i.student_user_id
    join public.landlord_profiles l on l.user_id=i.landlord_user_id
    where i.target='officer' or i.status='escalated' order by i.created_at asc limit 300;
end $$;

-- Unpaid drafts can be corrected or removed. Never let an edit alter a listing
-- while a Paystack attempt is pending or after its fee has been paid.
create or replace function public.landlord_update_hostel(p_hostel_id uuid,p_details jsonb)
returns void language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub'; listing public.hostel_listings%rowtype;
begin
  select * into listing from public.hostel_listings where id=p_hostel_id for update;
  if not found or listing.landlord_user_id is distinct from caller or not exists(select 1 from public.landlord_profiles where user_id=caller and verification_status='approved') then raise exception 'You can only edit your own listing as an approved landlord' using errcode='42501'; end if;
  if listing.listing_status not in ('approved','pending','awaiting_payment') then raise exception 'This hostel cannot be edited in its current status'; end if;
  if listing.listing_status='awaiting_payment' and exists(select 1 from public.hostel_listing_payments where hostel_id=p_hostel_id and status in ('pending','paid')) then raise exception 'This listing has an active or completed payment attempt. Continue payment or contact support before editing.'; end if;
  update public.hostel_listings set name=nullif(trim(p_details->>'name'),''),area=p_details->>'area',address=nullif(trim(p_details->>'address'),''),google_maps_url=nullif(trim(p_details->>'google_maps_url'),''),nearby_landmark=nullif(trim(p_details->>'nearby_landmark'),''),walking_distance_minutes=nullif(p_details->>'walking_distance_minutes','')::integer,house_rules=coalesce(p_details->>'house_rules',''),provided_items=coalesce(p_details->>'provided_items',''),rent_inclusions=coalesce(p_details->>'rent_inclusions',''),listing_status=case when listing.listing_status='awaiting_payment' then 'awaiting_payment' else 'pending' end,listing_review_note=case when listing.listing_status='awaiting_payment' then listing.listing_review_note else 'Landlord updated listing details. Please review.' end,listing_reviewed_at=case when listing.listing_status='awaiting_payment' then listing.listing_reviewed_at else null end,listing_reviewed_by=case when listing.listing_status='awaiting_payment' then listing.listing_reviewed_by else null end,updated_at=now() where id=p_hostel_id;
end $$;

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
  if listing_status='approved' then update public.hostel_listings set listing_status='pending',listing_review_note='Landlord updated room details. Please review.',listing_reviewed_at=null,listing_reviewed_by=null,updated_at=now() where id=room.hostel_id; end if;
end $$;
