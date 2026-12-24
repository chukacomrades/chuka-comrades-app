create or replace function public.student_reply_hostel_issue(p_issue_id uuid,p_message text)
returns void language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub'; issue public.hostel_issues%rowtype; next_status text;
begin
  select * into issue from public.hostel_issues where id=p_issue_id and student_user_id=caller for update;
  if not found or issue.status not in ('awaiting_student','escalated','officer_review','awaiting_landlord') then raise exception 'This issue is not open for a student update'; end if;
  if length(trim(coalesce(p_message,'')))<2 then raise exception 'Write an update before sending'; end if;
  insert into public.hostel_issue_messages(issue_id,sender_user_id,sender_role,message) values(p_issue_id,caller,'student',trim(p_message));
  next_status:=case when issue.target='officer' then 'officer_review' when issue.status='escalated' then 'escalated' else 'awaiting_landlord' end;
  update public.hostel_issues set status=next_status,last_response_at=now(),updated_at=now() where id=p_issue_id;
end $$;
revoke all on function public.student_reply_hostel_issue(uuid,text) from public,anon;
grant execute on function public.student_reply_hostel_issue(uuid,text) to authenticated;

create table if not exists public.hostel_move_out_requests(
  id uuid primary key default gen_random_uuid(),assignment_id uuid not null references public.hostel_room_residents(id) on delete restrict,
  room_id uuid not null references public.hostel_rooms(id) on delete restrict,student_user_id text not null references public.student_profiles(user_id) on delete restrict,
  landlord_user_id text not null references public.landlord_profiles(user_id) on delete restrict,planned_move_date date not null,reason text not null,
  status text not null default 'requested' check(status in ('requested','approved','declined','completed','cancelled')),
  student_note text,landlord_note text,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),completed_at timestamptz
);
create unique index if not exists hostel_move_out_one_open_request on public.hostel_move_out_requests(assignment_id) where status in ('requested','approved');
alter table public.hostel_move_out_requests enable row level security;
create policy "Students read their move-out requests" on public.hostel_move_out_requests for select to authenticated using(student_user_id=auth.jwt()->>'sub');
create policy "Landlords read move-out requests for own rooms" on public.hostel_move_out_requests for select to authenticated using(landlord_user_id=auth.jwt()->>'sub');
create policy "Manager reads move-out requests" on public.hostel_move_out_requests for select to authenticated using(lower(coalesce(auth.jwt()->>'email',''))='barasasido@gmail.com' and coalesce(auth.jwt()->>'email_verified','false')='true');

create or replace function public.student_request_move_out(p_assignment_id uuid,p_planned_move_date date,p_reason text,p_note text default null)
returns uuid language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub'; assignment public.hostel_room_residents%rowtype; owner_id text; request_id uuid;
begin
  select * into assignment from public.hostel_room_residents where id=p_assignment_id and student_user_id=caller and status='active' for update;
  if not found then raise exception 'Choose one of your current room assignments'; end if;
  if p_planned_move_date<current_date or length(trim(coalesce(p_reason,'')))<3 then raise exception 'Choose a valid move date and give a reason'; end if;
  select h.landlord_user_id into owner_id from public.hostel_rooms r join public.hostel_listings h on h.id=r.hostel_id where r.id=assignment.room_id;
  insert into public.hostel_move_out_requests(assignment_id,room_id,student_user_id,landlord_user_id,planned_move_date,reason,student_note)
    values(assignment.id,assignment.room_id,caller,owner_id,p_planned_move_date,trim(p_reason),nullif(trim(p_note),'')) returning id into request_id;
  return request_id;
end $$;
revoke all on function public.student_request_move_out(uuid,date,text,text) from public,anon;
grant execute on function public.student_request_move_out(uuid,date,text,text) to authenticated;

create or replace function public.student_move_out_history()
returns table(request_id uuid,assignment_id uuid,room_id uuid,hostel_name text,room_number text,planned_move_date date,reason text,status text,landlord_note text,created_at timestamptz)
language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub';
begin
  return query select q.id,q.assignment_id,q.room_id,h.name,r.room_number,q.planned_move_date,q.reason,q.status,q.landlord_note,q.created_at from public.hostel_move_out_requests q join public.hostel_rooms r on r.id=q.room_id join public.hostel_listings h on h.id=r.hostel_id where q.student_user_id=caller order by q.created_at desc limit 100;
end $$;
revoke all on function public.student_move_out_history() from public,anon;
grant execute on function public.student_move_out_history() to authenticated;

create or replace function public.landlord_move_out_queue()
returns table(request_id uuid,assignment_id uuid,room_id uuid,hostel_name text,room_number text,student_name text,registration_number text,planned_move_date date,reason text,student_note text,status text,created_at timestamptz)
language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub';
begin
  return query select q.id,q.assignment_id,q.room_id,h.name,r.room_number,s.full_name,s.registration_number,q.planned_move_date,q.reason,q.student_note,q.status,q.created_at from public.hostel_move_out_requests q join public.hostel_rooms r on r.id=q.room_id join public.hostel_listings h on h.id=r.hostel_id join public.student_profiles s on s.user_id=q.student_user_id where q.landlord_user_id=caller and q.status in ('requested','approved') order by q.planned_move_date limit 200;
end $$;
revoke all on function public.landlord_move_out_queue() from public,anon;
grant execute on function public.landlord_move_out_queue() to authenticated;

create or replace function public.landlord_decide_move_out(p_request_id uuid,p_approve boolean,p_note text default null)
returns void language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub'; request public.hostel_move_out_requests%rowtype;
begin
  select * into request from public.hostel_move_out_requests where id=p_request_id for update;
  if not found or request.landlord_user_id is distinct from caller or request.status<>'requested' then raise exception 'This move request is not pending for your hostel'; end if;
  update public.hostel_move_out_requests set status=case when p_approve then 'approved' else 'declined' end,landlord_note=nullif(trim(coalesce(p_note,'')),''),updated_at=now() where id=p_request_id;
end $$;
revoke all on function public.landlord_decide_move_out(uuid,boolean,text) from public,anon;
grant execute on function public.landlord_decide_move_out(uuid,boolean,text) to authenticated;

create or replace function public.landlord_complete_move_out(p_request_id uuid)
returns void language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub'; request public.hostel_move_out_requests%rowtype; residents integer;
begin
  select * into request from public.hostel_move_out_requests where id=p_request_id for update;
  if not found or request.landlord_user_id is distinct from caller or request.status<>'approved' then raise exception 'Only an approved move-out request can be completed'; end if;
  update public.hostel_room_residents set status='ended',end_date=current_date,updated_at=now() where id=request.assignment_id and status='active';
  if not found then raise exception 'The student is no longer an active resident in this room'; end if;
  select count(*) into residents from public.hostel_room_residents where room_id=request.room_id and status in ('active','invited');
  if residents=0 and not exists(select 1 from public.hostel_bookings where room_id=request.room_id and status in ('awaiting_deposit','confirmed')) then update public.hostel_rooms set availability_status='available' where id=request.room_id;
  elsif residents>0 then update public.hostel_rooms set availability_status='occupied' where id=request.room_id;
  else update public.hostel_rooms set availability_status='reserved' where id=request.room_id; end if;
  update public.hostel_move_out_requests set status='completed',completed_at=now(),updated_at=now() where id=p_request_id;
end $$;
revoke all on function public.landlord_complete_move_out(uuid) from public,anon;
grant execute on function public.landlord_complete_move_out(uuid) to authenticated;
