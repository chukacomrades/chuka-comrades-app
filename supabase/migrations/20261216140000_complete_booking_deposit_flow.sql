create table if not exists public.hostel_booking_deposit_submissions (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.hostel_bookings(id) on delete restrict,
  student_user_id text not null references public.student_profiles(user_id) on delete restrict,
  amount_kes integer not null check (amount_kes > 0),
  payment_method text not null check (payment_method in ('mpesa','bank','cash')),
  payment_reference text,
  status text not null default 'pending' check (status in ('pending','confirmed','rejected','expired','cancelled')),
  landlord_note text,
  submitted_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by text
);

create unique index if not exists one_pending_or_confirmed_booking_deposit
  on public.hostel_booking_deposit_submissions(booking_id)
  where status in ('pending','confirmed');
create index if not exists hostel_booking_deposit_submissions_student_idx
  on public.hostel_booking_deposit_submissions(student_user_id,submitted_at desc);
alter table public.hostel_booking_deposit_submissions enable row level security;
drop policy if exists "Students read own booking deposit submissions" on public.hostel_booking_deposit_submissions;
create policy "Students read own booking deposit submissions"
  on public.hostel_booking_deposit_submissions for select to authenticated
  using (student_user_id = (auth.jwt()->>'sub'));
drop policy if exists "Landlords read booking deposit submissions for own rooms" on public.hostel_booking_deposit_submissions;
create policy "Landlords read booking deposit submissions for own rooms"
  on public.hostel_booking_deposit_submissions for select to authenticated
  using (exists (
    select 1 from public.hostel_bookings b
    join public.hostel_rooms r on r.id=b.room_id
    join public.hostel_listings h on h.id=r.hostel_id
    where b.id=booking_id and h.landlord_user_id=(auth.jwt()->>'sub')
  ));
drop policy if exists "Manager reads booking deposit submissions" on public.hostel_booking_deposit_submissions;
create policy "Manager reads booking deposit submissions"
  on public.hostel_booking_deposit_submissions for select to authenticated
  using (lower(coalesce(auth.jwt()->>'email',''))='barasasido@gmail.com' and coalesce(auth.jwt()->>'email_verified','false')='true');
grant select on public.hostel_booking_deposit_submissions to authenticated;

create or replace function public.expire_unpaid_room_bookings(p_student_user_id text default null,p_landlord_user_id text default null)
returns void language plpgsql security definer set search_path=public as $$
begin
  with expired as (
    update public.hostel_bookings b
    set status='expired',updated_at=now()
    from public.hostel_rooms r join public.hostel_listings h on h.id=r.hostel_id
    where b.room_id=r.id and b.status='awaiting_deposit' and b.reservation_expires_at<=now()
      and not exists(select 1 from public.hostel_booking_deposit_submissions pending where pending.booking_id=b.id and pending.status='pending' and pending.submitted_at>now()-interval '24 hours')
      and (p_student_user_id is null or b.student_user_id=p_student_user_id)
      and (p_landlord_user_id is null or h.landlord_user_id=p_landlord_user_id)
    returning b.id
  )
  update public.hostel_booking_deposit_submissions s
  set status='expired',landlord_note='The room reservation expired before the deposit was confirmed.',decided_at=now()
  from expired e where s.booking_id=e.id and s.status='pending';

  update public.hostel_rooms r set availability_status='available'
  where r.availability_status='reserved'
    and not exists(select 1 from public.hostel_bookings b where b.room_id=r.id and b.status in ('awaiting_deposit','confirmed'))
    and not exists(select 1 from public.hostel_room_residents a where a.room_id=r.id and a.status in ('invited','active'))
    and exists(select 1 from public.hostel_bookings b join public.hostel_rooms r2 on r2.id=b.room_id join public.hostel_listings h on h.id=r2.hostel_id
      where b.room_id=r.id and b.status='expired' and b.reservation_expires_at<=now()
        and (p_student_user_id is null or b.student_user_id=p_student_user_id)
        and (p_landlord_user_id is null or h.landlord_user_id=p_landlord_user_id));
end $$;
revoke all on function public.expire_unpaid_room_bookings(text,text) from public,anon,authenticated;

create or replace function public.student_room_booking_history()
returns table(id uuid,status text,occupants_count smallint,requested_start date,deposit_amount_kes integer,reservation_expires_at timestamptz,
  room_id uuid,room_number text,hostel_name text,area text,landlord_user_id text,
  mpesa_instructions text,bank_instructions text,cash_instructions text)
