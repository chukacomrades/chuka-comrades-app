alter table public.profiles
  add column if not exists registration_number text;

create unique index if not exists profiles_registration_number_unique
  on public.profiles (upper(registration_number))
  where registration_number is not null and length(trim(registration_number)) > 0;
