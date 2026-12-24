-- Restore reciprocal links for accepted requests and list private friends safely.
insert into public.chuka_chat_friendships (user_id, friend_user_id)
select r.from_user, r.to_user
from public.chuka_chat_friend_requests r
where r.status = 'accepted'
union
select r.to_user, r.from_user
from public.chuka_chat_friend_requests r
where r.status = 'accepted'
on conflict do nothing;

create or replace function public.chuka_chat_list_friends()
returns table (user_id text, username text, avatar_path text)
language plpgsql
security definer
set search_path = public
as $$
declare caller text := auth.jwt() ->> 'sub';
begin
  if coalesce(caller, '') = '' then
    raise exception 'Sign in to view your Chuka Chat friends' using errcode = '42501';
  end if;

  return query
    with friend_ids as (
      select f.friend_user_id as friend_id
      from public.chuka_chat_friendships f
      where f.user_id = caller
      union
      select case when r.from_user = caller then r.to_user else r.from_user end as friend_id
      from public.chuka_chat_friend_requests r
      where r.status = 'accepted' and (r.from_user = caller or r.to_user = caller)
    )
    select p.user_id, p.username, p.avatar_path
    from friend_ids f
    join public.chuka_chat_profiles p on p.user_id = f.friend_id
    order by p.username;
end;
$$;

revoke all on function public.chuka_chat_list_friends() from public;
grant execute on function public.chuka_chat_list_friends() to anon, authenticated;