language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub';
begin
  if caller is null then raise exception 'Sign in to view your bookings' using errcode='42501'; end if;
  perform public.expire_unpaid_room_bookings(caller,null);
  return query
  select b.id,b.status,b.occupants_count,b.requested_start,b.deposit_amount_kes,
    coalesce((select pending.submitted_at+interval '24 hours' from public.hostel_booking_deposit_submissions pending where pending.booking_id=b.id and pending.status='pending' order by pending.submitted_at desc limit 1),b.reservation_expires_at),
    r.id,r.room_number,h.name,h.area,h.landlord_user_id,pi.mpesa_instructions,pi.bank_instructions,pi.cash_instructions
  from public.hostel_bookings b
  join public.hostel_rooms r on r.id=b.room_id
  join public.hostel_listings h on h.id=r.hostel_id
  left join public.landlord_payment_instructions pi on pi.landlord_user_id=h.landlord_user_id
  where b.student_user_id=caller
  order by b.created_at desc limit 100;
end $$;
revoke all on function public.student_room_booking_history() from public,anon;
grant execute on function public.student_room_booking_history() to authenticated;

create or replace function public.student_release_expired_room_reservations()
returns void language plpgsql security definer set search_path=public as $$
begin
  if auth.jwt()->>'sub' is null then raise exception 'Sign in to search available rooms' using errcode='42501'; end if;
  perform public.expire_unpaid_room_bookings(null,null);
end $$;
revoke all on function public.student_release_expired_room_reservations() from public,anon;
grant execute on function public.student_release_expired_room_reservations() to authenticated;

create or replace function public.student_submit_booking_deposit(p_booking_id uuid,p_method text,p_reference text default null)
returns uuid language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub'; booking public.hostel_bookings%rowtype; landlord_id text; instructions public.landlord_payment_instructions%rowtype; submission_id uuid;
begin
  if caller is null then raise exception 'Sign in to submit a deposit'; end if;
  perform public.expire_unpaid_room_bookings(caller,null);
  select b.* into booking from public.hostel_bookings b where b.id=p_booking_id and b.student_user_id=caller for update;
  if not found then raise exception 'This booking does not belong to your account'; end if;
  if booking.status<>'awaiting_deposit' or booking.reservation_expires_at<=now() then raise exception 'This reservation has expired or is no longer awaiting its deposit'; end if;
  if booking.deposit_amount_kes<1 then raise exception 'This booking does not require a deposit'; end if;
  if p_method not in ('mpesa','bank','cash') then raise exception 'Choose M-Pesa, bank transfer, or cash'; end if;
  if p_method in ('mpesa','bank') and nullif(trim(coalesce(p_reference,'')),'') is null then raise exception 'Enter the M-Pesa transaction code or bank transfer reference'; end if;
  select h.landlord_user_id into landlord_id from public.hostel_rooms r join public.hostel_listings h on h.id=r.hostel_id where r.id=booking.room_id;
  select * into instructions from public.landlord_payment_instructions where landlord_user_id=landlord_id;
  if (p_method='mpesa' and nullif(trim(instructions.mpesa_instructions),'') is null)
    or (p_method='bank' and nullif(trim(instructions.bank_instructions),'') is null)
    or (p_method='cash' and nullif(trim(instructions.cash_instructions),'') is null) then
    raise exception 'The landlord has not provided payment instructions for this method';
  end if;
  insert into public.hostel_booking_deposit_submissions(booking_id,student_user_id,amount_kes,payment_method,payment_reference)
    values(booking.id,caller,booking.deposit_amount_kes,p_method,nullif(trim(coalesce(p_reference,'')),'')) returning id into submission_id;
  return submission_id;
exception when unique_violation then
  raise exception 'A deposit payment is already awaiting landlord confirmation or has been confirmed';
end $$;
revoke all on function public.student_submit_booking_deposit(uuid,text,text) from public,anon;
grant execute on function public.student_submit_booking_deposit(uuid,text,text) to authenticated;

create or replace function public.landlord_booking_deposit_queue()
returns table(submission_id uuid,booking_id uuid,student_user_id text,student_name text,registration_number text,hostel_name text,room_number text,
  occupants_count smallint,deposit_amount_kes integer,payment_method text,payment_reference text,submitted_at timestamptz)
language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub';
begin
  if not exists(select 1 from public.landlord_profiles lp where lp.user_id=caller and lp.verification_status='approved') then raise exception 'Approved landlord access required' using errcode='42501'; end if;
  perform public.expire_unpaid_room_bookings(null,caller);
  return query select s.id,b.id,s.student_user_id,sp.full_name,sp.registration_number,h.name,r.room_number,b.occupants_count,b.deposit_amount_kes,s.payment_method,s.payment_reference,s.submitted_at
  from public.hostel_booking_deposit_submissions s
  join public.hostel_bookings b on b.id=s.booking_id
  join public.student_profiles sp on sp.user_id=s.student_user_id
  join public.hostel_rooms r on r.id=b.room_id
  join public.hostel_listings h on h.id=r.hostel_id
  where h.landlord_user_id=caller and s.status='pending' and b.status='awaiting_deposit'
  order by s.submitted_at limit 200;
