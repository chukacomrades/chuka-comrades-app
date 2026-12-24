-- Restore the existing-tenancy link table after a partial database reset.
create table if not exists public.student_room_link_requests (
  id uuid primary key default gen_random_uuid(),
  hostel_id uuid not null references public.hostel_listings(id) on delete restrict,
  room_id uuid not null references public.hostel_rooms(id) on delete restrict,
  student_user_id text not null references public.student_profiles(user_id) on delete restrict,
  landlord_user_id text not null references public.landlord_profiles(user_id) on delete restrict,
  status text not null default 'requested' check(status in ('requested','approved','declined','cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  assignment_id uuid references public.hostel_room_residents(id) on delete set null
);
create unique index if not exists student_one_pending_room_link
 on public.student_room_link_requests(student_user_id,room_id) where status='requested';
alter table public.student_room_link_requests enable row level security;
grant select on public.student_room_link_requests to authenticated;
drop policy if exists "Students read their room link requests" on public.student_room_link_requests;
create policy "Students read their room link requests" on public.student_room_link_requests for select to authenticated using(student_user_id=auth.jwt()->>'sub');
drop policy if exists "Landlords read room link requests for own properties" on public.student_room_link_requests;
create policy "Landlords read room link requests for own properties" on public.student_room_link_requests for select to authenticated using(landlord_user_id=auth.jwt()->>'sub');

-- Let the student submit the full M-Pesa transaction message for landlord review.
create or replace function public.student_submit_booking_transaction(p_booking_id uuid,p_method text,p_transaction_message text)
returns uuid language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub'; booking public.hostel_bookings%rowtype; landlord_id text; instructions public.landlord_payment_instructions%rowtype; submission_id uuid; transaction_message text:=trim(coalesce(p_transaction_message,''));
begin
 if caller is null then raise exception 'Sign in to submit your deposit transaction'; end if;
 perform public.expire_unpaid_room_bookings(caller,null);
 select b.* into booking from public.hostel_bookings b where b.id=p_booking_id and b.student_user_id=caller for update;
 if not found then raise exception 'This booking does not belong to your account'; end if;
 if booking.status<>'awaiting_deposit' or booking.reservation_expires_at<=now() then raise exception 'This reservation is no longer awaiting its deposit'; end if;
 if booking.deposit_amount_kes<1 then raise exception 'This booking does not require a deposit'; end if;
 if p_method not in ('mpesa','bank','cash') then raise exception 'Choose M-Pesa, bank transfer, or cash'; end if;
 if p_method in ('mpesa','bank') and length(transaction_message)<3 then raise exception 'Paste the M-Pesa confirmation message or bank transaction reference'; end if;
 if length(transaction_message)>1200 then raise exception 'Transaction message must be 1,200 characters or fewer'; end if;
 select h.landlord_user_id into landlord_id from public.hostel_rooms r join public.hostel_listings h on h.id=r.hostel_id where r.id=booking.room_id;
 select * into instructions from public.landlord_payment_instructions where landlord_user_id=landlord_id;
 if (p_method='mpesa' and nullif(trim(instructions.mpesa_instructions),'') is null)
   or (p_method='bank' and nullif(trim(instructions.bank_instructions),'') is null)
   or (p_method='cash' and nullif(trim(instructions.cash_instructions),'') is null) then raise exception 'The landlord has not provided payment instructions for this method'; end if;
 insert into public.hostel_booking_deposit_submissions(booking_id,student_user_id,amount_kes,payment_method,payment_reference,proof_path)
 values(booking.id,caller,booking.deposit_amount_kes,p_method,nullif(transaction_message,''),null) returning id into submission_id;
 return submission_id;
exception when unique_violation then raise exception 'A deposit report is already awaiting landlord confirmation';
end $$;
revoke all on function public.student_submit_booking_transaction(uuid,text,text) from public,anon;
grant execute on function public.student_submit_booking_transaction(uuid,text,text) to authenticated;

create or replace function public.student_booking_payment_details()
returns table(booking_id uuid,mpesa_instructions text,bank_instructions text,cash_instructions text,deposit_report_status text,transaction_message text,reported_at timestamptz)
language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub';
begin
 if caller is null then raise exception 'Sign in to view your booking details'; end if;
 return query select b.id,pi.mpesa_instructions,pi.bank_instructions,pi.cash_instructions,s.status,s.payment_reference,s.submitted_at
 from public.hostel_bookings b join public.hostel_rooms r on r.id=b.room_id join public.hostel_listings h on h.id=r.hostel_id
 left join public.landlord_payment_instructions pi on pi.landlord_user_id=h.landlord_user_id
 left join lateral(select x.status,x.payment_reference,x.submitted_at from public.hostel_booking_deposit_submissions x where x.booking_id=b.id and x.student_user_id=caller order by x.submitted_at desc limit 1) s on true
 where b.student_user_id=caller or exists(select 1 from public.hostel_booking_members gm where gm.booking_id=b.id and gm.student_user_id=caller)
 order by b.created_at desc limit 100;
end $$;
revoke all on function public.student_booking_payment_details() from public,anon;
grant execute on function public.student_booking_payment_details() to authenticated;
