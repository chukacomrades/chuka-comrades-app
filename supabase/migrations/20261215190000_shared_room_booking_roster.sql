create table if not exists public.hostel_booking_members (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.hostel_bookings(id) on delete cascade,
  student_user_id text not null references public.student_profiles(user_id) on delete restrict,
  status text not null default 'invited' check (status in ('invited','accepted','declined')),
  is_requester boolean not null default false,
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  unique (booking_id, student_user_id)
);
create index if not exists hostel_booking_members_student_status_idx on public.hostel_booking_members(student_user_id,status);
alter table public.hostel_booking_members enable row level security;
create policy "Students read their group booking invitations" on public.hostel_booking_members for select to authenticated using (student_user_id = (auth.jwt() ->> 'sub'));
create policy "Landlords read members of their bookings" on public.hostel_booking_members for select to authenticated using (
  exists(select 1 from public.hostel_bookings b join public.hostel_rooms r on r.id=b.room_id join public.hostel_listings h on h.id=r.hostel_id where b.id=booking_id and h.landlord_user_id=(auth.jwt()->>'sub'))
);
create policy "Manager reads group booking members" on public.hostel_booking_members for select to authenticated using (
  lower(coalesce(auth.jwt()->>'email',''))='barasasido@gmail.com' and coalesce(auth.jwt()->>'email_verified','false')='true'
);

create or replace function public.student_request_whole_room_group(p_room_id uuid,p_occupants_count integer,p_requested_start date,p_message text default null,p_registration_numbers text[] default '{}')
returns uuid language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub'; room_row public.hostel_rooms%rowtype; booking_id uuid; my_reg text; reg text; invitee_id text; seen text[]:='{}';
begin
  if not exists(select 1 from public.student_profiles where user_id=caller) then raise exception 'Complete your student profile before booking'; end if;
  select upper(registration_number) into my_reg from public.student_profiles where user_id=caller;
  if p_occupants_count <> coalesce(cardinality(p_registration_numbers),0)+1 then raise exception 'Group size must match your account plus the invited registration numbers'; end if;
  if p_requested_start < current_date then raise exception 'Choose a move-in date that is today or later'; end if;
  select * into room_row from public.hostel_rooms where id=p_room_id for update;
  if not found then raise exception 'This room does not exist'; end if;
  if room_row.availability_status <> 'available' or not exists(select 1 from public.hostel_listings where id=room_row.hostel_id and listing_status='approved') then raise exception 'This room is not available to book'; end if;
  if p_occupants_count < 1 or p_occupants_count > room_row.sharing_capacity then raise exception 'The group size exceeds this room capacity'; end if;
  if exists(select 1 from public.hostel_room_residents where room_id=p_room_id and status in ('invited','active')) then raise exception 'This room already has residents or pending assignments'; end if;
  insert into public.hostel_bookings(room_id,student_user_id,occupants_count,requested_start,message,deposit_amount_kes)
    values(p_room_id,caller,p_occupants_count,p_requested_start,nullif(trim(p_message),''),room_row.deposit_kes) returning id into booking_id;
  insert into public.hostel_booking_members(booking_id,student_user_id,status,is_requester,responded_at) values(booking_id,caller,'accepted',true,now());
  foreach reg in array coalesce(p_registration_numbers,'{}') loop
    reg:=upper(trim(reg));
    if reg='' or reg=my_reg or reg=any(seen) then raise exception 'Group member registration numbers must be unique and must not include your own'; end if;
    seen:=array_append(seen,reg);
    select user_id into invitee_id from public.student_profiles where upper(registration_number)=reg;
    if invitee_id is null then raise exception 'No registered student matches registration number %',reg; end if;
    insert into public.hostel_booking_members(booking_id,student_user_id,status) values(booking_id,invitee_id,'invited');
  end loop;
  return booking_id;
end $$;
revoke all on function public.student_request_whole_room_group(uuid,integer,date,text,text[]) from public,anon;
grant execute on function public.student_request_whole_room_group(uuid,integer,date,text,text[]) to authenticated;

create or replace function public.student_booking_invites()
returns table(member_id uuid,booking_id uuid,hostel_name text,room_number text,requester_name text,requested_start date,occupants_count smallint,member_status text)
language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub';
begin
  return query select m.id,b.id,h.name,r.room_number,owner.full_name,b.requested_start,b.occupants_count,m.status
  from public.hostel_booking_members m join public.hostel_bookings b on b.id=m.booking_id join public.hostel_rooms r on r.id=b.room_id join public.hostel_listings h on h.id=r.hostel_id join public.student_profiles owner on owner.user_id=b.student_user_id
  where m.student_user_id=caller and m.status='invited' and b.status='requested';
