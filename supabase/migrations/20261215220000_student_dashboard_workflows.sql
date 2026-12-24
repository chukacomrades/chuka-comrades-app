-- Student issue reporting with a seven-day landlord-first escalation path.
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
create policy "Students read their own accommodation issues" on public.hostel_issues for select to authenticated using(student_user_id=auth.jwt()->>'sub');
create policy "Landlords read issues for own hostels" on public.hostel_issues for select to authenticated using(landlord_user_id=auth.jwt()->>'sub');
create policy "Accommodation manager reads officer issues" on public.hostel_issues for select to authenticated using(lower(coalesce(auth.jwt()->>'email',''))='barasasido@gmail.com' and coalesce(auth.jwt()->>'email_verified','false')='true');

create table if not exists public.hostel_issue_messages(
  id uuid primary key default gen_random_uuid(), issue_id uuid not null references public.hostel_issues(id) on delete cascade,
  sender_user_id text not null, sender_role text not null check(sender_role in ('student','landlord','officer')),
  message text not null, created_at timestamptz not null default now()
);
alter table public.hostel_issue_messages enable row level security;
create policy "Issue participants read issue messages" on public.hostel_issue_messages for select to authenticated using(exists(select 1 from public.hostel_issues i where i.id=issue_id and (i.student_user_id=auth.jwt()->>'sub' or i.landlord_user_id=auth.jwt()->>'sub' or (lower(coalesce(auth.jwt()->>'email',''))='barasasido@gmail.com' and coalesce(auth.jwt()->>'email_verified','false')='true'))));

create or replace function public.student_report_hostel_issue(p_room_id uuid,p_category text,p_title text,p_description text,p_direct_to_officer boolean default false)
returns uuid language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub'; owner_id text; issue_id uuid; issue_target text; issue_status text;
begin
  if length(trim(coalesce(p_title,'')))<4 or length(trim(coalesce(p_description,'')))<10 then raise exception 'Add a clear title and at least 10 characters describing the issue'; end if;
  if p_category not in ('maintenance','roommate','landlord','security','other') then raise exception 'Choose a valid issue category'; end if;
  if not exists(select 1 from public.hostel_room_residents where room_id=p_room_id and student_user_id=caller and status='active') then raise exception 'Only a current resident can report a room issue'; end if;
  select h.landlord_user_id into owner_id from public.hostel_rooms r join public.hostel_listings h on h.id=r.hostel_id where r.id=p_room_id;
  issue_target:=case when p_direct_to_officer then 'officer' else 'landlord' end;
  issue_status:=case when p_direct_to_officer then 'officer_review' else 'awaiting_landlord' end;
  insert into public.hostel_issues(room_id,student_user_id,landlord_user_id,category,title,description,target,status)
    values(p_room_id,caller,owner_id,p_category,trim(p_title),trim(p_description),issue_target,issue_status) returning id into issue_id;
  insert into public.hostel_issue_messages(issue_id,sender_user_id,sender_role,message) values(issue_id,caller,'student',trim(p_description));
  return issue_id;
end $$;
revoke all on function public.student_report_hostel_issue(uuid,text,text,text,boolean) from public,anon;
grant execute on function public.student_report_hostel_issue(uuid,text,text,text,boolean) to authenticated;

create or replace function public.student_issue_history()
returns table(issue_id uuid,room_id uuid,hostel_name text,room_number text,category text,title text,description text,target text,status text,created_at timestamptz,updated_at timestamptz)
language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub';
begin
  update public.hostel_issues set status='escalated',updated_at=now() where student_user_id=caller and target='landlord' and status in ('awaiting_landlord','awaiting_student') and created_at<=now()-interval '7 days';
  return query select i.id,i.room_id,h.name,r.room_number,i.category,i.title,i.description,i.target,i.status,i.created_at,i.updated_at from public.hostel_issues i join public.hostel_rooms r on r.id=i.room_id join public.hostel_listings h on h.id=r.hostel_id where i.student_user_id=caller order by i.created_at desc limit 100;
