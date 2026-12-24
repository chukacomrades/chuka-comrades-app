-- Private Chuka Chat identity, friend requests, and QR based discovery.
-- App identity remains Firebase; passwords and real student identifiers stay out of chat tables.

create table public.chuka_chat_profiles (
  user_id text primary key references public.profiles(id) on delete cascade,
  username text not null unique check (username = lower(username) and username ~ '^[a-z0-9._]{3,24}$'),
  avatar_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.chuka_chat_profiles enable row level security;
grant select, insert, update on public.chuka_chat_profiles to anon, authenticated;

create table public.chuka_chat_invite_tokens (
  user_id text primary key references public.chuka_chat_profiles(user_id) on delete cascade,
  invite_token uuid not null unique default gen_random_uuid(),
  created_at timestamptz not null default now()
);
alter table public.chuka_chat_invite_tokens enable row level security;
grant select on public.chuka_chat_invite_tokens to anon, authenticated;
create policy "Users read only their own chat invite token" on public.chuka_chat_invite_tokens
  for select to anon, authenticated using (user_id = auth.jwt() ->> 'sub');

create or replace function public.chuka_chat_create_invite_token()
returns trigger language plpgsql security definer set search_path = public
as $$ begin
  insert into public.chuka_chat_invite_tokens (user_id) values (new.user_id) on conflict (user_id) do nothing;
  return new;
end; $$;
create trigger chuka_chat_profile_create_invite
  after insert on public.chuka_chat_profiles
  for each row execute function public.chuka_chat_create_invite_token();

create or replace function public.chuka_chat_guard_profile()
returns trigger language plpgsql set search_path = public
as $$ begin
  if new.user_id is distinct from auth.jwt() ->> 'sub' then raise exception 'Chat profile must match the signed-in account' using errcode = '42501'; end if;
  if new.avatar_path is not null and split_part(new.avatar_path, '/', 1) <> new.user_id then raise exception 'Chat avatar must be stored in your private folder' using errcode = '42501'; end if;
  return new;
end; $$;
create trigger chuka_chat_profile_guard
  before insert or update on public.chuka_chat_profiles
  for each row execute function public.chuka_chat_guard_profile();

create table public.chuka_chat_friend_requests (
  id uuid primary key default gen_random_uuid(),
  from_user text not null references public.profiles(id) on delete cascade,
  to_user text not null references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','accepted','declined','cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (from_user <> to_user),
  unique (from_user, to_user)
);
create index chuka_chat_requests_incoming_idx on public.chuka_chat_friend_requests (to_user, created_at desc) where status = 'pending';
alter table public.chuka_chat_friend_requests enable row level security;
grant select on public.chuka_chat_friend_requests to anon, authenticated;

create table public.chuka_chat_friendships (
  user_id text not null references public.profiles(id) on delete cascade,
  friend_user_id text not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, friend_user_id),
  check (user_id <> friend_user_id)
);
alter table public.chuka_chat_friendships enable row level security;
grant select on public.chuka_chat_friendships to anon, authenticated;

create policy "Users read their private chat profile" on public.chuka_chat_profiles
  for select to anon, authenticated
  using (
    user_id = auth.jwt() ->> 'sub'
    or exists (select 1 from public.chuka_chat_friendships f where f.user_id = auth.jwt() ->> 'sub' and f.friend_user_id = user_id)
    or exists (select 1 from public.chuka_chat_friend_requests r where r.from_user = user_id and r.to_user = auth.jwt() ->> 'sub' and r.status = 'pending')
  );
create policy "Users create their own private chat profile" on public.chuka_chat_profiles
  for insert to anon, authenticated
  with check (user_id = auth.jwt() ->> 'sub');
create policy "Users update their own private chat profile" on public.chuka_chat_profiles
  for update to anon, authenticated
  using (user_id = auth.jwt() ->> 'sub')
  with check (user_id = auth.jwt() ->> 'sub');

create policy "Users read requests they participate in" on public.chuka_chat_friend_requests
  for select to anon, authenticated
  using (from_user = auth.jwt() ->> 'sub' or to_user = auth.jwt() ->> 'sub');
create policy "Users read their private friend list" on public.chuka_chat_friendships
  for select to anon, authenticated
  using (user_id = auth.jwt() ->> 'sub');

