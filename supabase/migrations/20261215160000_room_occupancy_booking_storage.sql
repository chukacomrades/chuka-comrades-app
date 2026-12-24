-- A landlord receives a single free room listing for the lifetime of the account.
create table if not exists public.landlord_free_room_credits (
  landlord_user_id text primary key references public.landlord_profiles(user_id) on delete cascade,
  hostel_id uuid not null references public.hostel_listings(id) on delete restrict,
  granted_at timestamptz not null default now()
);
alter table public.landlord_free_room_credits enable row level security;
create policy "Landlords read their free room credit" on public.landlord_free_room_credits for select to anon, authenticated
  using (landlord_user_id = (auth.jwt() ->> 'sub'));
create policy "Approved manager reads free room credits" on public.landlord_free_room_credits for select to anon, authenticated
  using (lower(coalesce(auth.jwt() ->> 'email','')) = 'barasasido@gmail.com' and coalesce(auth.jwt() ->> 'email_verified','false') = 'true');
insert into public.landlord_free_room_credits(landlord_user_id, hostel_id)
select distinct on (landlord_user_id) landlord_user_id, id
from public.hostel_listings order by landlord_user_id, created_at asc
on conflict (landlord_user_id) do nothing;

alter table public.hostel_rooms add column if not exists availability_status text not null default 'available'
  check (availability_status in ('available','reserved','occupied','unavailable','maintenance'));

create table if not exists public.hostel_room_residents (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.hostel_rooms(id) on delete restrict,
  student_user_id text not null references public.student_profiles(user_id) on delete restrict,
  assigned_by text not null,
  status text not null default 'invited' check (status in ('invited','active','declined','ended')),
  start_date date not null default current_date,
  end_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_date is null or end_date >= start_date)
);
create unique index if not exists hostel_room_resident_one_current on public.hostel_room_residents(room_id, student_user_id) where status in ('invited','active');
create index if not exists hostel_room_residents_student_idx on public.hostel_room_residents(student_user_id, status);
alter table public.hostel_room_residents enable row level security;
create policy "Students see their room assignments" on public.hostel_room_residents for select to anon, authenticated using (student_user_id = (auth.jwt() ->> 'sub'));
create policy "Landlords see residents of their rooms" on public.hostel_room_residents for select to anon, authenticated using (
  exists (select 1 from public.hostel_rooms r join public.hostel_listings h on h.id = r.hostel_id where r.id = room_id and h.landlord_user_id = (auth.jwt() ->> 'sub'))
);
create policy "Manager sees all room assignments" on public.hostel_room_residents for select to anon, authenticated using (
  lower(coalesce(auth.jwt() ->> 'email','')) = 'barasasido@gmail.com' and coalesce(auth.jwt() ->> 'email_verified','false') = 'true'
);

create or replace function public.landlord_assign_room_resident(p_room_id uuid, p_registration_number text)
returns uuid language plpgsql security definer set search_path = public as $$
declare caller text := auth.jwt() ->> 'sub'; room_row public.hostel_rooms%rowtype; listing_row public.hostel_listings%rowtype; student_row public.student_profiles%rowtype; current_people integer; resident_id uuid;
begin
  select r.* into room_row from public.hostel_rooms r where r.id = p_room_id for update;
  if not found then raise exception 'Room not found'; end if;
  select h.* into listing_row from public.hostel_listings h where h.id = room_row.hostel_id;
  if listing_row.landlord_user_id is distinct from caller or listing_row.listing_status <> 'approved'
     or not exists (select 1 from public.landlord_profiles l where l.user_id = caller and l.verification_status = 'approved') then raise exception 'Only the verified hostel landlord can assign a resident'; end if;
  select s.* into student_row from public.student_profiles s where upper(s.registration_number) = upper(trim(p_registration_number));
  if not found then raise exception 'No registered student matches that registration number'; end if;
  select count(*) into current_people from public.hostel_room_residents where room_id = p_room_id and status in ('active','invited');
  if current_people >= room_row.sharing_capacity then raise exception 'This room has reached its listed capacity'; end if;
  insert into public.hostel_room_residents(room_id, student_user_id, assigned_by) values (p_room_id, student_row.user_id, caller) returning id into resident_id;
  return resident_id;
end;
$$;
revoke all on function public.landlord_assign_room_resident(uuid,text) from public;
grant execute on function public.landlord_assign_room_resident(uuid,text) to anon, authenticated;