end $$;
revoke all on function public.student_issue_history() from public,anon;
grant execute on function public.student_issue_history() to authenticated;

create or replace function public.landlord_issue_queue()
returns table(issue_id uuid,room_id uuid,hostel_name text,room_number text,student_name text,registration_number text,category text,title text,description text,target text,status text,created_at timestamptz)
language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub';
begin
  update public.hostel_issues set status='escalated',updated_at=now() where landlord_user_id=caller and target='landlord' and status in ('awaiting_landlord','awaiting_student') and created_at<=now()-interval '7 days';
  return query select i.id,i.room_id,h.name,r.room_number,s.full_name,s.registration_number,i.category,i.title,i.description,i.target,i.status,i.created_at from public.hostel_issues i join public.hostel_rooms r on r.id=i.room_id join public.hostel_listings h on h.id=r.hostel_id join public.student_profiles s on s.user_id=i.student_user_id where i.landlord_user_id=caller and i.status in ('awaiting_landlord','awaiting_student','resolved','closed') order by i.created_at desc limit 200;
end $$;
revoke all on function public.landlord_issue_queue() from public,anon;
grant execute on function public.landlord_issue_queue() to authenticated;

create or replace function public.landlord_reply_hostel_issue(p_issue_id uuid,p_message text,p_resolve boolean default false)
returns void language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub'; issue public.hostel_issues%rowtype;
begin
  select * into issue from public.hostel_issues where id=p_issue_id for update;
  if not found or issue.landlord_user_id is distinct from caller then raise exception 'This is not an issue for your hostel' using errcode='42501'; end if;
  if issue.status not in ('awaiting_landlord','awaiting_student','resolved') then raise exception 'This issue is not currently assigned to the landlord'; end if;
  if length(trim(coalesce(p_message,'')))<2 then raise exception 'Write a response before submitting'; end if;
  insert into public.hostel_issue_messages(issue_id,sender_user_id,sender_role,message) values(p_issue_id,caller,'landlord',trim(p_message));
  update public.hostel_issues set status=case when p_resolve then 'resolved' else 'awaiting_student' end,last_response_at=now(),resolved_at=case when p_resolve then now() else null end,updated_at=now() where id=p_issue_id;
end $$;
revoke all on function public.landlord_reply_hostel_issue(uuid,text,boolean) from public,anon;
grant execute on function public.landlord_reply_hostel_issue(uuid,text,boolean) to authenticated;

create or replace function public.manager_issue_queue()
returns table(issue_id uuid,room_id uuid,hostel_name text,room_number text,student_name text,registration_number text,landlord_name text,category text,title text,description text,target text,status text,created_at timestamptz)
language plpgsql security definer set search_path=public as $$
begin
  if lower(coalesce(auth.jwt()->>'email',''))<>'barasasido@gmail.com' or coalesce(auth.jwt()->>'email_verified','false')<>'true' then raise exception 'Verified accommodation manager access required' using errcode='42501'; end if;
  update public.hostel_issues set status='escalated',updated_at=now() where target='landlord' and status in ('awaiting_landlord','awaiting_student') and created_at<=now()-interval '7 days';
  return query select i.id,i.room_id,h.name,r.room_number,s.full_name,s.registration_number,l.full_name,i.category,i.title,i.description,i.target,i.status,i.created_at from public.hostel_issues i join public.hostel_rooms r on r.id=i.room_id join public.hostel_listings h on h.id=r.hostel_id join public.student_profiles s on s.user_id=i.student_user_id join public.landlord_profiles l on l.user_id=i.landlord_user_id where i.target='officer' or i.status='escalated' order by i.created_at asc limit 300;
end $$;
revoke all on function public.manager_issue_queue() from public,anon;
grant execute on function public.manager_issue_queue() to authenticated;

