create table if not exists public.hostel_move_out_requests(
 id uuid primary key default gen_random_uuid(),
 assignment_id uuid not null references public.hostel_room_residents(id) on delete restrict,
 room_id uuid not null references public.hostel_rooms(id) on delete restrict,
 student_user_id text not null references public.student_profiles(user_id) on delete restrict,
 landlord_user_id text not null references public.landlord_profiles(user_id) on delete restrict,
 planned_move_date date not null,reason text not null,
 status text not null default 'requested' check(status in ('requested','approved','declined','completed','cancelled')),
 student_note text,landlord_note text,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),completed_at timestamptz
);
create unique index if not exists hostel_move_out_one_open_request on public.hostel_move_out_requests(assignment_id) where status in ('requested','approved');
alter table public.hostel_move_out_requests enable row level security;
grant select on public.hostel_move_out_requests to authenticated;
drop policy if exists "Students read their move-out requests" on public.hostel_move_out_requests;
create policy "Students read their move-out requests" on public.hostel_move_out_requests for select to authenticated using(student_user_id=auth.jwt()->>'sub');
drop policy if exists "Landlords read move-out requests for own rooms" on public.hostel_move_out_requests;
create policy "Landlords read move-out requests for own rooms" on public.hostel_move_out_requests for select to authenticated using(landlord_user_id=auth.jwt()->>'sub');
drop policy if exists "Manager reads move-out requests" on public.hostel_move_out_requests;
create policy "Manager reads move-out requests" on public.hostel_move_out_requests for select to authenticated using(lower(coalesce(auth.jwt()->>'email',''))='barasasido@gmail.com' and coalesce(auth.jwt()->>'email_verified','false')='true');

create or replace function public.landlord_move_out_queue()
returns table(request_id uuid,assignment_id uuid,room_id uuid,hostel_name text,room_number text,student_name text,registration_number text,planned_move_date date,reason text,student_note text,status text,created_at timestamptz)
language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub';
begin
 if not exists(select 1 from public.landlord_profiles lp where lp.user_id=caller and lp.verification_status='approved') then raise exception 'Approved landlord access required' using errcode='42501'; end if;
 return query select q.id,q.assignment_id,q.room_id,h.name,r.room_number,s.full_name,s.registration_number,q.planned_move_date,q.reason,q.student_note,q.status,q.created_at
 from public.hostel_move_out_requests q join public.hostel_rooms r on r.id=q.room_id join public.hostel_listings h on h.id=r.hostel_id join public.student_profiles s on s.user_id=q.student_user_id
 where q.landlord_user_id=caller and q.status in ('requested','approved') order by q.planned_move_date limit 200;
end $$;
revoke all on function public.landlord_move_out_queue() from public,anon;
grant execute on function public.landlord_move_out_queue() to authenticated;

create or replace function public.landlord_review_booking_deposit(p_submission_id uuid,p_confirm boolean,p_note text default null)
returns void language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub';submission public.hostel_booking_deposit_submissions%rowtype;booking public.hostel_bookings%rowtype;owner_id text;
begin
 if not exists(select 1 from public.landlord_profiles lp where lp.user_id=caller and lp.verification_status='approved') then raise exception 'Approved landlord access required' using errcode='42501'; end if;
 select * into submission from public.hostel_booking_deposit_submissions where id=p_submission_id for update;
 if not found or submission.status<>'pending' then raise exception 'This deposit report is no longer awaiting confirmation'; end if;
 perform public.expire_unpaid_room_bookings(null,caller);
 select * into booking from public.hostel_bookings where id=submission.booking_id for update;
 if not found or booking.status<>'awaiting_deposit' or booking.reservation_expires_at<=now() then raise exception 'This room reservation has expired; the room is available again'; end if;
 select h.landlord_user_id into owner_id from public.hostel_rooms r join public.hostel_listings h on h.id=r.hostel_id where r.id=booking.room_id;
 if owner_id is distinct from caller then raise exception 'Only this room’s landlord can review the deposit'; end if;
 if p_confirm and submission.amount_kes<>booking.deposit_amount_kes then raise exception 'The reported payment does not match the required booking deposit'; end if;
 update public.hostel_booking_deposit_submissions set status=case when p_confirm then 'confirmed' else 'rejected' end,landlord_note=nullif(trim(coalesce(p_note,'')),''),decided_at=now(),decided_by=caller where id=submission.id;
 if p_confirm then perform public.confirm_room_booking_after_deposit(booking.id,caller); end if;
end $$;
revoke all on function public.landlord_review_booking_deposit(uuid,boolean,text) from public,anon;
grant execute on function public.landlord_review_booking_deposit(uuid,boolean,text) to authenticated;
