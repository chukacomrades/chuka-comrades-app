alter table public.landlord_profiles
  add column if not exists reviewer_note text,
  add column if not exists reviewed_at timestamptz,
  add column if not exists reviewed_by text;

drop policy if exists "Approved manager reads landlord applications" on public.landlord_profiles;
create policy "Approved manager reads landlord applications"
  on public.landlord_profiles for select to anon, authenticated
  using (lower(coalesce(auth.jwt()->>'email',''))='barasasido@gmail.com' and coalesce(auth.jwt()->>'email_verified','false')='true');

drop policy if exists "Approved manager reviews landlord applications" on public.landlord_profiles;
create policy "Approved manager reviews landlord applications"
  on public.landlord_profiles for update to anon, authenticated
  using (verification_status='pending' and user_id<>(auth.jwt()->>'sub') and lower(coalesce(auth.jwt()->>'email',''))='barasasido@gmail.com' and coalesce(auth.jwt()->>'email_verified','false')='true')
  with check (verification_status in ('approved','rejected') and lower(coalesce(auth.jwt()->>'email',''))='barasasido@gmail.com' and coalesce(auth.jwt()->>'email_verified','false')='true');

drop policy if exists "Approved manager reads landlord verification documents" on storage.objects;
create policy "Approved manager reads landlord verification documents"
  on storage.objects for select to anon, authenticated
  using (bucket_id='landlord-verification' and lower(coalesce(auth.jwt()->>'email',''))='barasasido@gmail.com' and coalesce(auth.jwt()->>'email_verified','false')='true');

create or replace function public.guard_landlord_verification_status()
returns trigger language plpgsql security invoker set search_path=public as $$
declare is_manager boolean := lower(coalesce(auth.jwt()->>'email',''))='barasasido@gmail.com' and coalesce(auth.jwt()->>'email_verified','false')='true';
begin
  if auth.role()='service_role' then return new; end if;
  if tg_op='INSERT' and new.verification_status<>'pending' then raise exception 'Landlord profiles must start pending review'; end if;
  if tg_op='UPDATE' and is_manager then
    if new.user_id=(auth.jwt()->>'sub') then raise exception 'Managers cannot review their own landlord application'; end if;
    if (to_jsonb(new)-array['verification_status','reviewer_note','reviewed_at','reviewed_by','updated_at']) is distinct from (to_jsonb(old)-array['verification_status','reviewer_note','reviewed_at','reviewed_by','updated_at']) then raise exception 'Managers may only update review details'; end if;
    if old.verification_status<>'pending' or new.verification_status not in ('approved','rejected') then raise exception 'Only pending applications can be reviewed'; end if;
    if new.reviewed_at is null or lower(new.reviewed_by) is distinct from lower(auth.jwt()->>'email') then raise exception 'A verified manager and review timestamp are required'; end if;
    if new.verification_status='rejected' and coalesce(trim(new.reviewer_note),'')='' then raise exception 'A rejection reason is required'; end if;
    return new;
  end if;
  if tg_op='UPDATE' and new.user_id=old.user_id and new.user_id=(auth.jwt()->>'sub') and old.verification_status='rejected' and new.verification_status='pending' and new.reviewer_note is null and new.reviewed_at is null and new.reviewed_by is null then return new; end if;
  if tg_op='UPDATE' and (new.verification_status is distinct from old.verification_status or new.reviewer_note is distinct from old.reviewer_note or new.reviewed_at is distinct from old.reviewed_at or new.reviewed_by is distinct from old.reviewed_by) then raise exception 'Only an approved accommodation manager can change landlord review status'; end if;
  return new;
end; $$;

drop trigger if exists hostel_landlord_review_guard on public.landlord_profiles;
