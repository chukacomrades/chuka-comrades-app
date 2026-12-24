-- Restore booking records too: visit and deposit workflows depend on them.
create table if not exists public.hostel_bookings(
 id uuid primary key default gen_random_uuid(),room_id uuid not null references public.hostel_rooms(id) on delete restrict,
 student_user_id text not null references public.student_profiles(user_id) on delete restrict,
 occupants_count smallint not null default 1 check(occupants_count between 1 and 12),requested_start date not null,message text,
 status text not null default 'requested' check(status in ('requested','awaiting_deposit','confirmed','declined','cancelled','expired')),
 deposit_amount_kes integer not null check(deposit_amount_kes>=0),reservation_expires_at timestamptz,
 created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
create unique index if not exists hostel_booking_one_live_per_room on public.hostel_bookings(room_id) where status in ('awaiting_deposit','confirmed');
create unique index if not exists hostel_booking_one_student_request_per_room on public.hostel_bookings(room_id,student_user_id) where status in ('requested','awaiting_deposit','confirmed');
alter table public.hostel_bookings enable row level security;
grant select on public.hostel_bookings to authenticated;
drop policy if exists "Students read and request their own bookings" on public.hostel_bookings;
create policy "Students read and request their own bookings" on public.hostel_bookings for select to authenticated using(student_user_id=auth.jwt()->>'sub');
drop policy if exists "Landlords read bookings for own rooms" on public.hostel_bookings;
create policy "Landlords read bookings for own rooms" on public.hostel_bookings for select to authenticated using(exists(select 1 from public.hostel_rooms r join public.hostel_listings h on h.id=r.hostel_id where r.id=room_id and h.landlord_user_id=auth.jwt()->>'sub'));
drop policy if exists "Manager reads all hostel bookings" on public.hostel_bookings;
create policy "Manager reads all hostel bookings" on public.hostel_bookings for select to authenticated using(lower(coalesce(auth.jwt()->>'email',''))='barasasido@gmail.com' and coalesce(auth.jwt()->>'email_verified','false')='true');

create table if not exists public.hostel_booking_members(
 id uuid primary key default gen_random_uuid(),booking_id uuid not null references public.hostel_bookings(id) on delete cascade,
 student_user_id text not null references public.student_profiles(user_id) on delete restrict,
 status text not null default 'invited' check(status in ('invited','accepted','declined')),is_requester boolean not null default false,
 created_at timestamptz not null default now(),responded_at timestamptz,unique(booking_id,student_user_id)
);
create index if not exists hostel_booking_members_student_status_idx on public.hostel_booking_members(student_user_id,status);
alter table public.hostel_booking_members enable row level security;
grant select on public.hostel_booking_members to authenticated;
drop policy if exists "Students read their group booking invitations" on public.hostel_booking_members;
create policy "Students read their group booking invitations" on public.hostel_booking_members for select to authenticated using(student_user_id=auth.jwt()->>'sub');
drop policy if exists "Landlords read members of their bookings" on public.hostel_booking_members;
create policy "Landlords read members of their bookings" on public.hostel_booking_members for select to authenticated using(exists(select 1 from public.hostel_bookings b join public.hostel_rooms r on r.id=b.room_id join public.hostel_listings h on h.id=r.hostel_id where b.id=booking_id and h.landlord_user_id=auth.jwt()->>'sub'));
drop policy if exists "Manager reads group booking members" on public.hostel_booking_members;
create policy "Manager reads group booking members" on public.hostel_booking_members for select to authenticated using(lower(coalesce(auth.jwt()->>'email',''))='barasasido@gmail.com' and coalesce(auth.jwt()->>'email_verified','false')='true');-- Repair the resident assignment relation if an earlier reset left the table missing.
create table if not exists public.hostel_room_residents (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.hostel_rooms(id) on delete restrict,
  student_user_id text not null references public.student_profiles(user_id) on delete restrict,
  assigned_by text not null,
  status text not null default 'invited' check(status in ('invited','active','declined','ended')),
  start_date date not null default current_date,
  end_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check(end_date is null or end_date>=start_date)
);
create unique index if not exists hostel_room_resident_one_current on public.hostel_room_residents(room_id,student_user_id) where status in ('invited','active');
create index if not exists hostel_room_residents_student_idx on public.hostel_room_residents(student_user_id,status);
alter table public.hostel_room_residents enable row level security;
grant select on public.hostel_room_residents to authenticated;
drop policy if exists "Students see their room assignments" on public.hostel_room_residents;
create policy "Students see their room assignments" on public.hostel_room_residents for select to authenticated using(student_user_id=auth.jwt()->>'sub');
drop policy if exists "Landlords see residents of their rooms" on public.hostel_room_residents;
create policy "Landlords see residents of their rooms" on public.hostel_room_residents for select to authenticated using(exists(select 1 from public.hostel_rooms r join public.hostel_listings h on h.id=r.hostel_id where r.id=room_id and h.landlord_user_id=auth.jwt()->>'sub'));
drop policy if exists "Manager sees all room assignments" on public.hostel_room_residents;
create policy "Manager sees all room assignments" on public.hostel_room_residents for select to authenticated using(lower(coalesce(auth.jwt()->>'email',''))='barasasido@gmail.com' and coalesce(auth.jwt()->>'email_verified','false')='true');

-- A visit request is separate from a booking and never locks room availability.
create table if not exists public.hostel_room_visit_requests(
 id uuid primary key default gen_random_uuid(),room_id uuid not null references public.hostel_rooms(id) on delete cascade,
 student_user_id text not null references public.student_profiles(user_id) on delete cascade,
 requested_visit date not null,message text,status text not null default 'pending' check(status in ('pending','accepted','declined','cancelled','completed')),
 created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
create unique index if not exists one_pending_room_visit_per_student on public.hostel_room_visit_requests(room_id,student_user_id) where status='pending';
alter table public.hostel_room_visit_requests enable row level security;
grant select on public.hostel_room_visit_requests to authenticated;
drop policy if exists "Students read own room visit requests" on public.hostel_room_visit_requests;
create policy "Students read own room visit requests" on public.hostel_room_visit_requests for select to authenticated using(student_user_id=auth.jwt()->>'sub');
drop policy if exists "Landlords read visits for own rooms" on public.hostel_room_visit_requests;
create policy "Landlords read visits for own rooms" on public.hostel_room_visit_requests for select to authenticated using(exists(select 1 from public.hostel_rooms r join public.hostel_listings h on h.id=r.hostel_id where r.id=room_id and h.landlord_user_id=auth.jwt()->>'sub'));
create or replace function public.student_request_room_visit(p_room_id uuid,p_visit_date date,p_message text default null)
returns uuid language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub'; visit_id uuid;
begin
 if caller is null or not exists(select 1 from public.student_profiles where user_id=caller) then raise exception 'Complete your student profile before requesting a visit'; end if;
 if p_visit_date<current_date then raise exception 'Choose today or a future date for your visit'; end if;
 if not exists(select 1 from public.hostel_rooms r join public.hostel_listings h on h.id=r.hostel_id where r.id=p_room_id and h.listing_status='approved') then raise exception 'This room is not listed'; end if;
 insert into public.hostel_room_visit_requests(room_id,student_user_id,requested_visit,message) values(p_room_id,caller,p_visit_date,nullif(trim(coalesce(p_message,'')),'')) returning id into visit_id;
 return visit_id;
exception when unique_violation then raise exception 'You already have a pending visit request for this room';
end $$;
revoke all on function public.student_request_room_visit(uuid,date,text) from public,anon;
grant execute on function public.student_request_room_visit(uuid,date,text) to authenticated;

-- A room is advertised as booked only after confirmed deposit assignment.
create or replace function public.public_hostel_room_residents(p_hostel_ids uuid[])
returns table(room_id uuid,student_name text,registration_number text)
language sql stable security definer set search_path=public as $$
 select r.id,s.full_name,s.registration_number from public.hostel_room_residents a
 join public.hostel_rooms r on r.id=a.room_id join public.hostel_listings h on h.id=r.hostel_id
 join public.student_profiles s on s.user_id=a.student_user_id
 where h.id=any(coalesce(p_hostel_ids,array[]::uuid[])) and h.listing_status='approved' and a.status='active'
 and exists(select 1 from public.hostel_bookings b where b.room_id=r.id and b.status='confirmed')
$$;
revoke all on function public.public_hostel_room_residents(uuid[]) from public;
grant execute on function public.public_hostel_room_residents(uuid[]) to anon,authenticated;
