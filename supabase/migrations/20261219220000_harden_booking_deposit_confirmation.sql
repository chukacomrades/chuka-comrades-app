-- Ensure the receipt relation exists after an out-of-band database reset.
create table if not exists public.hostel_room_payment_records (
 id uuid primary key default gen_random_uuid(),
 charge_id uuid not null references public.hostel_room_charges(id) on delete restrict,
 amount_kes integer not null check(amount_kes>0),
 payment_method text not null check(payment_method in ('cash','bank','mpesa','paystack')),
 payment_reference text,recorded_by text not null,paid_at timestamptz not null default now(),created_at timestamptz not null default now()
);
alter table public.hostel_room_payment_records enable row level security;
grant select on public.hostel_room_payment_records to authenticated;
drop policy if exists "Students read their room payment receipts" on public.hostel_room_payment_records;
create policy "Students read their room payment receipts" on public.hostel_room_payment_records for select to authenticated using(exists(select 1 from public.hostel_room_charges c where c.id=hostel_room_payment_records.charge_id and c.student_user_id=auth.jwt()->>'sub'));
drop policy if exists "Landlords read payment receipts for their rooms" on public.hostel_room_payment_records;
create policy "Landlords read payment receipts for their rooms" on public.hostel_room_payment_records for select to authenticated using(exists(select 1 from public.hostel_room_charges c join public.hostel_rooms r on r.id=c.room_id join public.hostel_listings h on h.id=r.hostel_id where c.id=hostel_room_payment_records.charge_id and h.landlord_user_id=auth.jwt()->>'sub'));
drop policy if exists "Manager reads all room payment receipts" on public.hostel_room_payment_records;
create policy "Manager reads all room payment receipts" on public.hostel_room_payment_records for select to authenticated using(lower(coalesce(auth.jwt()->>'email',''))='barasasido@gmail.com' and coalesce(auth.jwt()->>'email_verified','false')='true');

-- Make assignment and charge creation safe to retry; pre-existing assignment to
-- the same student should not block a valid deposit confirmation.
create or replace function public.confirm_room_booking_after_deposit(p_booking_id uuid,p_landlord_user_id text)
returns void language plpgsql security definer set search_path=public as $$
declare booking public.hostel_bookings%rowtype; room_row public.hostel_rooms%rowtype; owner_id text; deposit_payment public.hostel_booking_deposit_submissions%rowtype; v_charge_id uuid;
begin
 select * into booking from public.hostel_bookings where id=p_booking_id for update;
 if not found or booking.status not in ('awaiting_deposit','confirmed','requested') then raise exception 'This booking cannot be confirmed'; end if;
 select * into room_row from public.hostel_rooms where id=booking.room_id for update;
 select landlord_user_id into owner_id from public.hostel_listings where id=room_row.hostel_id;
 if owner_id is distinct from p_landlord_user_id then raise exception 'Only this room’s landlord can confirm this booking'; end if;
 if booking.deposit_amount_kes>0 then
   select * into deposit_payment from public.hostel_booking_deposit_submissions where booking_id=booking.id and status='confirmed' order by decided_at desc limit 1;
   if not found then raise exception 'A confirmed deposit record is required before assigning this room'; end if;
   if deposit_payment.amount_kes<>booking.deposit_amount_kes then raise exception 'Confirmed deposit amount does not match the booking'; end if;
 end if;
 if exists(select 1 from public.hostel_booking_members where booking_id=booking.id) then
   if exists(select 1 from public.hostel_booking_members where booking_id=booking.id and status<>'accepted') then raise exception 'Every student in the group must accept before this room can be confirmed'; end if;
   if exists(select 1 from public.hostel_room_residents a where a.room_id=room_row.id and a.status in ('invited','active') and not exists(select 1 from public.hostel_booking_members m where m.booking_id=booking.id and m.student_user_id=a.student_user_id and m.status='accepted')) then raise exception 'This room has a different current resident assignment'; end if;
   insert into public.hostel_room_residents(room_id,student_user_id,assigned_by,status,start_date)
    select room_row.id,m.student_user_id,owner_id,'active',booking.requested_start from public.hostel_booking_members m where m.booking_id=booking.id and m.status='accepted'
    and not exists(select 1 from public.hostel_room_residents a where a.room_id=room_row.id and a.student_user_id=m.student_user_id and a.status='active');
 else
   if exists(select 1 from public.hostel_room_residents a where a.room_id=room_row.id and a.status in ('invited','active') and a.student_user_id<>booking.student_user_id) then raise exception 'This room has a different current resident assignment'; end if;
   insert into public.hostel_room_residents(room_id,student_user_id,assigned_by,status,start_date)
    select room_row.id,booking.student_user_id,owner_id,'active',booking.requested_start
    where not exists(select 1 from public.hostel_room_residents a where a.room_id=room_row.id and a.student_user_id=booking.student_user_id and a.status='active');
 end if;
 if booking.deposit_amount_kes>0 then
   insert into public.hostel_room_charges(room_id,student_user_id,charge_type,period_label,amount_kes,amount_paid_kes,due_date,status,created_by)
   values(room_row.id,booking.student_user_id,'deposit','Booking deposit · '||substr(booking.id::text,1,8),booking.deposit_amount_kes,booking.deposit_amount_kes,booking.requested_start,'paid',owner_id)
   on conflict(room_id,student_user_id,charge_type,period_label) do update set amount_paid_kes=excluded.amount_paid_kes,status='paid',updated_at=now() returning id into v_charge_id;
   if not exists(select 1 from public.hostel_room_payment_records p where p.charge_id=v_charge_id and p.amount_kes=deposit_payment.amount_kes and p.payment_method=deposit_payment.payment_method and p.payment_reference is not distinct from deposit_payment.payment_reference) then
    insert into public.hostel_room_payment_records(charge_id,amount_kes,payment_method,payment_reference,recorded_by,paid_at)
    values(v_charge_id,deposit_payment.amount_kes,deposit_payment.payment_method,deposit_payment.payment_reference,owner_id,coalesce(deposit_payment.decided_at,deposit_payment.submitted_at));
   end if;
 end if;
 update public.hostel_bookings set status='confirmed',reservation_expires_at=null,updated_at=now() where id=booking.id;
 update public.hostel_rooms set availability_status='occupied' where id=room_row.id;
end $$;
revoke all on function public.confirm_room_booking_after_deposit(uuid,text) from public,anon,authenticated;