create or replace function public.student_respond_room_assignment(p_assignment_id uuid, p_accept boolean)
returns void language plpgsql security definer set search_path = public as $$
declare caller text := auth.jwt() ->> 'sub'; assignment_row public.hostel_room_residents%rowtype; room_row public.hostel_rooms%rowtype; people_count integer;
begin
  select a.* into assignment_row from public.hostel_room_residents a where a.id = p_assignment_id and a.student_user_id = caller for update;
  if not found or assignment_row.status <> 'invited' then raise exception 'This room assignment is no longer awaiting your response'; end if;
  if p_accept then
    select r.* into room_row from public.hostel_rooms r where r.id = assignment_row.room_id for update;
    select count(*) into people_count from public.hostel_room_residents where room_id = room_row.id and status = 'active';
    if people_count >= room_row.sharing_capacity then raise exception 'The room is already at its allowed capacity'; end if;
    update public.hostel_room_residents set status = 'active', updated_at = now() where id = p_assignment_id;
    update public.hostel_rooms set availability_status = 'occupied' where id = room_row.id;
  else
    update public.hostel_room_residents set status = 'declined', updated_at = now() where id = p_assignment_id;
  end if;
end;
$$;
revoke all on function public.student_respond_room_assignment(uuid,boolean) from public;
grant execute on function public.student_respond_room_assignment(uuid,boolean) to anon, authenticated;

create or replace function public.landlord_room_directory(p_search text default '', p_rent_status text default 'all')
returns table (student_user_id text, full_name text, registration_number text, phone text, whatsapp text, hostel_id uuid, hostel_name text, room_id uuid, room_number text, rent_status text, balance_kes bigint)
language plpgsql security definer set search_path = public as $$
declare caller_email text := lower(coalesce(auth.jwt() ->> 'email','')); caller_id text := auth.jwt() ->> 'sub'; term text := trim(coalesce(p_search,'')); filter_status text := lower(trim(coalesce(p_rent_status,'all')));
begin
  if (caller_email = 'barasasido@gmail.com' and coalesce(auth.jwt() ->> 'email_verified','false') <> 'true')
     or (caller_email <> 'barasasido@gmail.com' and not exists (select 1 from public.landlord_profiles l where l.user_id = caller_id and l.verification_status = 'approved')) then raise exception 'Approved landlord or accommodation manager access required' using errcode = '42501'; end if;
  if filter_status not in ('all','paid','unpaid','partial','overdue') then raise exception 'Unknown rent payment filter'; end if;
  return query
  select s.user_id, s.full_name, s.registration_number, s.phone, s.whatsapp, h.id, h.name, r.id, r.room_number,
    coalesce(latest.status,'unpaid')::text, coalesce(latest.balance_kes,0)::bigint
  from public.hostel_room_residents a
  join public.hostel_rooms r on r.id = a.room_id
  join public.hostel_listings h on h.id = r.hostel_id
  join public.student_profiles s on s.user_id = a.student_user_id
  left join lateral (
    select case when sum(c.amount_kes - c.amount_paid_kes) <= 0 then 'paid'
      when bool_or(c.status = 'overdue' and c.amount_kes > c.amount_paid_kes) then 'overdue'
      when sum(c.amount_paid_kes) > 0 then 'partial' else 'unpaid' end as status,
      sum(greatest(c.amount_kes - c.amount_paid_kes,0)) as balance_kes
    from public.hostel_room_charges c where c.room_id = r.id and c.student_user_id = s.user_id and c.charge_type = 'rent' and c.status <> 'cancelled'
  ) latest on true
  where a.status = 'active' and (caller_email = 'barasasido@gmail.com' or h.landlord_user_id = caller_id)
    and (filter_status = 'all' or coalesce(latest.status,'unpaid') = filter_status)
    and (term = '' or concat_ws(' ',s.full_name,s.registration_number,r.room_number,h.name,h.area) ilike '%' || term || '%')
  order by h.name, r.room_number, s.full_name limit 200;
end;
$$;
revoke all on function public.landlord_room_directory(text,text) from public;
grant execute on function public.landlord_room_directory(text,text) to anon, authenticated;

