create table if not exists public.cit_community_room_members (
  room text not null check (room in ('chuka-community-named','chuka-community-anonymous')),
  user_id text not null,
  joined_at timestamptz not null default now(),
  primary key (room, user_id)
);
alter table public.cit_community_room_members enable row level security;
revoke all on public.cit_community_room_members from public, anon, authenticated;
grant all on public.cit_community_room_members to service_role;

insert into public.cit_community_room_members(room, user_id, joined_at)
select room, user_id, min(created_at)
from public.cit_messages
where room in ('chuka-community-named','chuka-community-anonymous')
group by room, user_id
on conflict (room, user_id) do nothing;

create or replace function public.cit_join_community_room(p_room text)
returns void language plpgsql security definer set search_path = public as $$
declare caller text := auth.jwt() ->> 'sub';
begin
  if caller is null then raise exception 'Sign in is required.' using errcode = '28000'; end if;
  if p_room not in ('chuka-community-named','chuka-community-anonymous') then raise exception 'Unknown chat room.' using errcode = '22023'; end if;
  if p_room = 'chuka-community-anonymous' and not exists (
    select 1 from public.cit_anonymous_access a where a.user_id = caller and a.paid_until > now()
  ) then raise exception 'Pay KSh 30 to join anonymous chat.' using errcode = '42501'; end if;
  insert into public.cit_community_room_members(room, user_id) values (p_room, caller) on conflict (room, user_id) do nothing;
end $$;
revoke all on function public.cit_join_community_room(text) from public;
grant execute on function public.cit_join_community_room(text) to authenticated;

create or replace function public.cit_community_member_counts()
returns table(named_count bigint, anonymous_count bigint)
language sql stable security definer set search_path = public as $$
  select
    count(*) filter (where room = 'chuka-community-named'),
    count(*) filter (where room = 'chuka-community-anonymous')
  from public.cit_community_room_members
$$;
revoke all on function public.cit_community_member_counts() from public;
grant execute on function public.cit_community_member_counts() to authenticated;