end $$;
revoke all on function public.landlord_booking_deposit_queue() from public,anon;
grant execute on function public.landlord_booking_deposit_queue() to authenticated;

create or replace function public.confirm_room_booking_after_deposit(p_booking_id uuid,p_landlord_user_id text)
returns void language plpgsql security definer set search_path=public as $$
declare booking public.hostel_bookings%rowtype; room_row public.hostel_rooms%rowtype; owner_id text; deposit_payment public.hostel_booking_deposit_submissions%rowtype; charge_id uuid;
begin
  select b.* into booking from public.hostel_bookings b where b.id=p_booking_id for update;
  if not found or booking.status not in ('awaiting_deposit','requested') then raise exception 'This booking cannot be confirmed'; end if;
  select r.* into room_row from public.hostel_rooms r where r.id=booking.room_id for update;
  select h.landlord_user_id into owner_id from public.hostel_listings h where h.id=room_row.hostel_id;
  if owner_id is distinct from p_landlord_user_id then raise exception 'Only the room landlord can confirm this booking'; end if;
  if exists(select 1 from public.hostel_room_residents a where a.room_id=room_row.id and a.status in ('invited','active')) then raise exception 'The room already has a current resident assignment'; end if;
  if exists(select 1 from public.hostel_booking_members m where m.booking_id=booking.id) then
    if exists(select 1 from public.hostel_booking_members m where m.booking_id=booking.id and m.status<>'accepted') then raise exception 'Every student in the group must accept before the room can be confirmed'; end if;
    insert into public.hostel_room_residents(room_id,student_user_id,assigned_by,status,start_date)
      select room_row.id,m.student_user_id,owner_id,'active',booking.requested_start from public.hostel_booking_members m where m.booking_id=booking.id and m.status='accepted';
  else
    insert into public.hostel_room_residents(room_id,student_user_id,assigned_by,status,start_date)
      values(room_row.id,booking.student_user_id,owner_id,'active',booking.requested_start);
  end if;
  if booking.deposit_amount_kes>0 then
    select s.* into deposit_payment from public.hostel_booking_deposit_submissions s
      where s.booking_id=booking.id and s.status='confirmed' order by s.decided_at desc limit 1;
    if not found then raise exception 'A confirmed deposit record is required before assigning this room'; end if;
    insert into public.hostel_room_charges(room_id,student_user_id,charge_type,period_label,amount_kes,amount_paid_kes,due_date,status,created_by)
      values(room_row.id,booking.student_user_id,'deposit','Booking deposit · '||substr(booking.id::text,1,8),booking.deposit_amount_kes,booking.deposit_amount_kes,booking.requested_start,'paid',owner_id)
      returning id into charge_id;
    insert into public.hostel_room_payment_records(charge_id,amount_kes,payment_method,payment_reference,recorded_by,paid_at)
      values(charge_id,deposit_payment.amount_kes,deposit_payment.payment_method,deposit_payment.payment_reference,owner_id,coalesce(deposit_payment.decided_at,deposit_payment.submitted_at));
  end if;
  update public.hostel_bookings set status='confirmed',reservation_expires_at=null,updated_at=now() where id=booking.id;
  update public.hostel_rooms set availability_status='occupied' where id=room_row.id;
end $$;
revoke all on function public.confirm_room_booking_after_deposit(uuid,text) from public,anon,authenticated;