create or replace function public.manager_reply_hostel_issue(p_issue_id uuid,p_message text,p_resolve boolean default false)
returns void language plpgsql security definer set search_path=public as $$
declare issue public.hostel_issues%rowtype; caller text:=auth.jwt()->>'sub';
begin
  if lower(coalesce(auth.jwt()->>'email',''))<>'barasasido@gmail.com' or coalesce(auth.jwt()->>'email_verified','false')<>'true' then raise exception 'Verified accommodation manager access required' using errcode='42501'; end if;
  select * into issue from public.hostel_issues where id=p_issue_id for update;
  if not found or not (issue.target='officer' or issue.status='escalated') then raise exception 'This issue is not assigned to the accommodation manager'; end if;
  if length(trim(coalesce(p_message,'')))<2 then raise exception 'Write a response before submitting'; end if;
  insert into public.hostel_issue_messages(issue_id,sender_user_id,sender_role,message) values(p_issue_id,caller,'officer',trim(p_message));
  update public.hostel_issues set status=case when p_resolve then 'resolved' else 'awaiting_student' end,last_response_at=now(),resolved_at=case when p_resolve then now() else null end,updated_at=now() where id=p_issue_id;
end $$;
revoke all on function public.manager_reply_hostel_issue(uuid,text,boolean) from public,anon;
grant execute on function public.manager_reply_hostel_issue(uuid,text,boolean) to authenticated;

-- Student room-link request for an existing tenancy: hostel is selected and room number is exact.
create table if not exists public.student_room_link_requests(
  id uuid primary key default gen_random_uuid(),hostel_id uuid not null references public.hostel_listings(id) on delete restrict,room_id uuid not null references public.hostel_rooms(id) on delete restrict,
  student_user_id text not null references public.student_profiles(user_id) on delete restrict,landlord_user_id text not null references public.landlord_profiles(user_id) on delete restrict,
  status text not null default 'requested' check(status in ('requested','approved','declined','cancelled')),created_at timestamptz not null default now(),updated_at timestamptz not null default now(),assignment_id uuid references public.hostel_room_residents(id) on delete set null
);
create unique index if not exists student_one_pending_room_link on public.student_room_link_requests(student_user_id,room_id) where status='requested';
alter table public.student_room_link_requests enable row level security;
create policy "Students read their room link requests" on public.student_room_link_requests for select to authenticated using(student_user_id=auth.jwt()->>'sub');
create policy "Landlords read room link requests for own properties" on public.student_room_link_requests for select to authenticated using(landlord_user_id=auth.jwt()->>'sub');

create or replace function public.student_request_existing_room(p_hostel_id uuid,p_room_number text)
returns uuid language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub'; room public.hostel_rooms%rowtype; owner_id text; request_id uuid;
begin
  if not exists(select 1 from public.student_profiles where user_id=caller) then raise exception 'Complete your student profile first'; end if;
  select r.* into room from public.hostel_rooms r where r.hostel_id=p_hostel_id and upper(r.room_number)=upper(trim(p_room_number)) for update;
  if not found then raise exception 'No room with that exact room number exists in the selected hostel'; end if;
  select landlord_user_id into owner_id from public.hostel_listings where id=p_hostel_id and listing_status='approved';
  if owner_id is null then raise exception 'Choose an approved hostel'; end if;
  if room.availability_status in ('reserved','unavailable','maintenance') then raise exception 'This room cannot receive a resident request right now'; end if;
  if exists(select 1 from public.hostel_room_residents where room_id=room.id and student_user_id=caller and status in ('active','invited')) then raise exception 'You already have an active or pending assignment for this room'; end if;
  insert into public.student_room_link_requests(hostel_id,room_id,student_user_id,landlord_user_id) values(p_hostel_id,room.id,caller,owner_id) returning id into request_id;
  return request_id;
end $$;
revoke all on function public.student_request_existing_room(uuid,text) from public,anon;
grant execute on function public.student_request_existing_room(uuid,text) to authenticated;