create table if not exists public.hostel_room_charges (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.hostel_rooms(id) on delete restrict,
  student_user_id text not null references public.student_profiles(user_id) on delete restrict,
  charge_type text not null check (charge_type in ('rent','deposit')),
  period_label text not null,
  amount_kes integer not null check (amount_kes > 0),
  amount_paid_kes integer not null default 0 check (amount_paid_kes >= 0 and amount_paid_kes <= amount_kes),
  due_date date not null,
  status text not null default 'unpaid' check (status in ('unpaid','partial','paid','overdue','cancelled')),
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (room_id, student_user_id, charge_type, period_label)
);
create index if not exists hostel_room_charges_lookup_idx on public.hostel_room_charges(room_id, student_user_id, status, due_date);
alter table public.hostel_room_charges enable row level security;
create policy "Students read their own room charges" on public.hostel_room_charges for select to anon, authenticated using (student_user_id = (auth.jwt() ->> 'sub'));
create policy "Landlords read charges for own rooms" on public.hostel_room_charges for select to anon, authenticated using (
  exists (select 1 from public.hostel_rooms r join public.hostel_listings h on h.id = r.hostel_id where r.id = room_id and h.landlord_user_id = (auth.jwt() ->> 'sub'))
);
create policy "Manager reads all room charges" on public.hostel_room_charges for select to anon, authenticated using (
  lower(coalesce(auth.jwt() ->> 'email','')) = 'barasasido@gmail.com' and coalesce(auth.jwt() ->> 'email_verified','false') = 'true'
);

