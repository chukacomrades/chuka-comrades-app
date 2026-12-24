-- Chuka Comrades PWA baseline.
-- This intentionally removes existing application tables from public so the new
-- rebuild starts clean. Supabase-managed schemas (auth, storage, extensions) are
-- not touched.
do $$
declare
  table_row record;
begin
  for table_row in
    select schemaname, tablename
    from pg_tables
    where schemaname = 'public'
  loop
    execute format('drop table if exists %I.%I cascade', table_row.schemaname, table_row.tablename);
  end loop;
end;
$$;

create table public.profiles (
  id text primary key, -- Firebase UID
  email text,
  display_name text,
  photo_url text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

grant select, insert, update on public.profiles to anon, authenticated;

create policy profiles_select_own on public.profiles
  for select to anon, authenticated
  using (id = (select auth.jwt() ->> 'sub'));

create policy profiles_insert_own on public.profiles
  for insert to anon, authenticated
  with check (id = (select auth.jwt() ->> 'sub'));

create policy profiles_update_own on public.profiles
  for update to anon, authenticated
  using (id = (select auth.jwt() ->> 'sub'))
  with check (id = (select auth.jwt() ->> 'sub'));
