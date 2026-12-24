create or replace function public.hostel_enforce_account_role()
returns trigger language plpgsql security definer set search_path=public as $$
declare
  expected text;
  caller text:=auth.jwt()->>'sub';
  is_manager boolean:=lower(coalesce(auth.jwt()->>'email',''))='barasasido@gmail.com'
    and coalesce(auth.jwt()->>'email_verified','false')='true';
begin
  -- Manager review updates change a landlord's status, so the reviewed row's
  -- owner is intentionally different from the signed-in reviewer.
  if tg_table_name='landlord_profiles' and tg_op='UPDATE' and is_manager then
    return new;
  end if;
  expected:=case when tg_table_name='student_profiles' then 'student' else 'landlord' end;
  if caller is null or new.user_id is distinct from caller then
    raise exception 'Profile must belong to the signed-in account' using errcode='42501';
  end if;
  if not exists(select 1 from public.hostel_account_roles r where r.user_id=caller and r.account_role=expected) then
    raise exception 'Register this account as a % first',expected using errcode='42501';
  end if;
  return new;
end $$;