create table if not exists public.hostel_room_payment_records (
  id uuid primary key default gen_random_uuid(),
  charge_id uuid not null references public.hostel_room_charges(id) on delete restrict,
  amount_kes integer not null check (amount_kes > 0),
  payment_method text not null check (payment_method in ('cash','bank','mpesa','paystack')),
  payment_reference text,
  recorded_by text not null,
  paid_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
alter table public.hostel_room_payment_records enable row level security;
create policy "Students read their room payment receipts" on public.hostel_room_payment_records for select to anon, authenticated using (
  exists (select 1 from public.hostel_room_charges c where c.id = charge_id and c.student_user_id = (auth.jwt() ->> 'sub'))
);
create policy "Landlords read payment receipts for their rooms" on public.hostel_room_payment_records for select to anon, authenticated using (
  exists (select 1 from public.hostel_room_charges c join public.hostel_rooms r on r.id = c.room_id join public.hostel_listings h on h.id = r.hostel_id where c.id = charge_id and h.landlord_user_id = (auth.jwt() ->> 'sub'))
);
create policy "Manager reads all room payment receipts" on public.hostel_room_payment_records for select to anon, authenticated using (
  lower(coalesce(auth.jwt() ->> 'email','')) = 'barasasido@gmail.com' and coalesce(auth.jwt() ->> 'email_verified','false') = 'true'
);

create or replace function public.landlord_create_room_charge(p_room_id uuid, p_student_user_id text, p_charge_type text, p_period_label text, p_due_date date)
returns uuid language plpgsql security definer set search_path = public as $$
declare caller text := auth.jwt() ->> 'sub'; room_row public.hostel_rooms%rowtype; hostel_owner text; fee integer; result_id uuid;
begin
  select r.* into room_row from public.hostel_rooms r where r.id = p_room_id;
  select h.landlord_user_id into hostel_owner from public.hostel_listings h where h.id = room_row.hostel_id;
  if hostel_owner is distinct from caller then raise exception 'You can only add charges for your own hostel rooms'; end if;
  if not exists (select 1 from public.hostel_room_residents a where a.room_id = p_room_id and a.student_user_id = p_student_user_id and a.status = 'active') then raise exception 'Select an active resident assigned to this room'; end if;
  if p_charge_type not in ('rent','deposit') then raise exception 'Choose rent or deposit'; end if;
  fee := case when p_charge_type = 'deposit' then room_row.deposit_kes else room_row.rent_kes end;
  if fee <= 0 then raise exception 'This room does not have a positive amount for that charge'; end if;
  insert into public.hostel_room_charges(room_id,student_user_id,charge_type,period_label,amount_kes,due_date,created_by)
    values(p_room_id,p_student_user_id,p_charge_type,trim(p_period_label),fee,p_due_date,caller) returning id into result_id;
  return result_id;
end;
$$;
revoke all on function public.landlord_create_room_charge(uuid,text,text,text,date) from public;
grant execute on function public.landlord_create_room_charge(uuid,text,text,text,date) to anon, authenticated;

create or replace function public.landlord_record_room_payment(p_charge_id uuid, p_amount_kes integer, p_method text, p_reference text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare caller text := auth.jwt() ->> 'sub'; charge public.hostel_room_charges%rowtype; owner_id text; record_id uuid; next_paid integer;
begin
  select c.* into charge from public.hostel_room_charges c where c.id = p_charge_id for update;
  if not found then raise exception 'Charge not found'; end if;
  select h.landlord_user_id into owner_id from public.hostel_rooms r join public.hostel_listings h on h.id = r.hostel_id where r.id = charge.room_id;
  if owner_id is distinct from caller then raise exception 'Only this room’s landlord can record a manual payment'; end if;
  if p_method not in ('cash','bank','mpesa') then raise exception 'Manual payments must be cash, bank, or M-Pesa'; end if;
  if p_amount_kes < 1 or charge.amount_paid_kes + p_amount_kes > charge.amount_kes then raise exception 'Payment amount exceeds the remaining balance'; end if;
  insert into public.hostel_room_payment_records(charge_id,amount_kes,payment_method,payment_reference,recorded_by)
    values(p_charge_id,p_amount_kes,p_method,nullif(trim(p_reference),''),caller) returning id into record_id;
  next_paid := charge.amount_paid_kes + p_amount_kes;
  update public.hostel_room_charges set amount_paid_kes = next_paid, status = case when next_paid = amount_kes then 'paid' when next_paid > 0 then 'partial' else 'unpaid' end, updated_at = now() where id = p_charge_id;
  return record_id;
end;
$$;
revoke all on function public.landlord_record_room_payment(uuid,integer,text,text) from public;
grant execute on function public.landlord_record_room_payment(uuid,integer,text,text) to anon, authenticated;

create table if not exists public.hostel_bookings (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.hostel_rooms(id) on delete restrict,
  student_user_id text not null references public.student_profiles(user_id) on delete restrict,
  occupants_count smallint not null default 1 check (occupants_count between 1 and 12),
  requested_start date not null,
  message text,
  status text not null default 'requested' check (status in ('requested','awaiting_deposit','confirmed','declined','cancelled','expired')),
  deposit_amount_kes integer not null check (deposit_amount_kes >= 0),
  reservation_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists hostel_booking_one_live_per_room on public.hostel_bookings(room_id) where status in ('awaiting_deposit','confirmed');
create unique index if not exists hostel_booking_one_student_request_per_room on public.hostel_bookings(room_id,student_user_id) where status in ('requested','awaiting_deposit','confirmed');
alter table public.hostel_bookings enable row level security;
create policy "Students read and request their own bookings" on public.hostel_bookings for select to anon, authenticated using (student_user_id = (auth.jwt() ->> 'sub'));
create policy "Landlords read bookings for own rooms" on public.hostel_bookings for select to anon, authenticated using (
  exists (select 1 from public.hostel_rooms r join public.hostel_listings h on h.id = r.hostel_id where r.id = room_id and h.landlord_user_id = (auth.jwt() ->> 'sub'))
);
create policy "Manager reads all hostel bookings" on public.hostel_bookings for select to anon, authenticated using (
  lower(coalesce(auth.jwt() ->> 'email','')) = 'barasasido@gmail.com' and coalesce(auth.jwt() ->> 'email_verified','false') = 'true'
);

create or replace function public.student_request_whole_room(p_room_id uuid, p_occupants_count integer, p_requested_start date, p_message text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare caller text := auth.jwt() ->> 'sub'; room_row public.hostel_rooms%rowtype; listing_status text; requested_id uuid; active_count integer;
begin
  if not exists (select 1 from public.student_profiles s where s.user_id = caller) then raise exception 'Complete your student profile before booking'; end if;
  select r.* into room_row from public.hostel_rooms r where r.id = p_room_id for update;
  if not found then raise exception 'This room does not exist'; end if;
  select h.listing_status into listing_status from public.hostel_listings h where h.id = room_row.hostel_id;
  if listing_status <> 'approved' then raise exception 'This hostel is not approved for student bookings'; end if;
  if room_row.availability_status <> 'available' then raise exception 'This room is not currently available'; end if;
  if p_occupants_count < 1 or p_occupants_count > room_row.sharing_capacity then raise exception 'The group size exceeds this room’s capacity'; end if;
  select count(*) into active_count from public.hostel_room_residents a where a.room_id = p_room_id and a.status in ('invited','active');
  if active_count > 0 then raise exception 'This room already has a resident or pending resident assignment'; end if;
  insert into public.hostel_bookings(room_id,student_user_id,occupants_count,requested_start,message,deposit_amount_kes)
    values(p_room_id,caller,p_occupants_count,p_requested_start,nullif(trim(p_message),''),room_row.deposit_kes) returning id into requested_id;
  return requested_id;
end;
$$;
revoke all on function public.student_request_whole_room(uuid,integer,date,text) from public;
grant execute on function public.student_request_whole_room(uuid,integer,date,text) to anon, authenticated;

create or replace function public.landlord_decide_room_booking(p_booking_id uuid, p_accept boolean)
returns void language plpgsql security definer set search_path = public as $$
declare caller text := auth.jwt() ->> 'sub'; booking public.hostel_bookings%rowtype; room_row public.hostel_rooms%rowtype; owner_id text;
begin
  select b.* into booking from public.hostel_bookings b where b.id = p_booking_id for update;
  if not found or booking.status <> 'requested' then raise exception 'This request is no longer pending'; end if;
  select r.* into room_row from public.hostel_rooms r where r.id = booking.room_id for update;
  select h.landlord_user_id into owner_id from public.hostel_listings h where h.id = room_row.hostel_id;
  if owner_id is distinct from caller then raise exception 'Only the hostel landlord can decide this request'; end if;
  if p_accept then
    if room_row.availability_status <> 'available' or exists(select 1 from public.hostel_bookings b where b.room_id = room_row.id and b.status in ('awaiting_deposit','confirmed')) then raise exception 'Another booking already reserved this room'; end if;
    if exists(select 1 from public.hostel_room_residents a where a.room_id = room_row.id and a.status in ('invited','active')) then raise exception 'This room already has residents'; end if;
    if booking.occupants_count > room_row.sharing_capacity then raise exception 'The requested group is larger than the room capacity'; end if;
    update public.hostel_bookings set status = 'awaiting_deposit', reservation_expires_at = now() + interval '24 hours', updated_at = now() where id = p_booking_id;
    update public.hostel_rooms set availability_status = 'reserved' where id = room_row.id;
  else
    update public.hostel_bookings set status = 'declined', updated_at = now() where id = p_booking_id;
  end if;
end;
$$;
revoke all on function public.landlord_decide_room_booking(uuid,boolean) from public;
grant execute on function public.landlord_decide_room_booking(uuid,boolean) to anon, authenticated;

create table if not exists public.hostel_holiday_storage_requests (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.hostel_rooms(id) on delete restrict,
  student_user_id text not null references public.student_profiles(user_id) on delete restrict,
  booking_id uuid references public.hostel_bookings(id) on delete restrict,
  items_description text not null,
  storage_start date not null,
  storage_end date not null,
  fee_amount_kes integer check (fee_amount_kes is null or fee_amount_kes >= 0),
  status text not null default 'requested' check (status in ('requested','approved','declined','awaiting_payment','paid','stored','collected','cancelled')),
  landlord_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (storage_end >= storage_start)
);
alter table public.hostel_holiday_storage_requests enable row level security;
create policy "Students read own holiday storage requests" on public.hostel_holiday_storage_requests for select to anon, authenticated using (student_user_id = (auth.jwt() ->> 'sub'));
create policy "Landlords read holiday storage requests for own rooms" on public.hostel_holiday_storage_requests for select to anon, authenticated using (
  exists(select 1 from public.hostel_rooms r join public.hostel_listings h on h.id = r.hostel_id where r.id = room_id and h.landlord_user_id = (auth.jwt() ->> 'sub'))
);
create policy "Manager reads all holiday storage requests" on public.hostel_holiday_storage_requests for select to anon, authenticated using (
  lower(coalesce(auth.jwt() ->> 'email','')) = 'barasasido@gmail.com' and coalesce(auth.jwt() ->> 'email_verified','false') = 'true'
);

create or replace function public.landlord_room_inventory(p_search text default '', p_availability text default 'all')
returns table(room_id uuid, hostel_id uuid, hostel_name text, room_number text, room_type text, rent_kes integer, rent_period text, deposit_kes integer, availability_status text, sharing_capacity integer, current_residents bigint)
language plpgsql security definer set search_path = public as $$
declare caller text := auth.jwt() ->> 'sub'; term text := trim(coalesce(p_search,'')); filter_availability text := lower(trim(coalesce(p_availability,'all')));
begin
  if not exists (select 1 from public.landlord_profiles l where l.user_id = caller and l.verification_status = 'approved') then raise exception 'Approved landlord access required' using errcode = '42501'; end if;
  if filter_availability not in ('all','available','reserved','occupied','unavailable','maintenance') then raise exception 'Unknown room status'; end if;
  return query select r.id,h.id,h.name,r.room_number,r.room_type,r.rent_kes,r.rent_period,r.deposit_kes,r.availability_status,r.sharing_capacity,
    (select count(*) from public.hostel_room_residents a where a.room_id = r.id and a.status = 'active')
  from public.hostel_rooms r join public.hostel_listings h on h.id = r.hostel_id
  where h.landlord_user_id = caller and h.listing_status = 'approved'
    and (filter_availability = 'all' or r.availability_status = filter_availability)
    and (term = '' or concat_ws(' ',h.name,h.area,r.room_number,r.room_type) ilike '%' || term || '%')
  order by h.name,r.room_number limit 300;
end;
$$;
revoke all on function public.landlord_room_inventory(text,text) from public;
grant execute on function public.landlord_room_inventory(text,text) to anon, authenticated;

create or replace function public.landlord_end_room_residency(p_assignment_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare caller text := auth.jwt() ->> 'sub'; assignment public.hostel_room_residents%rowtype; owner_id text; remaining_count integer;
begin
  select a.* into assignment from public.hostel_room_residents a where a.id = p_assignment_id for update;
  if not found or assignment.status <> 'active' then raise exception 'Active room assignment not found'; end if;
  select h.landlord_user_id into owner_id from public.hostel_rooms r join public.hostel_listings h on h.id = r.hostel_id where r.id = assignment.room_id for update of r;
  if owner_id is distinct from caller then raise exception 'Only the landlord can end this room assignment'; end if;
  update public.hostel_room_residents set status = 'ended', end_date = current_date, updated_at = now() where id = p_assignment_id;
  select count(*) into remaining_count from public.hostel_room_residents where room_id = assignment.room_id and status in ('active','invited');
  if remaining_count = 0 then update public.hostel_rooms set availability_status = 'available' where id = assignment.room_id and availability_status = 'occupied'; end if;
end;
$$;
revoke all on function public.landlord_end_room_residency(uuid) from public;
grant execute on function public.landlord_end_room_residency(uuid) to anon, authenticated;

create or replace function public.student_request_holiday_storage(p_room_id uuid, p_items_description text, p_storage_start date, p_storage_end date)
returns uuid language plpgsql security definer set search_path = public as $$
declare caller text := auth.jwt() ->> 'sub'; request_id uuid;
begin
  if p_storage_end < p_storage_start or length(trim(coalesce(p_items_description,''))) < 5 then raise exception 'Add the items and a valid storage period'; end if;
  if not exists (select 1 from public.hostel_room_residents a where a.room_id = p_room_id and a.student_user_id = caller and a.status = 'active') then raise exception 'Holiday storage is available to a current resident of the room'; end if;
  insert into public.hostel_holiday_storage_requests(room_id,student_user_id,items_description,storage_start,storage_end)
    values(p_room_id,caller,trim(p_items_description),p_storage_start,p_storage_end) returning id into request_id;
  return request_id;
end;
$$;
revoke all on function public.student_request_holiday_storage(uuid,text,date,date) from public;
grant execute on function public.student_request_holiday_storage(uuid,text,date,date) to anon, authenticated;

create or replace function public.landlord_decide_holiday_storage(p_request_id uuid, p_approve boolean, p_fee_kes integer default null, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare caller text := auth.jwt() ->> 'sub'; request_row public.hostel_holiday_storage_requests%rowtype; owner_id text;
begin
  select q.* into request_row from public.hostel_holiday_storage_requests q where q.id = p_request_id for update;
  if not found or request_row.status <> 'requested' then raise exception 'This storage request is no longer pending'; end if;
  select h.landlord_user_id into owner_id from public.hostel_rooms r join public.hostel_listings h on h.id = r.hostel_id where r.id = request_row.room_id;
  if owner_id is distinct from caller then raise exception 'Only the hostel landlord can decide this request'; end if;
  if p_approve and (p_fee_kes is null or p_fee_kes < 0) then raise exception 'Set a valid storage fee'; end if;
  update public.hostel_holiday_storage_requests set status = case when p_approve then 'awaiting_payment' else 'declined' end,
    fee_amount_kes = case when p_approve then p_fee_kes else null end, landlord_note = nullif(trim(coalesce(p_note,'')),''), updated_at = now() where id = p_request_id;
end;
$$;
revoke all on function public.landlord_decide_holiday_storage(uuid,boolean,integer,text) from public;
grant execute on function public.landlord_decide_holiday_storage(uuid,boolean,integer,text) to anon, authenticated;
