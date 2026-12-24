-- Anonymous access is paid-only: KSh 30 activates one week, with no free trial.
drop policy if exists cit_messages_read_signed_in on public.cit_messages;
drop policy if exists cit_messages_insert_as_self on public.cit_messages;
alter table public.cit_anonymous_access drop column if exists trial_started_at;
alter table public.cit_anonymous_access drop column if exists trial_ends_at;

drop function if exists public.cit_anonymous_access_status();
create function public.cit_anonymous_access_status()
returns table(trial_ends_at timestamptz, paid_until timestamptz, has_access boolean, access_type text)
language plpgsql security definer set search_path = public as $$
declare caller text := auth.jwt() ->> 'sub';
begin
  if caller is null then raise exception 'Sign in is required.' using errcode = '28000'; end if;
  insert into public.cit_anonymous_access(user_id) values (caller) on conflict (user_id) do nothing;
  return query select null::timestamptz, a.paid_until, a.paid_until > now(),
    case when a.paid_until > now() then 'paid' else 'expired' end
  from public.cit_anonymous_access a where a.user_id = caller;
end $$;
revoke all on function public.cit_anonymous_access_status() from public;
grant execute on function public.cit_anonymous_access_status() to authenticated;

create or replace function public.cit_activate_anonymous_payment(p_reference text)
returns void language plpgsql security definer set search_path = public as $$
declare
  payment public.cit_anonymous_payments%rowtype;
  anchor timestamptz;
begin
  select * into payment from public.cit_anonymous_payments where reference = p_reference for update;
  if not found then raise exception 'Anonymous chat payment not found.' using errcode = 'P0002'; end if;
  if payment.status = 'paid' then return; end if;
  if payment.status <> 'pending' then raise exception 'Payment is not pending.' using errcode = 'P0001'; end if;
  insert into public.cit_anonymous_access(user_id) values (payment.user_id) on conflict (user_id) do nothing;
  select greatest(coalesce(a.paid_until, now()), now()) into anchor
    from public.cit_anonymous_access a where a.user_id = payment.user_id for update;
  update public.cit_anonymous_access set paid_until = anchor + interval '7 days', updated_at = now() where user_id = payment.user_id;
  update public.cit_anonymous_payments set status = 'paid', paid_at = now() where id = payment.id;
end $$;
revoke all on function public.cit_activate_anonymous_payment(text) from public, anon, authenticated;
grant execute on function public.cit_activate_anonymous_payment(text) to service_role;

drop policy if exists cit_messages_read_signed_in on public.cit_messages;
create policy cit_messages_read_signed_in on public.cit_messages for select to authenticated
using (auth.jwt() ->> 'sub' is not null and
  (room <> 'chuka-community-anonymous' or exists (
    select 1 from public.cit_anonymous_access a
    where a.user_id = auth.jwt() ->> 'sub' and a.paid_until > now()
  )) and
  (visibility = 'public' or user_id = auth.jwt() ->> 'sub' or recipient_user_id = auth.jwt() ->> 'sub')
);
drop policy if exists cit_messages_insert_as_self on public.cit_messages;
create policy cit_messages_insert_as_self on public.cit_messages for insert to authenticated
with check (
  user_id = auth.jwt() ->> 'sub' and length(body) <= 2000 and length(user_name) <= 32 and
  (room <> 'chuka-community-anonymous' or exists (
    select 1 from public.cit_anonymous_access a
    where a.user_id = auth.jwt() ->> 'sub' and a.paid_until > now()
  )) and
  ((visibility = 'public' and recipient_user_id is null) or
   (visibility = 'personal' and recipient_user_id is not null and recipient_user_id <> user_id and room = 'chuka-community-anonymous')) and
  (not view_once or kind in ('image','video'))
);
