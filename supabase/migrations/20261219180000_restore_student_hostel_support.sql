-- Restore hostel support tables if they were removed independently of migrations.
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
create unique index if not exists one_pending_holiday_storage_request
  on public.hostel_holiday_storage_requests(room_id,student_user_id)
  where status in ('requested','approved','awaiting_payment','paid','stored');
alter table public.hostel_holiday_storage_requests enable row level security;
grant select on public.hostel_holiday_storage_requests to authenticated;
drop policy if exists "Students read own holiday storage requests" on public.hostel_holiday_storage_requests;
create policy "Students read own holiday storage requests" on public.hostel_holiday_storage_requests for select to authenticated using(student_user_id=auth.jwt()->>'sub');
drop policy if exists "Landlords read holiday storage requests for own rooms" on public.hostel_holiday_storage_requests;
create policy "Landlords read holiday storage requests for own rooms" on public.hostel_holiday_storage_requests for select to authenticated using(exists(select 1 from public.hostel_rooms r join public.hostel_listings h on h.id=r.hostel_id where r.id=hostel_holiday_storage_requests.room_id and h.landlord_user_id=auth.jwt()->>'sub'));
drop policy if exists "Manager reads all holiday storage requests" on public.hostel_holiday_storage_requests;
create policy "Manager reads all holiday storage requests" on public.hostel_holiday_storage_requests for select to authenticated using(lower(coalesce(auth.jwt()->>'email',''))='barasasido@gmail.com' and coalesce(auth.jwt()->>'email_verified','false')='true');

create table if not exists public.hostel_issues (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.hostel_rooms(id) on delete restrict,
  student_user_id text not null references public.student_profiles(user_id) on delete restrict,
  landlord_user_id text not null references public.landlord_profiles(user_id) on delete restrict,
  category text not null check(category in ('maintenance','roommate','landlord','security','other')),
  title text not null,
  description text not null,
  target text not null check(target in ('landlord','officer')),
  status text not null default 'awaiting_landlord' check(status in ('awaiting_landlord','awaiting_student','officer_review','escalated','resolved','closed')),
  created_at timestamptz not null default now(),
  last_response_at timestamptz,
  resolved_at timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists hostel_issues_student_idx on public.hostel_issues(student_user_id,created_at desc);
create index if not exists hostel_issues_landlord_idx on public.hostel_issues(landlord_user_id,status,created_at);
alter table public.hostel_issues enable row level security;
grant select on public.hostel_issues to authenticated;
drop policy if exists "Students read their own accommodation issues" on public.hostel_issues;
create policy "Students read their own accommodation issues" on public.hostel_issues for select to authenticated using(student_user_id=auth.jwt()->>'sub');
drop policy if exists "Landlords read issues for own hostels" on public.hostel_issues;
drop policy if exists "Landlords read landlord-directed issues for own hostels" on public.hostel_issues;
create policy "Landlords read landlord-directed issues for own hostels" on public.hostel_issues for select to authenticated using(landlord_user_id=auth.jwt()->>'sub' and target='landlord');
drop policy if exists "Accommodation manager reads officer issues" on public.hostel_issues;
create policy "Accommodation manager reads officer issues" on public.hostel_issues for select to authenticated using(lower(coalesce(auth.jwt()->>'email',''))='barasasido@gmail.com' and coalesce(auth.jwt()->>'email_verified','false')='true');

create table if not exists public.hostel_issue_messages (
  id uuid primary key default gen_random_uuid(),
  issue_id uuid not null references public.hostel_issues(id) on delete cascade,
  sender_user_id text not null,
  sender_role text not null check(sender_role in ('student','landlord','officer')),
  message text not null,
  created_at timestamptz not null default now()
);
create index if not exists hostel_issue_messages_issue_idx on public.hostel_issue_messages(issue_id,created_at);
alter table public.hostel_issue_messages enable row level security;
grant select on public.hostel_issue_messages to authenticated;
drop policy if exists "Issue participants read issue messages" on public.hostel_issue_messages;
create policy "Issue participants read issue messages" on public.hostel_issue_messages for select to authenticated using(exists(select 1 from public.hostel_issues i where i.id=hostel_issue_messages.issue_id and (i.student_user_id=auth.jwt()->>'sub' or (i.landlord_user_id=auth.jwt()->>'sub' and i.target='landlord') or (lower(coalesce(auth.jwt()->>'email',''))='barasasido@gmail.com' and coalesce(auth.jwt()->>'email_verified','false')='true'))));

-- Give students a clear pending-to-approved-to-My-hostel status in the portal.
create or replace function public.student_hostel_bookings()
returns table(booking_id uuid,room_id uuid,hostel_name text,room_number text,area text,booking_status text,deposit_amount_kes integer,rent_kes integer,rent_period text,requested_start date,reservation_expires_at timestamptz,created_at timestamptz,is_my_hostel boolean)
language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub';
begin
 if caller is null or not exists(select 1 from public.student_profiles s where s.user_id=caller) then raise exception 'Complete your student profile before viewing bookings'; end if;
 return query select b.id,r.id,h.name,r.room_number,h.area,b.status,b.deposit_amount_kes,r.rent_kes,r.rent_period,b.requested_start,b.reservation_expires_at,b.created_at,
   (b.status='confirmed' and exists(select 1 from public.hostel_room_residents a where a.room_id=r.id and a.student_user_id=caller and a.status='active'))
 from public.hostel_bookings b join public.hostel_rooms r on r.id=b.room_id join public.hostel_listings h on h.id=r.hostel_id
 where b.student_user_id=caller or exists(select 1 from public.hostel_booking_members gm where gm.booking_id=b.id and gm.student_user_id=caller)
   or exists(select 1 from public.hostel_room_residents ar where ar.room_id=r.id and ar.student_user_id=caller and ar.status='active')
 order by b.created_at desc limit 100;
end $$;
revoke all on function public.student_hostel_bookings() from public,anon;
grant execute on function public.student_hostel_bookings() to authenticated;
