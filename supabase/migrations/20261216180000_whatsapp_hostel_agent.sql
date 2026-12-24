create table if not exists public.whatsapp_agent_events (
  provider_message_id text primary key,
  status text not null check (status in ('processing','replied','failed')),
  created_at timestamptz not null default now()
);

alter table public.whatsapp_agent_events enable row level security;
revoke all on public.whatsapp_agent_events from public, anon, authenticated;
grant all on public.whatsapp_agent_events to service_role;
