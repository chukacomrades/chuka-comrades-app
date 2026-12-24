alter table public.platform_payments
  add column if not exists subscription_plan text,
  add column if not exists authorization_url text;

alter table public.platform_payments
  drop constraint if exists platform_payments_subscription_plan_check;
alter table public.platform_payments
  add constraint platform_payments_subscription_plan_check
  check (subscription_plan is null or subscription_plan in ('monthly', 'semester'));
alter table public.platform_payments
  drop constraint if exists platform_payments_subscription_required_check;
alter table public.platform_payments
  add constraint platform_payments_subscription_required_check
  check (payment_type <> 'student_subscription' or subscription_plan is not null);

create table if not exists public.student_subscription_access (
  user_id text primary key references public.student_profiles(user_id) on delete cascade,
  trial_ends_at timestamptz not null,
  paid_until timestamptz,
  paid_plan text check (paid_plan in ('monthly', 'semester')),
  updated_at timestamptz not null default now()
);

alter table public.student_subscription_access enable row level security;
revoke all on public.student_subscription_access from public, anon, authenticated;
grant select on public.student_subscription_access to anon, authenticated;
drop policy if exists "Students read their own subscription access" on public.student_subscription_access;
create policy "Students read their own subscription access"
  on public.student_subscription_access for select to anon, authenticated
  using (user_id = auth.jwt() ->> 'sub');
grant all on public.student_subscription_access to service_role;

insert into public.student_subscription_access(user_id, trial_ends_at)
select user_id, created_at + interval '7 days'
from public.student_profiles
on conflict (user_id) do nothing;

create or replace function public.initialize_student_subscription_access()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.student_subscription_access(user_id, trial_ends_at)
  values (new.user_id, new.created_at + interval '7 days')
  on conflict (user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists student_subscription_access_on_profile on public.student_profiles;
create trigger student_subscription_access_on_profile
  after insert on public.student_profiles
  for each row execute function public.initialize_student_subscription_access();

create or replace function public.student_subscription_status()
returns table(trial_ends_at timestamptz, paid_until timestamptz, has_access boolean, access_type text, selected_plan text)
language plpgsql
security definer
set search_path = public
as $$
declare caller text := auth.jwt() ->> 'sub';
begin
  if caller is null then raise exception 'Student sign-in required' using errcode = '42501'; end if;
  if not exists (select 1 from public.student_profiles where user_id = caller) then
    raise exception 'Complete your student profile first' using errcode = '42501';
  end if;
  insert into public.student_subscription_access(user_id, trial_ends_at)
  select user_id, created_at + interval '7 days' from public.student_profiles where user_id = caller
  on conflict (user_id) do nothing;
  return query
    select a.trial_ends_at, a.paid_until,
      (a.trial_ends_at > now() or a.paid_until > now()),
      case when a.paid_until > now() then 'paid' when a.trial_ends_at > now() then 'trial' else 'expired' end,
      coalesce(a.paid_plan, s.subscription_plan)
    from public.student_subscription_access a
    join public.student_profiles s on s.user_id = a.user_id
    where a.user_id = caller;
end;
$$;
revoke all on function public.student_subscription_status() from public;
grant execute on function public.student_subscription_status() to anon, authenticated;

create or replace function public.activate_student_subscription_payment(p_reference text)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  payment public.platform_payments%rowtype;
  extension_months integer;
  access_anchor timestamptz;
  next_paid_until timestamptz;
begin
  select * into payment
  from public.platform_payments
  where payment_reference = p_reference and payment_type = 'student_subscription'
  for update;
  if not found then raise exception 'Student subscription payment not found' using errcode = 'P0002'; end if;
  if payment.status = 'succeeded' then
    select paid_until into next_paid_until from public.student_subscription_access where user_id = payment.user_id;
    return next_paid_until;
  end if;
  if payment.status <> 'pending' then raise exception 'Student subscription payment is not pending' using errcode = 'P0001'; end if;
  if payment.user_id is null or payment.subscription_plan not in ('monthly', 'semester') then
    raise exception 'Student subscription payment details are incomplete' using errcode = 'P0001';
  end if;

  insert into public.student_subscription_access(user_id, trial_ends_at)
  select user_id, created_at + interval '7 days' from public.student_profiles where user_id = payment.user_id
  on conflict (user_id) do nothing;
  select greatest(coalesce(paid_until, trial_ends_at), now()) into access_anchor
  from public.student_subscription_access where user_id = payment.user_id for update;
  access_anchor := greatest(access_anchor, now());
  extension_months := case payment.subscription_plan when 'monthly' then 1 else 4 end;
  next_paid_until := access_anchor + make_interval(months => extension_months);

  update public.student_subscription_access
  set paid_until = next_paid_until, paid_plan = payment.subscription_plan, updated_at = now()
  where user_id = payment.user_id;
  update public.platform_payments
  set status = 'succeeded', paid_at = now(), authorization_url = null
  where id = payment.id;
  return next_paid_until;
end;
$$;
revoke all on function public.activate_student_subscription_payment(text) from public, anon, authenticated;
grant execute on function public.activate_student_subscription_payment(text) to service_role;
