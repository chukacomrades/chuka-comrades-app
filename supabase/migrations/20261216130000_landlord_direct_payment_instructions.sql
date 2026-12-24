create table if not exists public.landlord_payment_instructions (
  landlord_user_id text primary key references public.landlord_profiles(user_id) on delete cascade,
  mpesa_instructions text,
  bank_instructions text,
  cash_instructions text,
  updated_at timestamptz not null default now(),
  constraint landlord_payment_instructions_nonempty check (
    coalesce(nullif(trim(mpesa_instructions), ''), nullif(trim(bank_instructions), ''), nullif(trim(cash_instructions), '')) is not null
  )
);

alter table public.landlord_payment_instructions enable row level security;

drop policy if exists "Landlord manages own payment instructions" on public.landlord_payment_instructions;
create policy "Landlord manages own payment instructions"
  on public.landlord_payment_instructions for all to authenticated
  using (landlord_user_id = (auth.jwt() ->> 'sub'))
  with check (landlord_user_id = (auth.jwt() ->> 'sub'));

drop policy if exists "Assigned students read landlord payment instructions" on public.landlord_payment_instructions;
create policy "Assigned students read landlord payment instructions"
  on public.landlord_payment_instructions for select to authenticated
  using (exists (
    select 1
    from public.hostel_listings h
    join public.hostel_rooms r on r.hostel_id = h.id
    join public.hostel_room_residents rr on rr.room_id = r.id
    where h.landlord_user_id = landlord_payment_instructions.landlord_user_id
      and rr.student_user_id = (auth.jwt() ->> 'sub')
      and rr.status = 'active'
  ));

grant select, insert, update, delete on public.landlord_payment_instructions to authenticated;
