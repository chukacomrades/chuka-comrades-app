create or replace function public.student_subscription_payment_history()
returns table(
  payment_reference text,
  subscription_plan text,
  amount_kes integer,
  status text,
  paid_at timestamptz,
  created_at timestamptz,
  provider_tracking_id text
)
language plpgsql
security definer
set search_path = public
as $$
declare caller text := auth.jwt() ->> 'sub';
begin
  if caller is null then raise exception 'Student sign-in required' using errcode = '42501'; end if;
  if not exists (select 1 from public.student_profiles where user_id = caller) then
    raise exception 'Complete your student profile first' using errcode = '42501';
  end if;
  return query
    select p.payment_reference, p.subscription_plan, p.amount_kes, p.status, p.paid_at, p.created_at, p.provider_tracking_id
    from public.platform_payments p
    where p.user_id = caller and p.payment_type = 'student_subscription'
    order by p.created_at desc
    limit 20;
end;
$$;
revoke all on function public.student_subscription_payment_history() from public;
grant execute on function public.student_subscription_payment_history() to anon, authenticated;