create or replace function public.landlord_room_link_queue()
returns table(request_id uuid,room_id uuid,hostel_name text,room_number text,student_user_id text,student_name text,registration_number text,phone text,whatsapp text,created_at timestamptz)
language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub';
begin
  return query select q.id,q.room_id,h.name,r.room_number,s.user_id,s.full_name,s.registration_number,s.phone,s.whatsapp,q.created_at from public.student_room_link_requests q join public.hostel_listings h on h.id=q.hostel_id join public.hostel_rooms r on r.id=q.room_id join public.student_profiles s on s.user_id=q.student_user_id where q.landlord_user_id=caller and q.status='requested' order by q.created_at limit 200;
end $$;
revoke all on function public.landlord_room_link_queue() from public,anon;
grant execute on function public.landlord_room_link_queue() to authenticated;

create or replace function public.landlord_decide_room_link_request(p_request_id uuid,p_approve boolean)
returns void language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub'; q public.student_room_link_requests%rowtype; room public.hostel_rooms%rowtype; residents integer; assignment uuid;
begin
  select * into q from public.student_room_link_requests where id=p_request_id for update;
  if not found or q.landlord_user_id is distinct from caller or q.status<>'requested' then raise exception 'This room-link request is not yours or is no longer pending'; end if;
  if not p_approve then update public.student_room_link_requests set status='declined',updated_at=now() where id=p_request_id; return; end if;
  select * into room from public.hostel_rooms where id=q.room_id for update;
  select count(*) into residents from public.hostel_room_residents where room_id=q.room_id and status in ('invited','active');
  if residents>=room.sharing_capacity then raise exception 'This room has reached its listed capacity'; end if;
  insert into public.hostel_room_residents(room_id,student_user_id,assigned_by) values(q.room_id,q.student_user_id,caller) returning id into assignment;
  update public.student_room_link_requests set status='approved',assignment_id=assignment,updated_at=now() where id=p_request_id;
end $$;
revoke all on function public.landlord_decide_room_link_request(uuid,boolean) from public,anon;
grant execute on function public.landlord_decide_room_link_request(uuid,boolean) to authenticated;

-- Student-submitted payments are pending until landlord confirmation.
create table if not exists public.student_room_payment_submissions(
  id uuid primary key default gen_random_uuid(),charge_id uuid not null references public.hostel_room_charges(id) on delete restrict,
  student_user_id text not null references public.student_profiles(user_id) on delete restrict,amount_kes integer not null check(amount_kes>0),
  payment_method text not null check(payment_method in ('mpesa','bank','cash')),payment_reference text,status text not null default 'pending' check(status in ('pending','confirmed','rejected')),
  landlord_note text,submitted_at timestamptz not null default now(),decided_at timestamptz,decided_by text
);
alter table public.student_room_payment_submissions enable row level security;
create policy "Students read their payment submissions" on public.student_room_payment_submissions for select to authenticated using(student_user_id=auth.jwt()->>'sub');
create policy "Landlords read payment submissions for own rooms" on public.student_room_payment_submissions for select to authenticated using(exists(select 1 from public.hostel_room_charges c join public.hostel_rooms r on r.id=c.room_id join public.hostel_listings h on h.id=r.hostel_id where c.id=charge_id and h.landlord_user_id=auth.jwt()->>'sub'));
create policy "Manager reads student payment submissions" on public.student_room_payment_submissions for select to authenticated using(lower(coalesce(auth.jwt()->>'email',''))='barasasido@gmail.com' and coalesce(auth.jwt()->>'email_verified','false')='true');

