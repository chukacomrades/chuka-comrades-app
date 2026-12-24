-- Restore deposit reports if the booking tables were removed outside migrations.
create table if not exists public.hostel_booking_deposit_submissions (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.hostel_bookings(id) on delete restrict,
  student_user_id text not null references public.student_profiles(user_id) on delete restrict,
  amount_kes integer not null check (amount_kes > 0),
  payment_method text not null check (payment_method in ('mpesa','bank','cash')),
  payment_reference text,
  proof_path text,
  status text not null default 'pending' check (status in ('pending','confirmed','rejected','expired','cancelled')),
  landlord_note text,
  submitted_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by text
);
create unique index if not exists one_pending_or_confirmed_booking_deposit
  on public.hostel_booking_deposit_submissions(booking_id) where status in ('pending','confirmed');
create index if not exists hostel_booking_deposit_submissions_student_idx
  on public.hostel_booking_deposit_submissions(student_user_id,submitted_at desc);
alter table public.hostel_booking_deposit_submissions enable row level security;
grant select on public.hostel_booking_deposit_submissions to authenticated;
drop policy if exists "Students read own booking deposit submissions" on public.hostel_booking_deposit_submissions;
create policy "Students read own booking deposit submissions" on public.hostel_booking_deposit_submissions
  for select to authenticated using (student_user_id=auth.jwt()->>'sub');
drop policy if exists "Landlords read booking deposit submissions for own rooms" on public.hostel_booking_deposit_submissions;
create policy "Landlords read booking deposit submissions for own rooms" on public.hostel_booking_deposit_submissions
  for select to authenticated using (exists(select 1 from public.hostel_bookings b join public.hostel_rooms r on r.id=b.room_id join public.hostel_listings h on h.id=r.hostel_id where b.id=hostel_booking_deposit_submissions.booking_id and h.landlord_user_id=auth.jwt()->>'sub'));

create or replace function public.landlord_room_visit_queue()
returns table(visit_id uuid,room_id uuid,hostel_name text,room_number text,student_name text,registration_number text,phone text,whatsapp text,requested_visit date,message text,status text,created_at timestamptz)
language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub';
begin
 if not exists(select 1 from public.landlord_profiles lp where lp.user_id=caller and lp.verification_status='approved') then raise exception 'Approved landlord access required' using errcode='42501'; end if;
 return query select v.id,r.id,h.name,r.room_number,s.full_name,s.registration_number,s.phone,s.whatsapp,v.requested_visit,v.message,v.status,v.created_at
 from public.hostel_room_visit_requests v join public.hostel_rooms r on r.id=v.room_id join public.hostel_listings h on h.id=r.hostel_id join public.student_profiles s on s.user_id=v.student_user_id
 where h.landlord_user_id=caller order by (v.status='pending') desc,v.requested_visit,v.created_at desc limit 200;
end $$;
revoke all on function public.landlord_room_visit_queue() from public,anon;
grant execute on function public.landlord_room_visit_queue() to authenticated;

create or replace function public.landlord_decide_room_visit(p_visit_id uuid,p_status text,p_note text default null)
returns void language plpgsql security definer set search_path=public as $$
declare caller text:=auth.jwt()->>'sub'; visit public.hostel_room_visit_requests%rowtype;
begin
 if p_status not in ('accepted','declined','completed') then raise exception 'Invalid visit decision'; end if;
 if not exists(select 1 from public.landlord_profiles lp where lp.user_id=caller and lp.verification_status='approved') then raise exception 'Approved landlord access required' using errcode='42501'; end if;
 select v.* into visit from public.hostel_room_visit_requests v join public.hostel_rooms r on r.id=v.room_id join public.hostel_listings h on h.id=r.hostel_id where v.id=p_visit_id and h.landlord_user_id=caller for update of v;
 if not found then raise exception 'Visit request was not found'; end if;
 if visit.status not in ('pending','accepted') then raise exception 'This visit request has already been closed'; end if;
 update public.hostel_room_visit_requests set status=p_status,message=case when nullif(trim(coalesce(p_note,'')),'') is null then message else concat_ws(E'\n',message,trim(p_note)) end,updated_at=now() where id=p_visit_id;
end $$;
revoke all on function public.landlord_decide_room_visit(uuid,text,text) from public,anon;
grant execute on function public.landlord_decide_room_visit(uuid,text,text) to authenticated;