create or replace function public.chuka_chat_lookup_invite(p_token uuid)
returns table (user_id text, username text)
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.jwt() ->> 'sub', '') = '' then raise exception 'Sign in to open this Chuka Chat invite' using errcode = '42501'; end if;
  return query select p.user_id, p.username from public.chuka_chat_profiles p
    join public.chuka_chat_invite_tokens i on i.user_id = p.user_id where i.invite_token = p_token;
end;
$$;

create or replace function public.chuka_chat_send_friend_request(p_token uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare caller text := auth.jwt() ->> 'sub'; target text; request_id uuid;
begin
  if coalesce(caller, '') = '' then raise exception 'Sign in to add a Chuka Chat friend' using errcode = '42501'; end if;
  select p.user_id into target from public.chuka_chat_profiles p
    join public.chuka_chat_invite_tokens i on i.user_id = p.user_id where i.invite_token = p_token;
  if target is null then raise exception 'This Chuka Chat invite is invalid or expired'; end if;
  if target = caller then raise exception 'This is your own invite code'; end if;
  if exists (select 1 from public.chuka_chat_friendships f where f.user_id = caller and f.friend_user_id = target) then
    raise exception 'You are already friends';
  end if;
  insert into public.chuka_chat_friend_requests (from_user, to_user)
  values (caller, target)
  on conflict (from_user, to_user) do update
    set status = case when public.chuka_chat_friend_requests.status in ('declined','cancelled') then 'pending' else public.chuka_chat_friend_requests.status end,
        updated_at = now()
  returning id into request_id;
  return request_id;
end;
$$;

create or replace function public.chuka_chat_reply_friend_request(p_request_id uuid, p_accept boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare caller text := auth.jwt() ->> 'sub'; sender text;
begin
  select r.from_user into sender from public.chuka_chat_friend_requests r
    where r.id = p_request_id and r.to_user = caller and r.status = 'pending' for update;
  if sender is null then raise exception 'This friend request is no longer available'; end if;
  update public.chuka_chat_friend_requests set status = case when p_accept then 'accepted' else 'declined' end, updated_at = now() where id = p_request_id;
  if p_accept then
    insert into public.chuka_chat_friendships (user_id, friend_user_id) values (caller, sender), (sender, caller) on conflict do nothing;
  end if;
end;
$$;

revoke all on function public.chuka_chat_lookup_invite(uuid) from public;
revoke all on function public.chuka_chat_send_friend_request(uuid) from public;
revoke all on function public.chuka_chat_reply_friend_request(uuid, boolean) from public;
grant execute on function public.chuka_chat_lookup_invite(uuid) to anon, authenticated;
grant execute on function public.chuka_chat_send_friend_request(uuid) to anon, authenticated;
grant execute on function public.chuka_chat_reply_friend_request(uuid, boolean) to anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('chuka-chat-avatars', 'chuka-chat-avatars', false, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create policy "Users upload their private chat avatar" on storage.objects
  for insert to anon, authenticated with check (
    bucket_id = 'chuka-chat-avatars' and (storage.foldername(name))[1] = auth.jwt() ->> 'sub'
  );
create policy "Users update their private chat avatar" on storage.objects
  for update to anon, authenticated using (
    bucket_id = 'chuka-chat-avatars' and (storage.foldername(name))[1] = auth.jwt() ->> 'sub'
  ) with check (
    bucket_id = 'chuka-chat-avatars' and (storage.foldername(name))[1] = auth.jwt() ->> 'sub'
  );
create policy "Friends and request recipients view chat avatars" on storage.objects
  for select to anon, authenticated using (
    bucket_id = 'chuka-chat-avatars' and (
      (storage.foldername(name))[1] = auth.jwt() ->> 'sub'
      or exists (select 1 from public.chuka_chat_friendships f where f.user_id = auth.jwt() ->> 'sub' and f.friend_user_id = (storage.foldername(name))[1])
      or exists (select 1 from public.chuka_chat_friend_requests r where r.from_user = (storage.foldername(name))[1] and r.to_user = auth.jwt() ->> 'sub' and r.status = 'pending')
    )
  );
create policy "Users remove their private chat avatar" on storage.objects
  for delete to anon, authenticated using (
    bucket_id = 'chuka-chat-avatars' and (storage.foldername(name))[1] = auth.jwt() ->> 'sub'
  );
