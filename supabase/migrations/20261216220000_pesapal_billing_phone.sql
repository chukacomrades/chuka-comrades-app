alter table public.platform_payments
  add column if not exists billing_phone text;

alter table public.hostel_listing_payments
  add column if not exists billing_phone text;
