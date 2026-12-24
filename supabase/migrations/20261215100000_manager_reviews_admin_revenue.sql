alter table public.landlord_profiles
  add column if not exists reviewer_note text,
  add column if not exists reviewed_at timestamptz,
  add column if not exists reviewed_by text;

create policy "Approved manager reads landlord applications"
  on public.landlord_profiles for select to anon, authenticated
  using (
    lower(coalesce(auth.jwt() ->> 'email', '')) = 'barasasido@gmail.com'
    and coalesce(auth.jwt() ->> 'email_verified', 'false') = 'true'
  );

create policy "Approved manager reviews landlord applications"
  on public.landlord_profiles for update to anon, authenticated
  using (
    verification_status = 'pending'
    and user_id <> (auth.jwt() ->> 'sub')
    and lower(coalesce(auth.jwt() ->> 'email', '')) = 'barasasido@gmail.com'
    and coalesce(auth.jwt() ->> 'email_verified', 'false') = 'true'
  )
  with check (
    verification_status in ('approved', 'rejected')
    and lower(coalesce(auth.jwt() ->> 'email', '')) = 'barasasido@gmail.com'
    and coalesce(auth.jwt() ->> 'email_verified', 'false') = 'true'
  );

create policy "Approved manager reads landlord verification documents"
  on storage.objects for select to anon, authenticated
  using (
    bucket_id = 'landlord-verification'
    and lower(coalesce(auth.jwt() ->> 'email', '')) = 'barasasido@gmail.com'
    and coalesce(auth.jwt() ->> 'email_verified', 'false') = 'true'
  );

create or replace function public.guard_landlord_verification_status()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  is_manager boolean :=
    lower(coalesce(auth.jwt() ->> 'email', '')) = 'barasasido@gmail.com'
    and coalesce(auth.jwt() ->> 'email_verified', 'false') = 'true';
begin
  if auth.role() = 'service_role' then return new; end if;

  if tg_op = 'INSERT' and new.verification_status <> 'pending' then
    raise exception 'Landlord profiles must start pending review';
  end if;

  if tg_op = 'UPDATE' and is_manager then
    if new.user_id = (auth.jwt() ->> 'sub') then
      raise exception 'Managers cannot review their own landlord application';
    end if;
    if (to_jsonb(new) - array['verification_status', 'reviewer_note', 'reviewed_at', 'reviewed_by', 'updated_at'])
       is distinct from
       (to_jsonb(old) - array['verification_status', 'reviewer_note', 'reviewed_at', 'reviewed_by', 'updated_at']) then
      raise exception 'Managers may only update review decisions and review details';
    end if;
    if new.verification_status not in ('approved', 'rejected') then
      raise exception 'Choose approve or reject for a pending application';
    end if;
    if lower(new.reviewed_by) is distinct from lower(auth.jwt() ->> 'email') or new.reviewed_at is null then
      raise exception 'A verified manager and review timestamp are required';
    end if;
    if new.verification_status = 'rejected' and coalesce(trim(new.reviewer_note), '') = '' then
      raise exception 'A rejection reason is required';
    end if;
    return new;
  end if;

  -- Only allow an owner to resubmit a rejected profile, never self-approve it.
  if tg_op = 'UPDATE'
     and new.user_id = old.user_id
     and new.user_id = (auth.jwt() ->> 'sub')
     and old.verification_status = 'rejected'
     and new.verification_status = 'pending'
     and new.reviewer_note is null
     and new.reviewed_at is null
     and new.reviewed_by is null
     and new.terms_accepted_at is distinct from old.terms_accepted_at then
    return new;
  end if;

  if tg_op = 'UPDATE' and (
    new.verification_status is distinct from old.verification_status
    or new.reviewer_note is distinct from old.reviewer_note
    or new.reviewed_at is distinct from old.reviewed_at
    or new.reviewed_by is distinct from old.reviewed_by
  ) then
    raise exception 'Only an approved accommodation manager can change landlord review status';
  end if;
  return new;
end;
$$;

create or replace function public.resubmit_rejected_landlord_profile()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.landlord_profiles
  set verification_status = 'pending', reviewer_note = null, reviewed_at = null,
      reviewed_by = null, terms_accepted_at = now(), updated_at = now()
  where user_id = (auth.jwt() ->> 'sub')
    and verification_status = 'rejected';
end;
$$;

revoke all on function public.resubmit_rejected_landlord_profile() from public;
grant execute on function public.resubmit_rejected_landlord_profile() to anon, authenticated;

create table if not exists public.platform_payments (
  id bigint generated always as identity primary key,
  payment_reference text not null unique,
  payment_type text not null check (payment_type in ('student_subscription', 'landlord_listing')),
  amount_kes integer not null check (amount_kes > 0),
  status text not null check (status in ('pending', 'succeeded', 'failed', 'refunded')),
  user_id text,
  created_at timestamptz not null default now(),
  paid_at timestamptz
);

alter table public.platform_payments enable row level security;
revoke all on public.platform_payments from anon, authenticated;
grant all on public.platform_payments to service_role;

create or replace function public.admin_revenue_summary()
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare total_collected bigint;
begin
  if lower(coalesce(auth.jwt() ->> 'email', '')) <> 'sidenywafula30@gmail.com'
     or coalesce(auth.jwt() ->> 'email_verified', 'false') <> 'true' then
    raise exception 'Admin access required' using errcode = '42501';
  end if;

  select coalesce(sum(amount_kes), 0)::bigint into total_collected
  from public.platform_payments where status = 'succeeded';
  return total_collected;
end;
$$;

revoke all on function public.admin_revenue_summary() from public;
grant execute on function public.admin_revenue_summary() to anon, authenticated;
