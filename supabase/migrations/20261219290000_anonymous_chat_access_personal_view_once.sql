-- Anonymous community access, private personal notes, and view-once attachments.
create table if not exists public.cit_anonymous_access (
  user_id text primary key,
  trial_started_at timestamptz not null default now(),
  trial_ends_at timestamptz not null default (now() + interval '14 days'),
  paid_until timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.cit_anonymous_access enable row level security;
revoke all on public.cit_anonymous_access from public, anon, authenticated;
grant select on public.cit_anonymous_access to authenticated;
drop policy if exists cit_anon_access_self on public.cit_anonymous_access;
create policy cit_anon_access_self on public.cit_anonymous_access for select to authenticated
  using (user_id = (auth.jwt() ->> 'sub'));
grant all on public.cit_anonymous_access to service_role;

create table if not exists public.cit_anonymous_payments (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  reference text not null unique,
  amount_kes integer not null default 30 check (amount_kes = 30),
  status text not null default 'pending' check (status in ('pending','paid','failed')),
  authorization_url text,
  provider_tracking_id text,
  paid_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists cit_anonymous_payments_user_created_idx on public.cit_anonymous_payments(user_id, created_at desc);
alter table public.cit_anonymous_payments enable row level security;
revoke all on public.cit_anonymous_payments from public, anon, authenticated;
grant select on public.cit_anonymous_payments to authenticated;
drop policy if exists cit_anon_payment_self on public.cit_anonymous_payments;
create policy cit_anon_payment_self on public.cit_anonymous_payments for select to authenticated
  using (user_id = (auth.jwt() ->> 'sub'));
grant all on public.cit_anonymous_payments to service_role;

create or replace function public.cit_anonymous_access_status()
returns table(trial_ends_at timestamptz, paid_until timestamptz, has_access boolean, access_type text)
language plpgsql security definer set search_path = public as $$
declare caller text := auth.jwt() ->> 'sub';
begin
  if caller is null then raise exception 'Sign in is required.' using errcode = '28000'; end if;
  insert into public.cit_anonymous_access(user_id) values (caller) on conflict (user_id) do nothing;
  return query select a.trial_ends_at, a.paid_until,
    (a.trial_ends_at > now() or a.paid_until > now()),
    case when a.paid_until > now() then 'paid' when a.trial_ends_at > now() then 'trial' else 'expired' end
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
  select greatest(coalesce(paid_until, trial_ends_at), now()) into anchor from public.cit_anonymous_access where user_id = payment.user_id for update;
  update public.cit_anonymous_access set paid_until = anchor + interval '7 days', updated_at = now() where user_id = payment.user_id;
  update public.cit_anonymous_payments set status = 'paid', paid_at = now() where id = payment.id;
end $$;
revoke all on function public.cit_activate_anonymous_payment(text) from public, anon, authenticated;
grant execute on function public.cit_activate_anonymous_payment(text) to service_role;

alter table public.cit_messages add column if not exists visibility text not null default 'public';
alter table public.cit_messages add column if not exists recipient_user_id text;
alter table public.cit_messages add column if not exists view_once boolean not null default false;

-- A recipient cannot mint an ordinary storage URL for view-once media. The Edge Function signs one short-lived URL after the RPC consumes the opening.
drop policy if exists cit_chat_upload_read on storage.objects;
create policy cit_chat_upload_read on storage.objects for select to authenticated
using (
  bucket_id = 'cit-chat-uploads' and auth.jwt() ->> 'sub' is not null and
  (exists (
    select 1 from public.cit_messages m
    where m.attachment_url = storage.objects.name
      and (m.visibility = 'public' or m.user_id = (auth.jwt() ->> 'sub') or m.recipient_user_id = (auth.jwt() ->> 'sub'))
      and (not m.view_once or m.user_id = (auth.jwt() ->> 'sub'))
  ) or exists (
    select 1 from public.cit_messages m
    cross join lateral jsonb_array_elements(coalesce(m.poll -> 'options', '[]'::jsonb)) as option
    where m.visibility = 'public' and option ->> 'image_path' = storage.objects.name
  ))
);

alter table public.cit_messages drop constraint if exists cit_messages_visibility_check;
alter table public.cit_messages add constraint cit_messages_visibility_check check (
  (visibility = 'public' and recipient_user_id is null) or
  (visibility = 'personal' and recipient_user_id is not null and recipient_user_id <> user_id and room = 'chuka-community-anonymous')
);
alter table public.cit_messages drop constraint if exists cit_messages_view_once_check;
alter table public.cit_messages add constraint cit_messages_view_once_check check (not view_once or kind in ('image','video'));

drop policy if exists cit_messages_read_signed_in on public.cit_messages;
create policy cit_messages_read_signed_in on public.cit_messages for select to authenticated
  using (auth.jwt() ->> 'sub' is not null and (room <> 'chuka-community-anonymous' or exists (
    select 1 from public.cit_anonymous_access a where a.user_id = auth.jwt() ->> 'sub' and (a.trial_ends_at > now() or a.paid_until > now())
  )) and (visibility = 'public' or user_id = auth.jwt() ->> 'sub' or recipient_user_id = auth.jwt() ->> 'sub'));
drop policy if exists cit_messages_insert_as_self on public.cit_messages;
create policy cit_messages_insert_as_self on public.cit_messages for insert to authenticated
  with check (
    user_id = auth.jwt() ->> 'sub' and length(body) <= 2000 and length(user_name) <= 32 and
    (room <> 'chuka-community-anonymous' or exists (
      select 1 from public.cit_anonymous_access a where a.user_id = auth.jwt() ->> 'sub' and (a.trial_ends_at > now() or a.paid_until > now())
    )) and
    ((visibility = 'public' and recipient_user_id is null) or
     (visibility = 'personal' and recipient_user_id is not null and recipient_user_id <> user_id and room = 'chuka-community-anonymous')) and
    (not view_once or kind in ('image','video'))
  );

create table if not exists public.cit_message_view_once_opens (
  message_id bigint not null references public.cit_messages(id) on delete cascade,
  user_id text not null,
  opened_at timestamptz not null default now(),
  primary key(message_id, user_id)
);
alter table public.cit_message_view_once_opens enable row level security;
revoke all on public.cit_message_view_once_opens from public, anon, authenticated;
grant all on public.cit_message_view_once_opens to service_role;

create or replace function public.cit_open_view_once(p_message_id bigint)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  caller text := auth.jwt() ->> 'sub';
  inserted_count integer;
begin
  if caller is null then raise exception 'Sign in is required.' using errcode = '28000'; end if;
  if not exists(select 1 from public.cit_messages m where m.id = p_message_id and m.visibility = 'public' and m.view_once and m.user_id <> caller) then
    raise exception 'This view-once media is unavailable.' using errcode = 'P0002';
  end if;
  insert into public.cit_message_view_once_opens(message_id, user_id) values (p_message_id, caller) on conflict do nothing;
  get diagnostics inserted_count = row_count;
  return inserted_count = 1;
end $$;
revoke all on function public.cit_open_view_once(bigint) from public;
grant execute on function public.cit_open_view_once(bigint) to authenticated;
