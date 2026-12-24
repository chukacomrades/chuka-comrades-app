create table if not exists public.student_payment_cases (
  id uuid primary key default gen_random_uuid(),
  source_type text not null check (source_type in ('rent','booking_deposit')),
  source_id uuid not null,
  student_user_id text not null references public.student_profiles(user_id) on delete restrict,
  landlord_user_id text not null references public.landlord_profiles(user_id) on delete restrict,
  hostel_id uuid not null references public.hostel_listings(id) on delete restrict,
  room_id uuid not null references public.hostel_rooms(id) on delete restrict,
  amount_kes integer not null check (amount_kes > 0),
  student_note text not null check (length(trim(student_note)) between 10 and 2000),
  status text not null default 'open' check (status in ('open','in_review','resolved','closed')),
  manager_response text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by text
);
create index if not exists student_payment_cases_student_idx on public.student_payment_cases(student_user_id,created_at desc);
create index if not exists student_payment_cases_landlord_idx on public.student_payment_cases(landlord_user_id,status,created_at desc);
create unique index if not exists student_payment_case_one_open_per_source on public.student_payment_cases(source_type,source_id) where status in ('open','in_review');
alter table public.student_payment_cases enable row level security;
drop policy if exists "Students read their payment cases" on public.student_payment_cases;
create policy "Students read their payment cases" on public.student_payment_cases for select to authenticated using(student_user_id=auth.jwt()->>'sub');
drop policy if exists "Landlords read payment cases for own rooms" on public.student_payment_cases;
create policy "Landlords read payment cases for own rooms" on public.student_payment_cases for select to authenticated using(landlord_user_id=auth.jwt()->>'sub');
drop policy if exists "Manager reads payment cases" on public.student_payment_cases;
create policy "Manager reads payment cases" on public.student_payment_cases for select to authenticated using(lower(coalesce(auth.jwt()->>'email',''))='barasasido@gmail.com' and coalesce(auth.jwt()->>'email_verified','false')='true');
grant select on public.student_payment_cases to authenticated;

create or replace function public.student_open_payment_case(p_source_type text,p_source_id uuid,p_note text)
returns uuid language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub'; source_status text; source_amount integer; room_key uuid; landlord_key text; hostel_key uuid; case_id uuid;
begin
  if caller is null then raise exception 'Sign in to ask the accommodation manager to review a payment'; end if;
  if length(trim(coalesce(p_note,'')))<10 then raise exception 'Explain the payment issue in at least 10 characters'; end if;
  if p_source_type='rent' then
    select s.status,s.amount_kes,c.room_id,h.landlord_user_id,h.id into source_status,source_amount,room_key,landlord_key,hostel_key
    from public.student_room_payment_submissions s join public.hostel_room_charges c on c.id=s.charge_id
    join public.hostel_rooms r on r.id=c.room_id join public.hostel_listings h on h.id=r.hostel_id
    where s.id=p_source_id and s.student_user_id=caller;
  elsif p_source_type='booking_deposit' then
    select s.status,s.amount_kes,b.room_id,h.landlord_user_id,h.id into source_status,source_amount,room_key,landlord_key,hostel_key
    from public.hostel_booking_deposit_submissions s join public.hostel_bookings b on b.id=s.booking_id
    join public.hostel_rooms r on r.id=b.room_id join public.hostel_listings h on h.id=r.hostel_id
    where s.id=p_source_id and s.student_user_id=caller;
  else raise exception 'Choose a valid rent or booking deposit payment';
  end if;
  if source_status is null then raise exception 'Payment report not found for your account'; end if;
  if source_status='pending' then raise exception 'Wait for the landlord to review this payment before opening a manager case'; end if;
  insert into public.student_payment_cases(source_type,source_id,student_user_id,landlord_user_id,hostel_id,room_id,amount_kes,student_note)
    values(p_source_type,p_source_id,caller,landlord_key,hostel_key,room_key,source_amount,trim(p_note)) returning id into case_id;
  return case_id;
exception when unique_violation then
  raise exception 'A manager case is already open for this payment';
end $$;
revoke all on function public.student_open_payment_case(text,uuid,text) from public,anon;
grant execute on function public.student_open_payment_case(text,uuid,text) to authenticated;

create or replace function public.manager_payment_case_queue()
returns table(case_id uuid,source_type text,source_id uuid,student_user_id text,student_name text,registration_number text,landlord_user_id text,landlord_name text,
  hostel_name text,room_number text,charge_label text,amount_kes integer,payment_method text,payment_reference text,proof_path text,source_status text,
  student_note text,case_status text,manager_response text,created_at timestamptz,updated_at timestamptz)
language plpgsql security definer set search_path=public as $$
begin
  if lower(coalesce(auth.jwt()->>'email',''))<>'barasasido@gmail.com' or coalesce(auth.jwt()->>'email_verified','false')<>'true' then raise exception 'Verified accommodation manager access required' using errcode='42501'; end if;
  return query
  select pc.id,pc.source_type,pc.source_id,s.user_id,s.full_name,s.registration_number,lp.user_id,lp.full_name,h.name,r.room_number,
    case when pc.source_type='rent' then c.charge_type||' · '||c.period_label else 'Booking deposit' end,
    pc.amount_kes,coalesce(rp.payment_method,bp.payment_method),coalesce(rp.payment_reference,bp.payment_reference),coalesce(rp.proof_path,bp.proof_path),
    coalesce(rp.status,bp.status),pc.student_note,pc.status,pc.manager_response,pc.created_at,pc.updated_at
  from public.student_payment_cases pc
  join public.student_profiles s on s.user_id=pc.student_user_id
  join public.landlord_profiles lp on lp.user_id=pc.landlord_user_id
  join public.hostel_listings h on h.id=pc.hostel_id
  join public.hostel_rooms r on r.id=pc.room_id
  left join public.student_room_payment_submissions rp on pc.source_type='rent' and rp.id=pc.source_id
  left join public.hostel_room_charges c on c.id=rp.charge_id
  left join public.hostel_booking_deposit_submissions bp on pc.source_type='booking_deposit' and bp.id=pc.source_id
  order by case when pc.status='open' then 0 when pc.status='in_review' then 1 else 2 end,pc.created_at asc limit 500;
end $$;
revoke all on function public.manager_payment_case_queue() from public,anon;
grant execute on function public.manager_payment_case_queue() to authenticated;

create or replace function public.manager_update_payment_case(p_case_id uuid,p_status text,p_response text)
returns void language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub'; case_row public.student_payment_cases%rowtype;
begin
  if lower(coalesce(auth.jwt()->>'email',''))<>'barasasido@gmail.com' or coalesce(auth.jwt()->>'email_verified','false')<>'true' then raise exception 'Verified accommodation manager access required' using errcode='42501'; end if;
  if p_status not in ('in_review','resolved','closed') then raise exception 'Choose a valid manager case status'; end if;
  if length(trim(coalesce(p_response,'')))<5 then raise exception 'Add a response for the student before saving'; end if;
  select * into case_row from public.student_payment_cases where id=p_case_id for update;
  if not found or case_row.status in ('resolved','closed') then raise exception 'This manager case is already closed'; end if;
  update public.student_payment_cases set status=p_status,manager_response=trim(p_response),updated_at=now(),reviewed_at=now(),reviewed_by=caller where id=p_case_id;
end $$;
revoke all on function public.manager_update_payment_case(uuid,text,text) from public,anon;
grant execute on function public.manager_update_payment_case(uuid,text,text) to authenticated;
