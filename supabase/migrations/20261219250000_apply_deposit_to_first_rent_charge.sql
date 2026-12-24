create or replace function public.confirm_room_booking_after_deposit(p_booking_id uuid,p_landlord_user_id text)
returns void language plpgsql security definer set search_path=public as $$
declare booking public.hostel_bookings%rowtype;room_row public.hostel_rooms%rowtype;owner_id text;deposit_payment public.hostel_booking_deposit_submissions%rowtype;v_charge_id uuid;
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
   update public.hostel_room_residents a set status='active',assigned_by=owner_id,start_date=booking.requested_start,updated_at=now()
    where a.room_id=room_row.id and a.status='invited' and exists(select 1 from public.hostel_booking_members m where m.booking_id=booking.id and m.student_user_id=a.student_user_id and m.status='accepted');
   insert into public.hostel_room_residents(room_id,student_user_id,assigned_by,status,start_date)
    select room_row.id,m.student_user_id,owner_id,'active',booking.requested_start from public.hostel_booking_members m where m.booking_id=booking.id and m.status='accepted'
    and not exists(select 1 from public.hostel_room_residents a where a.room_id=room_row.id and a.student_user_id=m.student_user_id and a.status in ('invited','active'));
 else
   if exists(select 1 from public.hostel_room_residents a where a.room_id=room_row.id and a.status in ('invited','active') and a.student_user_id<>booking.student_user_id) then raise exception 'This room has a different current resident assignment'; end if;
   update public.hostel_room_residents set status='active',assigned_by=owner_id,start_date=booking.requested_start,updated_at=now() where room_id=room_row.id and student_user_id=booking.student_user_id and status='invited';
   insert into public.hostel_room_residents(room_id,student_user_id,assigned_by,status,start_date)
    select room_row.id,booking.student_user_id,owner_id,'active',booking.requested_start
    where not exists(select 1 from public.hostel_room_residents a where a.room_id=room_row.id and a.student_user_id=booking.student_user_id and a.status in ('invited','active'));
 end if;
 if booking.deposit_amount_kes>0 then
   insert into public.hostel_room_charges(room_id,student_user_id,charge_type,period_label,amount_kes,amount_paid_kes,due_date,status,created_by)
    values(room_row.id,booking.student_user_id,'rent','First rent · '||booking.requested_start::text,room_row.rent_kes,least(booking.deposit_amount_kes,room_row.rent_kes),booking.requested_start,case when booking.deposit_amount_kes>=room_row.rent_kes then 'paid' when booking.deposit_amount_kes>0 then 'partial' else 'unpaid' end,owner_id)
    on conflict(room_id,student_user_id,charge_type,period_label) do update set amount_paid_kes=greatest(public.hostel_room_charges.amount_paid_kes,excluded.amount_paid_kes),status=case when greatest(public.hostel_room_charges.amount_paid_kes,excluded.amount_paid_kes)>=excluded.amount_kes then 'paid' when greatest(public.hostel_room_charges.amount_paid_kes,excluded.amount_paid_kes)>0 then 'partial' else 'unpaid' end,updated_at=now() returning id into v_charge_id;
   if not exists(select 1 from public.hostel_room_payment_records p where p.charge_id=v_charge_id and p.amount_kes=deposit_payment.amount_kes and p.payment_method=deposit_payment.payment_method and p.payment_reference is not distinct from deposit_payment.payment_reference) then
    insert into public.hostel_room_payment_records(charge_id,amount_kes,payment_method,payment_reference,recorded_by,paid_at) values(v_charge_id,deposit_payment.amount_kes,deposit_payment.payment_method,deposit_payment.payment_reference,owner_id,coalesce(deposit_payment.decided_at,deposit_payment.submitted_at));
   end if;
 end if;
 update public.hostel_bookings set status='confirmed',reservation_expires_at=null,updated_at=now() where id=booking.id;
 update public.hostel_rooms set availability_status='occupied' where id=room_row.id;
exception when unique_violation then raise exception 'Deposit confirmation conflicted with an existing booking, assignment, or payment record. Refresh and try again.' using errcode='P0001';
end $$;
revoke all on function public.confirm_room_booking_after_deposit(uuid,text) from public,anon,authenticated;