create or replace function public.student_submit_room_payment(p_charge_id uuid,p_amount_kes integer,p_method text,p_reference text default null)
returns uuid language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub'; charge public.hostel_room_charges%rowtype; submission uuid; pending integer;
begin
  select * into charge from public.hostel_room_charges where id=p_charge_id for update;
  if not found or charge.student_user_id is distinct from caller then raise exception 'This charge does not belong to you'; end if;
  if p_method not in ('mpesa','bank','cash') or p_amount_kes<1 then raise exception 'Enter a valid payment amount and method'; end if;
  select coalesce(sum(amount_kes),0) into pending from public.student_room_payment_submissions where charge_id=p_charge_id and status='pending';
  if charge.amount_paid_kes+pending+p_amount_kes>charge.amount_kes then raise exception 'This payment is higher than the outstanding balance after pending receipts'; end if;
  insert into public.student_room_payment_submissions(charge_id,student_user_id,amount_kes,payment_method,payment_reference) values(p_charge_id,caller,p_amount_kes,p_method,nullif(trim(p_reference),'')) returning id into submission;
  return submission;
end $$;
revoke all on function public.student_submit_room_payment(uuid,integer,text,text) from public,anon;
grant execute on function public.student_submit_room_payment(uuid,integer,text,text) to authenticated;

create or replace function public.landlord_review_student_payment(p_submission_id uuid,p_confirm boolean,p_note text default null)
returns void language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub'; sub public.student_room_payment_submissions%rowtype; charge public.hostel_room_charges%rowtype; owner_id text; next_paid integer;
begin
  select * into sub from public.student_room_payment_submissions where id=p_submission_id for update;
  if not found or sub.status<>'pending' then raise exception 'This receipt is no longer awaiting confirmation'; end if;
  select c.* into charge from public.hostel_room_charges c where c.id=sub.charge_id for update;
  select h.landlord_user_id into owner_id from public.hostel_rooms r join public.hostel_listings h on h.id=r.hostel_id where r.id=charge.room_id;
  if owner_id is distinct from caller then raise exception 'Only this room’s landlord can confirm the receipt'; end if;
  if p_confirm then
    if charge.amount_paid_kes+sub.amount_kes>charge.amount_kes then raise exception 'The amount now exceeds the remaining balance'; end if;
    insert into public.hostel_room_payment_records(charge_id,amount_kes,payment_method,payment_reference,recorded_by) values(sub.charge_id,sub.amount_kes,sub.payment_method,sub.payment_reference,caller);
    next_paid:=charge.amount_paid_kes+sub.amount_kes;
    update public.hostel_room_charges set amount_paid_kes=next_paid,status=case when next_paid=amount_kes then 'paid' when next_paid>0 then 'partial' else 'unpaid' end,updated_at=now() where id=charge.id;
  end if;
  update public.student_room_payment_submissions set status=case when p_confirm then 'confirmed' else 'rejected' end,landlord_note=nullif(trim(coalesce(p_note,'')),''),decided_at=now(),decided_by=caller where id=p_submission_id;
end $$;
revoke all on function public.landlord_review_student_payment(uuid,boolean,text) from public,anon;
grant execute on function public.landlord_review_student_payment(uuid,boolean,text) to authenticated;

create or replace function public.landlord_payment_confirmation_queue()
returns table(submission_id uuid,charge_id uuid,student_user_id text,student_name text,registration_number text,hostel_name text,room_number text,charge_type text,period_label text,amount_kes integer,payment_method text,payment_reference text,submitted_at timestamptz)
language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub';
begin
  return query select p.id,c.id,s.user_id,s.full_name,s.registration_number,h.name,r.room_number,c.charge_type,c.period_label,p.amount_kes,p.payment_method,p.payment_reference,p.submitted_at from public.student_room_payment_submissions p join public.hostel_room_charges c on c.id=p.charge_id join public.student_profiles s on s.user_id=p.student_user_id join public.hostel_rooms r on r.id=c.room_id join public.hostel_listings h on h.id=r.hostel_id where h.landlord_user_id=caller and p.status='pending' order by p.submitted_at limit 200;
end $$;
revoke all on function public.landlord_payment_confirmation_queue() from public,anon;
grant execute on function public.landlord_payment_confirmation_queue() to authenticated;
