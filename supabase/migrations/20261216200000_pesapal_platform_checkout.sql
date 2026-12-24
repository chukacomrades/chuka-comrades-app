alter table public.platform_payments
  add column if not exists payment_provider text,
  add column if not exists provider_tracking_id text;

alter table public.hostel_listing_payments
  add column if not exists payment_provider text,
  add column if not exists provider_tracking_id text;

alter table public.hostel_room_payment_records
  drop constraint if exists hostel_room_payment_records_payment_method_check;
alter table public.hostel_room_payment_records
  add constraint hostel_room_payment_records_payment_method_check
  check (payment_method in ('cash','bank','mpesa')) not valid;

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
