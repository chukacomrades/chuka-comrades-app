-- Enforce subscription access for new bookings at the database boundary.
create or replace function public.enforce_active_student_booking_access()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  student_id text;
begin
  if auth.role() = 'service_role' then return new; end if;

  if tg_table_name = 'hostel_issue_messages' then
    if to_jsonb(new)->>'sender_role' <> 'student' then return new; end if;
    student_id := to_jsonb(new)->>'sender_user_id';
  elsif tg_table_name = 'hostel_booking_members' then
    if to_jsonb(new)->>'status' <> 'accepted' then return new; end if;
    student_id := to_jsonb(new)->>'student_user_id';
  elsif tg_table_name = 'hostel_room_residents' then
    if to_jsonb(new)->>'status' <> 'active' then return new; end if;
    student_id := to_jsonb(new)->>'student_user_id';
  else
    student_id := to_jsonb(new)->>tg_argv[0];
  end if;

  -- Staff and service workflows can act on a student's behalf. This guard
  -- applies when the student is creating or accepting their own booking.
  if student_id is distinct from auth.jwt()->>'sub' then return new; end if;
  if not exists (
    select 1 from public.student_subscription_access a
    where a.user_id = student_id
      and (a.trial_ends_at > now() or a.paid_until > now())
  ) then
    raise exception 'Active student access is required to create or accept a booking. Renew your accommodation plan to continue.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_active_student_booking_access() from public, anon, authenticated;

drop policy if exists "Verified landlords update own unsubmitted hostel media" on storage.objects;
create policy "Verified landlords update own unsubmitted hostel media"
on storage.objects for update to anon, authenticated
using (
  bucket_id='hostel-listings'
  and (storage.foldername(name))[1]=(auth.jwt()->>'sub')
  and exists(select 1 from public.landlord_profiles l where l.user_id=(auth.jwt()->>'sub') and l.verification_status='approved')
  and exists(select 1 from public.hostel_listings h join public.hostel_rooms r on r.hostel_id=h.id
    where h.id::text=(storage.foldername(name))[2] and r.id::text=(storage.foldername(name))[3]
      and h.landlord_user_id=(auth.jwt()->>'sub') and h.listing_status='awaiting_payment')
)
with check (
  bucket_id='hostel-listings'
  and (storage.foldername(name))[1]=(auth.jwt()->>'sub')
  and exists(select 1 from public.hostel_listings h join public.hostel_rooms r on r.hostel_id=h.id
    where h.id::text=(storage.foldername(name))[2] and r.id::text=(storage.foldername(name))[3]
      and h.landlord_user_id=(auth.jwt()->>'sub') and h.listing_status='awaiting_payment')
);

drop trigger if exists require_active_student_access_booking on public.hostel_bookings;
create trigger require_active_student_access_booking before insert on public.hostel_bookings
for each row execute function public.enforce_active_student_booking_access('student_user_id');

drop trigger if exists require_active_student_access_group_member on public.hostel_booking_members;
create trigger require_active_student_access_group_member before insert or update on public.hostel_booking_members
for each row execute function public.enforce_active_student_booking_access();

drop trigger if exists require_active_student_access_room_resident on public.hostel_room_residents;
create trigger require_active_student_access_room_resident before update of status on public.hostel_room_residents
for each row execute function public.enforce_active_student_booking_access();

-- Repair the grouped booking array initializer flagged by Supabase DB lint.
create or replace function public.student_request_whole_room_group(
  p_room_id uuid,
  p_occupants_count integer,
  p_requested_start date,
  p_message text default null,
  p_registration_numbers text[] default '{}'
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  caller text := auth.jwt()->>'sub';
  room_row public.hostel_rooms%rowtype;
  booking_id uuid;
  my_reg text;
  reg text;
  invitee_id text;
  seen text[] := array[]::text[];
begin
  if not exists(select 1 from public.student_profiles where user_id=caller) then
    raise exception 'Complete your student profile before booking';
  end if;
  select upper(registration_number) into my_reg from public.student_profiles where user_id=caller;
  if p_occupants_count <> coalesce(cardinality(p_registration_numbers),0)+1 then
    raise exception 'Group size must match your account plus the invited registration numbers';
  end if;
  if p_requested_start < current_date then raise exception 'Choose a move-in date that is today or later'; end if;
  select * into room_row from public.hostel_rooms where id=p_room_id for update;
  if not found then raise exception 'This room does not exist'; end if;
  if room_row.availability_status <> 'available' or not exists(
    select 1 from public.hostel_listings where id=room_row.hostel_id and listing_status='approved'
  ) then raise exception 'This room is not available to book'; end if;
  if p_occupants_count < 1 or p_occupants_count > room_row.sharing_capacity then
    raise exception 'The group size exceeds this room capacity';
  end if;
  if exists(select 1 from public.hostel_room_residents where room_id=p_room_id and status in ('invited','active')) then
    raise exception 'This room already has residents or pending assignments';
  end if;
  insert into public.hostel_bookings(room_id,student_user_id,occupants_count,requested_start,message,deposit_amount_kes)
    values(p_room_id,caller,p_occupants_count,p_requested_start,nullif(trim(p_message),''),room_row.deposit_kes)
    returning id into booking_id;
  insert into public.hostel_booking_members(booking_id,student_user_id,status,is_requester,responded_at)
    values(booking_id,caller,'accepted',true,now());
  foreach reg in array coalesce(p_registration_numbers,array[]::text[]) loop
    reg:=upper(trim(reg));
    if reg='' or reg=my_reg or reg=any(seen) then
      raise exception 'Group member registration numbers must be unique and must not include your own';
    end if;
    seen:=array_append(seen,reg);
    select user_id into invitee_id from public.student_profiles where upper(registration_number)=reg;
    if invitee_id is null then raise exception 'No registered student matches registration number %',reg; end if;
    insert into public.hostel_booking_members(booking_id,student_user_id,status)
      values(booking_id,invitee_id,'invited');
  end loop;
  return booking_id;
end;
$$;
revoke all on function public.student_request_whole_room_group(uuid,integer,date,text,text[]) from public, anon;
grant execute on function public.student_request_whole_room_group(uuid,integer,date,text,text[]) to authenticated;

-- Escalate landlord-first issues even when nobody opens a dashboard.
create or replace function public.escalate_overdue_hostel_issues()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare affected integer;
begin
  update public.hostel_issues
  set status='escalated', updated_at=now()
  where target='landlord'
    and status in ('awaiting_landlord','awaiting_student')
    and created_at <= now()-interval '7 days';
  get diagnostics affected = row_count;
  return affected;
end;
$$;
revoke all on function public.escalate_overdue_hostel_issues() from public, anon, authenticated;

create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;
do $$
declare existing_job bigint;
begin
  select jobid into existing_job from cron.job where jobname='chuka-hostel-issue-escalation' limit 1;
  if existing_job is not null then perform cron.unschedule(existing_job); end if;
  perform cron.schedule(
    'chuka-hostel-issue-escalation',
    '*/15 * * * *',
    'select public.escalate_overdue_hostel_issues();'
  );
end;
$$;
