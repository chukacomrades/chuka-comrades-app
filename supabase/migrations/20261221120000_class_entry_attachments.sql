alter table public.class_events add column if not exists attachment jsonb;
alter table public.class_announcements add column if not exists attachment jsonb;
