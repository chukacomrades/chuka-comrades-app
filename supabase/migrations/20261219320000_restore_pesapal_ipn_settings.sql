-- Restore the IPN registration cache if an older migration was recorded without creating the table.
create table if not exists public.platform_payment_provider_settings (
  provider text not null check (provider = 'pesapal'),
  environment text not null check (environment in ('sandbox', 'production')),
  notification_id uuid not null,
  updated_at timestamptz not null default now(),
  primary key (provider, environment)
);
alter table public.platform_payment_provider_settings enable row level security;
revoke all on public.platform_payment_provider_settings from public, anon, authenticated;
grant all on public.platform_payment_provider_settings to service_role;
