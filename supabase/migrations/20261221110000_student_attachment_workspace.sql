create table public.student_attachment_logs (
  id uuid primary key default gen_random_uuid(),
  student_id text not null references public.profiles(id) on delete cascade,
  week smallint not null check (week between 1 and 52),
  log_date date not null,
  hours numeric not null check (hours between 0 and 80),
  work text not null,
  created_at timestamptz not null default now()
);
create table public.student_attachment_reports (
  student_id text primary key references public.profiles(id) on delete cascade,
  organisation text not null default '',
  introduction text not null default '',
  work text not null default '',
  skills text not null default '',
  challenges text not null default '',
  conclusion text not null default '',
  logbook_url text not null default '',
  status text not null default 'Draft' check (status in ('Draft', 'Submitted')),
  updated_at timestamptz not null default now()
);
alter table public.student_attachment_logs enable row level security;
alter table public.student_attachment_reports enable row level security;
grant select, insert, update, delete on public.student_attachment_logs, public.student_attachment_reports to anon, authenticated;
create policy attachment_logs_own on public.student_attachment_logs
  for all to anon, authenticated using (student_id = auth.jwt() ->> 'sub')
  with check (student_id = auth.jwt() ->> 'sub');
create policy attachment_reports_own on public.student_attachment_reports
  for all to anon, authenticated using (student_id = auth.jwt() ->> 'sub')
  with check (student_id = auth.jwt() ->> 'sub');
