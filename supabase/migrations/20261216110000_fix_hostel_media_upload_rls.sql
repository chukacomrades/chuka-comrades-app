-- Storage policies that query other RLS-protected tables can evaluate those
-- lookups as the client and reject legitimate uploads. Centralize the checks in
-- narrow SECURITY DEFINER predicates while keeping ownership and status checks.
create or replace function public.landlord_can_upload_hostel_room_media(p_user_id text,p_hostel_id text,p_room_id text)
returns boolean
language sql stable security definer
set search_path=public
set row_security=off
as $$
  select p_user_id is not null
    and exists(
      select 1 from public.hostel_listings h
      join public.landlord_profiles l on l.user_id=h.landlord_user_id
      join public.hostel_rooms r on r.hostel_id=h.id
      where h.id::text=p_hostel_id and r.id::text=p_room_id
        and h.landlord_user_id=p_user_id and h.listing_status='awaiting_payment'
        and l.verification_status='approved'
    );
$$;
revoke all on function public.landlord_can_upload_hostel_room_media(text,text,text) from public,anon;
grant execute on function public.landlord_can_upload_hostel_room_media(text,text,text) to authenticated;

drop policy if exists "Verified landlords upload hostel listing media" on storage.objects;
create policy "Verified landlords upload hostel listing media"
  on storage.objects for insert to authenticated
  with check (
    bucket_id='hostel-listings'
    and public.landlord_can_upload_hostel_room_media(
      auth.jwt()->>'sub',(storage.foldername(name))[2],(storage.foldername(name))[3]
    )
    and (storage.foldername(name))[1]=auth.jwt()->>'sub'
  );

drop policy if exists "Approved landlords add media before checkout" on public.hostel_room_media;
create policy "Approved landlords add media before checkout"
  on public.hostel_room_media for insert to authenticated
  with check (
    public.landlord_can_upload_hostel_room_media(
      auth.jwt()->>'sub',split_part(storage_path,'/',2),split_part(storage_path,'/',3)
    )
    and split_part(storage_path,'/',1)=auth.jwt()->>'sub'
    and split_part(storage_path,'/',3)=room_id::text
  );
