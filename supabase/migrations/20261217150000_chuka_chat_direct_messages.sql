-- Private one-to-one conversations are available only between accepted friends.

create table public.chuka_chat_conversations (
  id uuid primary key default gen_random_uuid(),
  user_a text not null references public.profiles(id) on delete cascade,
  user_b text not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  last_message_at timestamptz not null default now(),
  check (user_a < user_b),
  unique (user_a, user_b)
);
alter table public.chuka_chat_conversations enable row level security;
grant select on public.chuka_chat_conversations to anon, authenticated;
create policy "Participants read their private conversations" on public.chuka_chat_conversations
  for select to anon, authenticated using (user_a = auth.jwt() ->> 'sub' or user_b = auth.jwt() ->> 'sub');

create table public.chuka_chat_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.chuka_chat_conversations(id) on delete cascade,
  sender_id text not null references public.profiles(id) on delete cascade,
  body text not null check (length(trim(body)) between 1 and 2000),
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index chuka_chat_messages_conversation_idx on public.chuka_chat_messages (conversation_id, created_at desc);
alter table public.chuka_chat_messages enable row level security;
grant select on public.chuka_chat_messages to anon, authenticated;
create policy "Conversation participants read their private messages" on public.chuka_chat_messages
  for select to anon, authenticated using (
    exists (
      select 1 from public.chuka_chat_conversations c
      where c.id = conversation_id and (c.user_a = auth.jwt() ->> 'sub' or c.user_b = auth.jwt() ->> 'sub')
    )
  );

create or replace function public.chuka_chat_open_conversation(p_friend_uid text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare caller text := auth.jwt() ->> 'sub'; conversation uuid;
begin
  if coalesce(caller, '') = '' then raise exception 'Sign in to start a chat' using errcode = '42501'; end if;
  if p_friend_uid is null or p_friend_uid = caller then raise exception 'Choose a Chuka Chat friend'; end if;
  if not exists (select 1 from public.chuka_chat_friendships f where f.user_id = caller and f.friend_user_id = p_friend_uid) then
    raise exception 'You can only chat with accepted friends' using errcode = '42501';
  end if;
  insert into public.chuka_chat_conversations (user_a, user_b)
  values (least(caller, p_friend_uid), greatest(caller, p_friend_uid))
  on conflict (user_a, user_b) do nothing;
  select c.id into conversation from public.chuka_chat_conversations c
    where c.user_a = least(caller, p_friend_uid) and c.user_b = greatest(caller, p_friend_uid);
  return conversation;
end;
$$;

create or replace function public.chuka_chat_send_message(p_conversation_id uuid, p_body text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare caller text := auth.jwt() ->> 'sub'; message_id uuid; clean_body text := trim(coalesce(p_body, ''));
begin
  if coalesce(caller, '') = '' then raise exception 'Sign in to send a message' using errcode = '42501'; end if;
  if length(clean_body) < 1 or length(clean_body) > 2000 then raise exception 'Messages must be between 1 and 2000 characters'; end if;
  if not exists (
    select 1 from public.chuka_chat_conversations c
    where c.id = p_conversation_id and (c.user_a = caller or c.user_b = caller)
  ) then raise exception 'This private conversation is unavailable' using errcode = '42501'; end if;
  insert into public.chuka_chat_messages (conversation_id, sender_id, body)
  values (p_conversation_id, caller, clean_body) returning id into message_id;
  update public.chuka_chat_conversations set last_message_at = now() where id = p_conversation_id;
  return message_id;
end;
$$;

create or replace function public.chuka_chat_mark_read(p_conversation_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare caller text := auth.jwt() ->> 'sub';
begin
  if coalesce(caller, '') = '' or not exists (
    select 1 from public.chuka_chat_conversations c
    where c.id = p_conversation_id and (c.user_a = caller or c.user_b = caller)
  ) then raise exception 'This private conversation is unavailable' using errcode = '42501'; end if;
  update public.chuka_chat_messages set read_at = now()
    where conversation_id = p_conversation_id and sender_id <> caller and read_at is null;
end;
$$;

revoke all on function public.chuka_chat_open_conversation(text) from public;
revoke all on function public.chuka_chat_send_message(uuid, text) from public;
revoke all on function public.chuka_chat_mark_read(uuid) from public;
grant execute on function public.chuka_chat_open_conversation(text) to anon, authenticated;
grant execute on function public.chuka_chat_send_message(uuid, text) to anon, authenticated;
grant execute on function public.chuka_chat_mark_read(uuid) to anon, authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'chuka_chat_messages') then
    alter publication supabase_realtime add table public.chuka_chat_messages;
  end if;
end;
$$;
