-- Ensure landlord direct-payment settings exist and store structured M-Pesa/bank details.
create table if not exists public.landlord_payment_instructions (
  landlord_user_id text primary key references public.landlord_profiles(user_id) on delete cascade,
  mpesa_instructions text,
  bank_instructions text,
  cash_instructions text,
  mpesa_enabled boolean not null default false,
  mpesa_method text check (mpesa_method in ('phone','till','paybill')),
  mpesa_phone_number text,
  mpesa_till_number text,
  mpesa_paybill_number text,
  mpesa_account_number text,
  mpesa_account_name text,
  bank_enabled boolean not null default false,
  bank_name text,
  bank_account_name text,
  bank_account_number text,
  updated_at timestamptz not null default now()
);

alter table public.landlord_payment_instructions
  add column if not exists mpesa_enabled boolean not null default false,
  add column if not exists mpesa_method text,
  add column if not exists mpesa_phone_number text,
  add column if not exists mpesa_till_number text,
  add column if not exists mpesa_paybill_number text,
  add column if not exists mpesa_account_number text,
  add column if not exists mpesa_account_name text,
  add column if not exists bank_enabled boolean not null default false,
  add column if not exists bank_name text,
  add column if not exists bank_account_name text,
  add column if not exists bank_account_number text;

alter table public.landlord_payment_instructions drop constraint if exists landlord_payment_instructions_mpesa_method_check;
alter table public.landlord_payment_instructions add constraint landlord_payment_instructions_mpesa_method_check
  check (mpesa_method is null or mpesa_method in ('phone','till','paybill'));

alter table public.landlord_payment_instructions enable row level security;
revoke all on public.landlord_payment_instructions from public, anon;
grant select,insert,update,delete on public.landlord_payment_instructions to authenticated;
drop policy if exists "Landlord manages own payment instructions" on public.landlord_payment_instructions;
create policy "Landlord manages own payment instructions" on public.landlord_payment_instructions for all to authenticated
  using (landlord_user_id=auth.jwt()->>'sub') with check (landlord_user_id=auth.jwt()->>'sub');
drop policy if exists "Assigned students read landlord payment instructions" on public.landlord_payment_instructions;
do $$
begin
  -- Some restored projects do not yet have the resident-assignment table. Add
  -- student read access when that relation exists; never expose all landlords'
  -- payment destinations to every signed-in account.
  if to_regclass('public.hostel_room_residents') is not null
     and to_regclass('public.hostel_rooms') is not null
     and to_regclass('public.hostel_listings') is not null then
    execute $policy$
      create policy "Assigned students read landlord payment instructions"
      on public.landlord_payment_instructions for select to authenticated
      using (exists(select 1 from public.hostel_listings h
        join public.hostel_rooms r on r.hostel_id=h.id
        join public.hostel_room_residents rr on rr.room_id=r.id
        where h.landlord_user_id=landlord_payment_instructions.landlord_user_id
          and rr.student_user_id=auth.jwt()->>'sub' and rr.status='active'))
    $policy$;
  end if;
end $$;