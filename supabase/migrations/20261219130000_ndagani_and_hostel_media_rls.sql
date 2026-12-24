alter table public.hostel_listings drop constraint if exists hostel_listings_area_check;
alter table public.hostel_listings add constraint hostel_listings_area_check
  check (area in ('Marine','Chuka Town','Mungoni','Slaughter','Lowlands','Ndagani'));

-- Qualify storage.objects.name. An unqualified "name" inside these EXISTS
-- queries resolves to hostel_listings.name, which incorrectly rejects uploads.
drop policy if exists "Verified landlords upload hostel listing media" on storage.objects;
create policy "Verified landlords upload hostel listing media" on storage.objects for insert to anon, authenticated with check (
  bucket_id='hostel-listings'
  and (storage.foldername(storage.objects.name))[1]=auth.jwt()->>'sub'
  and exists(
    select 1 from public.hostel_listings h
    join public.landlord_profiles l on l.user_id=h.landlord_user_id
    where h.id::text=(storage.foldername(storage.objects.name))[2]
      and h.landlord_user_id=auth.jwt()->>'sub'
      and h.listing_status='awaiting_payment'
      and l.verification_status='approved'
  )
);

drop policy if exists "Verified landlords manage own hostel listing media" on storage.objects;
create policy "Verified landlords manage own hostel listing media" on storage.objects for delete to anon, authenticated using (
  bucket_id='hostel-listings'
  and (storage.foldername(storage.objects.name))[1]=auth.jwt()->>'sub'
  and exists(
    select 1 from public.hostel_listings h
    where h.id::text=(storage.foldername(storage.objects.name))[2]
      and h.landlord_user_id=auth.jwt()->>'sub'
      and h.listing_status='awaiting_payment'
  )
);

drop policy if exists "Landlords upload room group media" on storage.objects;
create policy "Landlords upload room group media" on storage.objects for insert to anon, authenticated with check (
  bucket_id='hostel-listings'
  and (storage.foldername(storage.objects.name))[1]=auth.jwt()->>'sub'
  and exists(
    select 1 from public.hostel_listings h
    join public.landlord_profiles l on l.user_id=h.landlord_user_id
    where h.id::text=(storage.foldername(storage.objects.name))[2]
      and h.landlord_user_id=auth.jwt()->>'sub'
      and h.listing_status in ('awaiting_payment','approved')
      and l.verification_status='approved'
  )
);

drop policy if exists "Landlords delete room group media" on storage.objects;
create policy "Landlords delete room group media" on storage.objects for delete to anon, authenticated using (
  bucket_id='hostel-listings'
  and (storage.foldername(storage.objects.name))[1]=auth.jwt()->>'sub'
  and exists(
    select 1 from public.hostel_listings h
    where h.id::text=(storage.foldername(storage.objects.name))[2]
      and h.landlord_user_id=auth.jwt()->>'sub'
      and h.listing_status in ('awaiting_payment','approved')
  )
);
