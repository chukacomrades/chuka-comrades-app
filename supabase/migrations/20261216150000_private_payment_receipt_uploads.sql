alter table public.student_room_payment_submissions add column if not exists proof_path text;
alter table public.hostel_booking_deposit_submissions add column if not exists proof_path text;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('room-payment-proofs','room-payment-proofs',false,5242880,array['image/jpeg','image/png','image/webp','application/pdf'])
on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

drop policy if exists "Students upload own payment proof" on storage.objects;
create policy "Students upload own payment proof" on storage.objects for insert to authenticated
with check (bucket_id='room-payment-proofs' and split_part(name,'/',1)=(auth.jwt()->>'sub')
  and split_part(name,'/',2) ~* '^[0-9a-f-]{36}\.(jpg|jpeg|png|webp|pdf)$' and split_part(name,'/',3)='');

drop policy if exists "Students and assigned landlords read payment proof" on storage.objects;
create policy "Students and assigned landlords read payment proof" on storage.objects for select to authenticated
using (bucket_id='room-payment-proofs' and (
  split_part(name,'/',1)=(auth.jwt()->>'sub')
  or (lower(coalesce(auth.jwt()->>'email',''))='barasasido@gmail.com' and coalesce(auth.jwt()->>'email_verified','false')='true')
  or exists(select 1 from public.student_room_payment_submissions p
    join public.hostel_room_charges c on c.id=p.charge_id
    join public.hostel_rooms r on r.id=c.room_id
    join public.hostel_listings h on h.id=r.hostel_id
    where p.proof_path=storage.objects.name and h.landlord_user_id=(auth.jwt()->>'sub'))
  or exists(select 1 from public.hostel_booking_deposit_submissions p
    join public.hostel_bookings b on b.id=p.booking_id
    join public.hostel_rooms r on r.id=b.room_id
    join public.hostel_listings h on h.id=r.hostel_id
    where p.proof_path=storage.objects.name and h.landlord_user_id=(auth.jwt()->>'sub'))
));

drop policy if exists "Students delete unlinked own payment proof" on storage.objects;
create policy "Students delete unlinked own payment proof" on storage.objects for delete to authenticated
using (bucket_id='room-payment-proofs' and split_part(name,'/',1)=(auth.jwt()->>'sub')
  and not exists(select 1 from public.student_room_payment_submissions p where p.proof_path=storage.objects.name)
  and not exists(select 1 from public.hostel_booking_deposit_submissions p where p.proof_path=storage.objects.name));

drop function if exists public.student_submit_room_payment(uuid,integer,text,text);
create function public.student_submit_room_payment(p_charge_id uuid,p_amount_kes integer,p_method text,p_reference text,p_proof_path text)
returns uuid language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub'; charge public.hostel_room_charges%rowtype; submission uuid; pending integer;
begin
  select * into charge from public.hostel_room_charges where id=p_charge_id for update;
  if not found or charge.student_user_id is distinct from caller then raise exception 'This charge does not belong to you'; end if;
  if p_method not in ('mpesa','bank','cash') or p_amount_kes<1 then raise exception 'Enter a valid payment amount and method'; end if;
  if p_proof_path is not null and not exists(select 1 from storage.objects where bucket_id='room-payment-proofs' and name=p_proof_path and split_part(name,'/',1)=caller) then raise exception 'The payment proof file could not be verified'; end if;
  select coalesce(sum(amount_kes),0) into pending from public.student_room_payment_submissions where charge_id=p_charge_id and status='pending';
  if charge.amount_paid_kes+pending+p_amount_kes>charge.amount_kes then raise exception 'This payment is higher than the outstanding balance after pending receipts'; end if;
  insert into public.student_room_payment_submissions(charge_id,student_user_id,amount_kes,payment_method,payment_reference,proof_path)
    values(p_charge_id,caller,p_amount_kes,p_method,nullif(trim(p_reference),''),p_proof_path) returning id into submission;
  return submission;
end $$;
revoke all on function public.student_submit_room_payment(uuid,integer,text,text,text) from public,anon;
grant execute on function public.student_submit_room_payment(uuid,integer,text,text,text) to authenticated;