end $$;
revoke all on function public.student_booking_invites() from public,anon;
grant execute on function public.student_booking_invites() to authenticated;

create or replace function public.student_respond_booking_invitation(p_member_id uuid,p_accept boolean)
returns void language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub'; member_row public.hostel_booking_members%rowtype;
begin
  select * into member_row from public.hostel_booking_members where id=p_member_id and student_user_id=caller for update;
  if not found or member_row.status<>'invited' then raise exception 'This group invitation is no longer pending'; end if;
  update public.hostel_booking_members set status=case when p_accept then 'accepted' else 'declined' end,responded_at=now() where id=p_member_id;
end $$;
revoke all on function public.student_respond_booking_invitation(uuid,boolean) from public,anon;
grant execute on function public.student_respond_booking_invitation(uuid,boolean) to authenticated;

create or replace function public.landlord_booking_queue_grouped()
returns table(booking_id uuid,room_id uuid,hostel_name text,area text,room_number text,student_user_id text,student_name text,registration_number text,phone text,whatsapp text,occupants_count smallint,requested_start date,message text,status text,deposit_amount_kes integer,reservation_expires_at timestamptz,created_at timestamptz,group_members jsonb)
language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub';
begin
  return query select b.id,r.id,h.name,h.area,r.room_number,s.user_id,s.full_name,s.registration_number,s.phone,s.whatsapp,b.occupants_count,b.requested_start,b.message,b.status,b.deposit_amount_kes,b.reservation_expires_at,b.created_at,
    coalesce((select jsonb_agg(jsonb_build_object('name',gs.full_name,'registration_number',gs.registration_number,'phone',gs.phone,'status',gm.status,'is_requester',gm.is_requester) order by gm.is_requester desc,gs.full_name) from public.hostel_booking_members gm join public.student_profiles gs on gs.user_id=gm.student_user_id where gm.booking_id=b.id),'[]'::jsonb)
  from public.hostel_bookings b join public.hostel_rooms r on r.id=b.room_id join public.hostel_listings h on h.id=r.hostel_id join public.student_profiles s on s.user_id=b.student_user_id
  where h.landlord_user_id=caller and exists(select 1 from public.landlord_profiles lp where lp.user_id=caller and lp.verification_status='approved')
  order by b.created_at desc limit 200;
end $$;
revoke all on function public.landlord_booking_queue_grouped() from public,anon;
grant execute on function public.landlord_booking_queue_grouped() to authenticated;

create or replace function public.landlord_decide_room_booking(p_booking_id uuid,p_accept boolean)
returns void language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub'; booking public.hostel_bookings%rowtype; room_row public.hostel_rooms%rowtype; owner_id text; accepted_members integer;
begin
  select * into booking from public.hostel_bookings where id=p_booking_id for update;
  if not found or booking.status<>'requested' then raise exception 'This request is no longer pending'; end if;
  select * into room_row from public.hostel_rooms where id=booking.room_id for update;
  select landlord_user_id into owner_id from public.hostel_listings where id=room_row.hostel_id;
  if owner_id is distinct from caller then raise exception 'Only the hostel landlord can decide this request'; end if;
  if p_accept then
    select count(*) into accepted_members from public.hostel_booking_members where booking_id=p_booking_id and status='accepted';
    if accepted_members<>booking.occupants_count then raise exception 'Every student in the group must accept the invitation before the landlord can reserve this room'; end if;
    if room_row.availability_status<>'available' or exists(select 1 from public.hostel_bookings where room_id=room_row.id and status in ('awaiting_deposit','confirmed')) or exists(select 1 from public.hostel_room_residents where room_id=room_row.id and status in ('invited','active')) then raise exception 'Another booking or resident already reserved this room'; end if;
    update public.hostel_bookings set status='awaiting_deposit',reservation_expires_at=now()+interval '24 hours',updated_at=now() where id=p_booking_id;
    update public.hostel_rooms set availability_status='reserved' where id=room_row.id;
    update public.hostel_bookings set status='declined',updated_at=now() where room_id=room_row.id and id<>p_booking_id and status='requested';
  else update public.hostel_bookings set status='declined',updated_at=now() where id=p_booking_id;
  end if;
end $$;
revoke all on function public.landlord_decide_room_booking(uuid,boolean) from public,anon;
grant execute on function public.landlord_decide_room_booking(uuid,boolean) to authenticated;
