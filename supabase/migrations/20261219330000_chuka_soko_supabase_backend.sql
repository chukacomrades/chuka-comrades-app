-- Chuka Soko uses Supabase for seller listings, contact details, and payment review.
create or replace function public.soko_is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select lower(coalesce(auth.jwt() ->> 'email','')) in ('sidenywafula30@gmail.com','bluetmobcompany@gmail.com')
$$;
revoke all on function public.soko_is_admin() from public;
grant execute on function public.soko_is_admin() to anon, authenticated;

create table if not exists public.soko_products (
  id uuid primary key default gen_random_uuid(),
  seller_user_id text not null,
  seller_name text not null check (length(trim(seller_name)) between 2 and 60),
  title text not null check (length(trim(title)) between 2 and 120),
  category text not null,
  description text not null default '',
  price_kes integer not null check (price_kes > 0),
  quantity integer not null default 1 check (quantity >= 0),
  condition text not null check (condition in ('New','Like new','Good','Fair','For parts')),
  seller_whatsapp text not null,
  seller_phone text,
  seller_location text not null,
  images text[] not null default '{}',
  fee_kes integer generated always as ((price_kes + 9) / 10) stored,
  payment_reference text,
  status text not null default 'awaiting_payment' check (status in ('awaiting_payment','payment_submitted','active','paused','sold','rejected')),
  listing_expires_at timestamptz,
  admin_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint soko_images_limit check (cardinality(images) <= 5)
);
create index if not exists soko_products_public_idx on public.soko_products(status, listing_expires_at desc, created_at desc);
create index if not exists soko_products_seller_idx on public.soko_products(seller_user_id, created_at desc);
alter table public.soko_products enable row level security;
revoke all on public.soko_products from public, anon, authenticated;
grant select on public.soko_products to anon, authenticated;
grant insert, update, delete on public.soko_products to authenticated;
drop policy if exists soko_products_read on public.soko_products;
create policy soko_products_read on public.soko_products for select to anon, authenticated
using ((status = 'active' and listing_expires_at > now()) or seller_user_id = auth.jwt() ->> 'sub' or public.soko_is_admin());
drop policy if exists soko_products_insert on public.soko_products;
create policy soko_products_insert on public.soko_products for insert to authenticated
with check (seller_user_id = auth.jwt() ->> 'sub' and status = 'awaiting_payment' and listing_expires_at is null and payment_reference is null);
drop policy if exists soko_products_update on public.soko_products;
create policy soko_products_update on public.soko_products for update to authenticated
using (seller_user_id = auth.jwt() ->> 'sub' or public.soko_is_admin())
with check (seller_user_id = auth.jwt() ->> 'sub' or public.soko_is_admin());
drop policy if exists soko_products_delete on public.soko_products;
create policy soko_products_delete on public.soko_products for delete to authenticated
using (seller_user_id = auth.jwt() ->> 'sub' and status <> 'active');

create or replace function public.soko_protect_product_update()
returns trigger language plpgsql security definer set search_path = public as $$
declare caller text := auth.jwt() ->> 'sub';
begin
  if public.soko_is_admin() then
    new.updated_at := now();
    if new.status = 'active' and old.status <> 'active' then new.listing_expires_at := now() + interval '1 month'; end if;
    return new;
  end if;
  if caller is null or caller <> old.seller_user_id or new.seller_user_id <> old.seller_user_id then raise exception 'You cannot update this listing.' using errcode='42501'; end if;
  if old.status in ('active','paused','sold','payment_submitted') and new.price_kes <> old.price_kes then raise exception 'Price cannot change after payment is submitted.' using errcode='42501'; end if;
  if new.listing_expires_at is distinct from old.listing_expires_at or new.admin_note is distinct from old.admin_note then raise exception 'Only Chuka Soko admins can change payment and review details.' using errcode='42501'; end if;
  if new.status <> old.status and not ((old.status = 'awaiting_payment' and new.status = 'payment_submitted' and length(trim(coalesce(new.payment_reference,''))) >= 5) or (old.status = 'active' and old.listing_expires_at <= now() and new.status = 'awaiting_payment') or (old.status = 'active' and new.status in ('paused','sold')) or (old.status = 'paused' and new.status = 'active' and old.listing_expires_at > now())) then
    raise exception 'This listing status cannot be changed by the seller.' using errcode='42501';
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists soko_protect_product_update on public.soko_products;
create trigger soko_protect_product_update before update on public.soko_products for each row execute function public.soko_protect_product_update();

create table if not exists public.soko_product_reports (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.soko_products(id) on delete cascade,
  reporter_user_id text,
  reason text not null,
  status text not null default 'new' check (status in ('new','resolved','dismissed')),
  created_at timestamptz not null default now()
);
alter table public.soko_product_reports enable row level security;
revoke all on public.soko_product_reports from public, anon, authenticated;
grant insert, select, update on public.soko_product_reports to authenticated;
drop policy if exists soko_reports_insert on public.soko_product_reports;
create policy soko_reports_insert on public.soko_product_reports for insert to authenticated
with check (reporter_user_id = auth.jwt() ->> 'sub' or reporter_user_id is null);
drop policy if exists soko_reports_admin on public.soko_product_reports;
create policy soko_reports_admin on public.soko_product_reports for all to authenticated using (public.soko_is_admin()) with check (public.soko_is_admin());

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('soko-listing-images','soko-listing-images',true,8388608,array['image/jpeg','image/png','image/webp'])
on conflict(id) do update set public=true,file_size_limit=8388608,allowed_mime_types=array['image/jpeg','image/png','image/webp'];
drop policy if exists soko_listing_image_upload on storage.objects;
create policy soko_listing_image_upload on storage.objects for insert to authenticated
with check (bucket_id='soko-listing-images' and (storage.foldername(name))[1]=auth.jwt() ->> 'sub');
drop policy if exists soko_listing_image_delete on storage.objects;
create policy soko_listing_image_delete on storage.objects for delete to authenticated
using (bucket_id='soko-listing-images' and (storage.foldername(name))[1]=auth.jwt() ->> 'sub');