drop function if exists public.landlord_payment_confirmation_queue();
create function public.landlord_payment_confirmation_queue()
returns table(submission_id uuid,charge_id uuid,student_user_id text,student_name text,registration_number text,hostel_name text,room_number text,
  charge_type text,period_label text,amount_kes integer,payment_method text,payment_reference text,proof_path text,submitted_at timestamptz)
language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub';
begin
  return query select p.id,c.id,s.user_id,s.full_name,s.registration_number,h.name,r.room_number,c.charge_type,c.period_label,p.amount_kes,p.payment_method,p.payment_reference,p.proof_path,p.submitted_at
  from public.student_room_payment_submissions p join public.hostel_room_charges c on c.id=p.charge_id
  join public.student_profiles s on s.user_id=p.student_user_id join public.hostel_rooms r on r.id=c.room_id
  join public.hostel_listings h on h.id=r.hostel_id where h.landlord_user_id=caller and p.status='pending'
  order by p.submitted_at limit 200;
end $$;
revoke all on function public.landlord_payment_confirmation_queue() from public,anon;
grant execute on function public.landlord_payment_confirmation_queue() to authenticated;

drop function if exists public.student_submit_booking_deposit(uuid,text,text);
create function public.student_submit_booking_deposit(p_booking_id uuid,p_method text,p_reference text,p_proof_path text)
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
  if p_proof_path is not null and not exists(select 1 from storage.objects where bucket_id='room-payment-proofs' and name=p_proof_path and split_part(name,'/',1)=caller) then raise exception 'The payment proof file could not be verified'; end if;
  select h.landlord_user_id into landlord_id from public.hostel_rooms r join public.hostel_listings h on h.id=r.hostel_id where r.id=booking.room_id;
  select * into instructions from public.landlord_payment_instructions where landlord_user_id=landlord_id;
  if (p_method='mpesa' and nullif(trim(instructions.mpesa_instructions),'') is null)
    or (p_method='bank' and nullif(trim(instructions.bank_instructions),'') is null)
    or (p_method='cash' and nullif(trim(instructions.cash_instructions),'') is null) then
    raise exception 'The landlord has not provided payment instructions for this method';
  end if;
  insert into public.hostel_booking_deposit_submissions(booking_id,student_user_id,amount_kes,payment_method,payment_reference,proof_path)
    values(booking.id,caller,booking.deposit_amount_kes,p_method,nullif(trim(coalesce(p_reference,'')),''),p_proof_path) returning id into submission_id;
  return submission_id;
exception when unique_violation then
  raise exception 'A deposit payment is already awaiting landlord confirmation or has been confirmed';
end $$;
revoke all on function public.student_submit_booking_deposit(uuid,text,text,text) from public,anon;
grant execute on function public.student_submit_booking_deposit(uuid,text,text,text) to authenticated;

drop function if exists public.landlord_booking_deposit_queue();
create function public.landlord_booking_deposit_queue()
returns table(submission_id uuid,booking_id uuid,student_user_id text,student_name text,registration_number text,hostel_name text,room_number text,
  occupants_count smallint,deposit_amount_kes integer,payment_method text,payment_reference text,proof_path text,submitted_at timestamptz)
language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub';
begin
  if not exists(select 1 from public.landlord_profiles lp where lp.user_id=caller and lp.verification_status='approved') then raise exception 'Approved landlord access required' using errcode='42501'; end if;
  perform public.expire_unpaid_room_bookings(null,caller);
  return query select s.id,b.id,s.student_user_id,sp.full_name,sp.registration_number,h.name,r.room_number,b.occupants_count,b.deposit_amount_kes,s.payment_method,s.payment_reference,s.proof_path,s.submitted_at
  from public.hostel_booking_deposit_submissions s join public.hostel_bookings b on b.id=s.booking_id
  join public.student_profiles sp on sp.user_id=s.student_user_id join public.hostel_rooms r on r.id=b.room_id
  join public.hostel_listings h on h.id=r.hostel_id
  where h.landlord_user_id=caller and s.status='pending' and b.status='awaiting_deposit'
  order by s.submitted_at limit 200;
end $$;
revoke all on function public.landlord_booking_deposit_queue() from public,anon;
grant execute on function public.landlord_booking_deposit_queue() to authenticated;
