create table if not exists public.hostel_room_charges (
 id uuid primary key default gen_random_uuid(),room_id uuid not null references public.hostel_rooms(id) on delete restrict,
 student_user_id text not null references public.student_profiles(user_id) on delete restrict,
 charge_type text not null check(charge_type in ('rent','deposit')),period_label text not null,
 amount_kes integer not null check(amount_kes>0),amount_paid_kes integer not null default 0 check(amount_paid_kes>=0 and amount_paid_kes<=amount_kes),
 due_date date not null,status text not null default 'unpaid' check(status in ('unpaid','partial','paid','overdue','cancelled')),
 created_by text not null,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 unique(room_id,student_user_id,charge_type,period_label)
);
create index if not exists hostel_room_charges_lookup_idx on public.hostel_room_charges(room_id,student_user_id,status,due_date);
alter table public.hostel_room_charges enable row level security;
grant select on public.hostel_room_charges to authenticated;
drop policy if exists "Students read their own room charges" on public.hostel_room_charges;
create policy "Students read their own room charges" on public.hostel_room_charges for select to authenticated using(student_user_id=auth.jwt()->>'sub');
drop policy if exists "Landlords read charges for own rooms" on public.hostel_room_charges;
create policy "Landlords read charges for own rooms" on public.hostel_room_charges for select to authenticated using(exists(select 1 from public.hostel_rooms r join public.hostel_listings h on h.id=r.hostel_id where r.id=hostel_room_charges.room_id and h.landlord_user_id=auth.jwt()->>'sub'));
drop policy if exists "Manager reads all room charges" on public.hostel_room_charges;
create policy "Manager reads all room charges" on public.hostel_room_charges for select to authenticated using(lower(coalesce(auth.jwt()->>'email',''))='barasasido@gmail.com' and coalesce(auth.jwt()->>'email_verified','false')='true');

create table if not exists public.student_room_payment_submissions (
 id uuid primary key default gen_random_uuid(),charge_id uuid not null references public.hostel_room_charges(id) on delete restrict,
 student_user_id text not null references public.student_profiles(user_id) on delete restrict,amount_kes integer not null check(amount_kes>0),
 payment_method text not null check(payment_method in ('mpesa','bank','cash')),payment_reference text,
 proof_path text,status text not null default 'pending' check(status in ('pending','confirmed','rejected')),
 landlord_note text,submitted_at timestamptz not null default now(),decided_at timestamptz,decided_by text
);
create index if not exists student_room_payment_submissions_charge_idx on public.student_room_payment_submissions(charge_id,status,submitted_at desc);
alter table public.student_room_payment_submissions enable row level security;
grant select on public.student_room_payment_submissions to authenticated;
drop policy if exists "Students read their payment submissions" on public.student_room_payment_submissions;
create policy "Students read their payment submissions" on public.student_room_payment_submissions for select to authenticated using(student_user_id=auth.jwt()->>'sub');
drop policy if exists "Landlords read payment submissions for own rooms" on public.student_room_payment_submissions;
create policy "Landlords read payment submissions for own rooms" on public.student_room_payment_submissions for select to authenticated using(exists(select 1 from public.hostel_room_charges c join public.hostel_rooms r on r.id=c.room_id join public.hostel_listings h on h.id=r.hostel_id where c.id=student_room_payment_submissions.charge_id and h.landlord_user_id=auth.jwt()->>'sub'));
drop policy if exists "Manager reads student payment submissions" on public.student_room_payment_submissions;
create policy "Manager reads student payment submissions" on public.student_room_payment_submissions for select to authenticated using(lower(coalesce(auth.jwt()->>'email',''))='barasasido@gmail.com' and coalesce(auth.jwt()->>'email_verified','false')='true');

create or replace function public.admin_booking_deposit_queue()
returns table(submission_id uuid,booking_id uuid,student_name text,registration_number text,hostel_name text,room_number text,amount_kes integer,payment_method text,transaction_message text,submitted_at timestamptz)
language plpgsql security definer set search_path=public as $$
begin
 if lower(coalesce(auth.jwt()->>'email',''))<>'sidenywafula30@gmail.com' or coalesce(auth.jwt()->>'email_verified','false')<>'true' then raise exception 'Verified administrator access required' using errcode='42501'; end if;
 return query select s.id,b.id,sp.full_name,sp.registration_number,h.name,r.room_number,s.amount_kes,s.payment_method,s.payment_reference,s.submitted_at from public.hostel_booking_deposit_submissions s join public.hostel_bookings b on b.id=s.booking_id join public.student_profiles sp on sp.user_id=s.student_user_id join public.hostel_rooms r on r.id=b.room_id join public.hostel_listings h on h.id=r.hostel_id where s.status='pending' and b.status='awaiting_deposit' order by s.submitted_at;
end $$;
revoke all on function public.admin_booking_deposit_queue() from public,anon;
grant execute on function public.admin_booking_deposit_queue() to authenticated;

create or replace function public.admin_review_booking_deposit(p_submission_id uuid,p_confirm boolean,p_note text default null)
returns void language plpgsql security definer set search_path=public as $$
declare admin_user text:=auth.jwt()->>'sub';s public.hostel_booking_deposit_submissions%rowtype;b public.hostel_bookings%rowtype;owner_id text;
begin
 if lower(coalesce(auth.jwt()->>'email',''))<>'sidenywafula30@gmail.com' or coalesce(auth.jwt()->>'email_verified','false')<>'true' then raise exception 'Verified administrator access required' using errcode='42501'; end if;
 select * into s from public.hostel_booking_deposit_submissions where id=p_submission_id for update;
 if not found or s.status<>'pending' then raise exception 'Deposit report is no longer pending'; end if;
 select * into b from public.hostel_bookings where id=s.booking_id for update;
 if not found or b.status<>'awaiting_deposit' then raise exception 'Booking is no longer awaiting deposit'; end if;
 if p_confirm and s.amount_kes<>b.deposit_amount_kes then raise exception 'Reported deposit does not match required amount'; end if;
 select h.landlord_user_id into owner_id from public.hostel_rooms r join public.hostel_listings h on h.id=r.hostel_id where r.id=b.room_id;
 update public.hostel_booking_deposit_submissions set status=case when p_confirm then 'confirmed' else 'rejected' end,landlord_note=nullif(trim(coalesce(p_note,'')),''),decided_at=now(),decided_by=admin_user where id=s.id;
 if p_confirm then perform public.confirm_room_booking_after_deposit(b.id,owner_id); end if;
end $$;
revoke all on function public.admin_review_booking_deposit(uuid,boolean,text) from public,anon;
grant execute on function public.admin_review_booking_deposit(uuid,boolean,text) to authenticated;
