create unique index if not exists one_open_holiday_storage_request
  on public.hostel_holiday_storage_requests(room_id,student_user_id)
  where status in ('requested','approved','awaiting_payment','paid','stored');

create or replace function public.landlord_booking_queue()
returns table(booking_id uuid, room_id uuid, hostel_name text, area text, room_number text, student_user_id text, student_name text, registration_number text, phone text, whatsapp text, occupants_count smallint, requested_start date, message text, status text, deposit_amount_kes integer, reservation_expires_at timestamptz, created_at timestamptz)
language plpgsql security definer set search_path = public as $$
declare caller text := auth.jwt() ->> 'sub'; caller_email text := lower(coalesce(auth.jwt() ->> 'email',''));
begin
  if (caller_email = 'barasasido@gmail.com' and coalesce(auth.jwt() ->> 'email_verified','false') <> 'true')
     or (caller_email <> 'barasasido@gmail.com' and not exists (select 1 from public.landlord_profiles l where l.user_id = caller and l.verification_status = 'approved')) then raise exception 'Approved landlord or accommodation manager access required' using errcode = '42501'; end if;
  return query select b.id,r.id,h.name,h.area,r.room_number,s.user_id,s.full_name,s.registration_number,s.phone,s.whatsapp,b.occupants_count,b.requested_start,b.message,b.status,b.deposit_amount_kes,b.reservation_expires_at,b.created_at
  from public.hostel_bookings b join public.hostel_rooms r on r.id = b.room_id join public.hostel_listings h on h.id = r.hostel_id join public.student_profiles s on s.user_id = b.student_user_id
  where caller_email = 'barasasido@gmail.com' or h.landlord_user_id = caller
  order by case when b.status = 'requested' then 0 else 1 end,b.created_at desc limit 500;
end;
$$;
revoke all on function public.landlord_booking_queue() from public;
grant execute on function public.landlord_booking_queue() to anon, authenticated;

create or replace function public.landlord_storage_queue()
returns table(request_id uuid, room_id uuid, hostel_name text, room_number text, student_user_id text, student_name text, registration_number text, phone text, whatsapp text, items_description text, storage_start date, storage_end date, fee_amount_kes integer, status text, landlord_note text, created_at timestamptz)
language plpgsql security definer set search_path = public as $$
declare caller text := auth.jwt() ->> 'sub'; caller_email text := lower(coalesce(auth.jwt() ->> 'email',''));
begin
  if (caller_email = 'barasasido@gmail.com' and coalesce(auth.jwt() ->> 'email_verified','false') <> 'true')
     or (caller_email <> 'barasasido@gmail.com' and not exists (select 1 from public.landlord_profiles l where l.user_id = caller and l.verification_status = 'approved')) then raise exception 'Approved landlord or accommodation manager access required' using errcode = '42501'; end if;
  return query select q.id,r.id,h.name,r.room_number,s.user_id,s.full_name,s.registration_number,s.phone,s.whatsapp,q.items_description,q.storage_start,q.storage_end,q.fee_amount_kes,q.status,q.landlord_note,q.created_at
  from public.hostel_holiday_storage_requests q join public.hostel_rooms r on r.id = q.room_id join public.hostel_listings h on h.id = r.hostel_id join public.student_profiles s on s.user_id = q.student_user_id
  where (caller_email = 'barasasido@gmail.com' or h.landlord_user_id = caller)
    and q.status in ('requested','awaiting_payment','paid','stored')
  order by case when q.status = 'requested' then 0 else 1 end,q.created_at desc limit 500;
end;
$$;
revoke all on function public.landlord_storage_queue() from public;
grant execute on function public.landlord_storage_queue() to anon, authenticated;

create or replace function public.student_cancel_room_booking(p_booking_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare caller text := auth.jwt() ->> 'sub'; booking public.hostel_bookings%rowtype; room_row public.hostel_rooms%rowtype;
begin
  select b.* into booking from public.hostel_bookings b where b.id = p_booking_id and b.student_user_id = caller for update;
  if not found or booking.status not in ('requested','awaiting_deposit') then raise exception 'This booking can no longer be cancelled online'; end if;
  select r.* into room_row from public.hostel_rooms r where r.id = booking.room_id for update;
  update public.hostel_bookings set status = 'cancelled', updated_at = now() where id = p_booking_id;
  if booking.status = 'awaiting_deposit' and not exists(select 1 from public.hostel_bookings b where b.room_id = booking.room_id and b.id <> booking.id and b.status in ('awaiting_deposit','confirmed')) then
    update public.hostel_rooms set availability_status = 'available' where id = room_row.id and availability_status = 'reserved';
  end if;
end;
$$;
revoke all on function public.student_cancel_room_booking(uuid) from public;
grant execute on function public.student_cancel_room_booking(uuid) to anon, authenticated;

create or replace function public.landlord_finish_holiday_storage(p_request_id uuid, p_action text)
returns void language plpgsql security definer set search_path = public as $$
declare caller text := auth.jwt() ->> 'sub'; request_row public.hostel_holiday_storage_requests%rowtype; owner_id text;
begin
  select q.* into request_row from public.hostel_holiday_storage_requests q where q.id = p_request_id for update;
  if not found then raise exception 'Storage request not found'; end if;
  select h.landlord_user_id into owner_id from public.hostel_rooms r join public.hostel_listings h on h.id = r.hostel_id where r.id = request_row.room_id;
  if owner_id is distinct from caller then raise exception 'Only the hostel landlord can update this storage request'; end if;
  if p_action = 'stored' and request_row.status = 'paid' then
    update public.hostel_holiday_storage_requests set status = 'stored', updated_at = now() where id = p_request_id;
  elsif p_action = 'collected' and request_row.status = 'stored' then
    update public.hostel_holiday_storage_requests set status = 'collected', updated_at = now() where id = p_request_id;
  else raise exception 'This storage request cannot be moved to that state'; end if;
end;
$$;
revoke all on function public.landlord_finish_holiday_storage(uuid,text) from public;
grant execute on function public.landlord_finish_holiday_storage(uuid,text) to anon, authenticated;