create or replace function public.landlord_review_booking_deposit(p_submission_id uuid,p_confirm boolean,p_note text default null)
returns void language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub'; submission public.hostel_booking_deposit_submissions%rowtype; booking public.hostel_bookings%rowtype; owner_id text;
begin
  if not exists(select 1 from public.landlord_profiles lp where lp.user_id=caller and lp.verification_status='approved') then raise exception 'Approved landlord access required' using errcode='42501'; end if;
  select s.* into submission from public.hostel_booking_deposit_submissions s where s.id=p_submission_id for update;
  if not found or submission.status<>'pending' then raise exception 'This deposit report is no longer awaiting confirmation'; end if;
  perform public.expire_unpaid_room_bookings(null,caller);
  select b.* into booking from public.hostel_bookings b where b.id=submission.booking_id for update;
  if not found or booking.status<>'awaiting_deposit' or booking.reservation_expires_at<=now() then raise exception 'This room reservation has expired; the room is available again'; end if;
  select h.landlord_user_id into owner_id from public.hostel_rooms r join public.hostel_listings h on h.id=r.hostel_id where r.id=booking.room_id;
  if owner_id is distinct from caller then raise exception 'Only this room’s landlord can review the deposit'; end if;
  update public.hostel_booking_deposit_submissions set status=case when p_confirm then 'confirmed' else 'rejected' end,
    landlord_note=nullif(trim(coalesce(p_note,'')),''),decided_at=now(),decided_by=caller where id=submission.id;
  if p_confirm then
    if submission.amount_kes<>booking.deposit_amount_kes then raise exception 'The reported payment does not match the required booking deposit'; end if;
    perform public.confirm_room_booking_after_deposit(booking.id,caller);
  else
    perform public.expire_unpaid_room_bookings(null,caller);
  end if;
end $$;
revoke all on function public.landlord_review_booking_deposit(uuid,boolean,text) from public,anon;
grant execute on function public.landlord_review_booking_deposit(uuid,boolean,text) to authenticated;

create or replace function public.landlord_decide_room_booking(p_booking_id uuid,p_accept boolean)
returns void language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub'; booking public.hostel_bookings%rowtype; room_row public.hostel_rooms%rowtype; accepted_members integer;
begin
  if not exists(select 1 from public.landlord_profiles lp where lp.user_id=caller and lp.verification_status='approved') then raise exception 'Approved landlord access required' using errcode='42501'; end if;
  select b.* into booking from public.hostel_bookings b where b.id=p_booking_id for update;
  if not found or booking.status<>'requested' then raise exception 'This request is no longer pending'; end if;
  select r.* into room_row from public.hostel_rooms r where r.id=booking.room_id for update;
  if not exists(select 1 from public.hostel_listings h where h.id=room_row.hostel_id and h.landlord_user_id=caller) then raise exception 'Only this room’s landlord can decide this request'; end if;
  if not p_accept then update public.hostel_bookings set status='declined',updated_at=now() where id=booking.id; return; end if;
  select count(*) into accepted_members from public.hostel_booking_members m where m.booking_id=booking.id and m.status='accepted';
  if accepted_members<>booking.occupants_count then raise exception 'Every student in the group must accept the invitation before the landlord can reserve this room'; end if;
  if room_row.availability_status<>'available' or exists(select 1 from public.hostel_bookings b where b.room_id=room_row.id and b.id<>booking.id and b.status in ('awaiting_deposit','confirmed')) then raise exception 'Another booking already reserved this room'; end if;
  if exists(select 1 from public.hostel_room_residents a where a.room_id=room_row.id and a.status in ('invited','active')) then raise exception 'This room already has residents'; end if;
  update public.hostel_bookings set status='awaiting_deposit',reservation_expires_at=now()+interval '24 hours',updated_at=now() where id=booking.id;
  update public.hostel_rooms set availability_status='reserved' where id=room_row.id;
  update public.hostel_bookings set status='declined',updated_at=now() where room_id=room_row.id and id<>booking.id and status='requested';
  if booking.deposit_amount_kes=0 then perform public.confirm_room_booking_after_deposit(booking.id,caller); end if;
end $$;
revoke all on function public.landlord_decide_room_booking(uuid,boolean) from public,anon;
grant execute on function public.landlord_decide_room_booking(uuid,boolean) to authenticated;

create or replace function public.student_cancel_room_booking(p_booking_id uuid)
returns void language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub'; booking public.hostel_bookings%rowtype;
begin
  select b.* into booking from public.hostel_bookings b where b.id=p_booking_id and b.student_user_id=caller for update;
  if not found or booking.status not in ('requested','awaiting_deposit') then raise exception 'This booking can no longer be cancelled online'; end if;
  update public.hostel_bookings set status='cancelled',updated_at=now() where id=booking.id;
  update public.hostel_booking_deposit_submissions set status='cancelled',landlord_note='Booking cancelled by the student.',decided_at=now() where booking_id=booking.id and status='pending';
  update public.hostel_rooms r set availability_status='available' where r.id=booking.room_id and r.availability_status='reserved'
    and not exists(select 1 from public.hostel_bookings b where b.room_id=r.id and b.id<>booking.id and b.status in ('awaiting_deposit','confirmed'))
    and not exists(select 1 from public.hostel_room_residents a where a.room_id=r.id and a.status in ('invited','active'));
end $$;
revoke all on function public.student_cancel_room_booking(uuid) from public,anon;
grant execute on function public.student_cancel_room_booking(uuid) to authenticated;
